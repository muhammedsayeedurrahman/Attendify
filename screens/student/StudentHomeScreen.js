import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { useTheme } from "../ThemeContext";
import {
  listActiveSessionsForStudents,
  getSessionForOtpValidation,
  existsAttendance,
  recordPunch,
} from "../../lib/data";
import { getDeviceId } from "../../lib/deviceId";
import { getLocationWithMockCheck, isWithinGeofence } from "../../lib/geofence";
import { logoutUser } from "../../lib/auth";
import { requireBiometric } from "../../lib/biometric";

export default function StudentHomeScreen({ navigation, profile, isActive }) {
  const { isDark } = useTheme();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [punching, setPunching] = useState(false);

  // OTP input
  const [otpDigits, setOtpDigits] = useState(["", "", "", ""]);
  const [selectedSession, setSelectedSession] = useState(null);
  const [punchResult, setPunchResult] = useState(null);
  const otpRefs = useRef([]);
  // Synchronous re-entry guard — useState is async, so a tap + auto-submit
  // firing in the same microtask both see `punching === false`. The ref is
  // updated synchronously and prevents the second concurrent call.
  const punchInFlight = useRef(false);

  useEffect(() => {
    if (isActive) loadActiveSessions();
  }, [isActive]);

  const loadActiveSessions = async () => {
    try {
      const result = await listActiveSessionsForStudents();
      const data = result.ok ? result.sessions : [];
      setSessions(data);

      // Auto-select if only one session or filter by department
      if (data.length === 1) {
        setSelectedSession(data[0]);
      } else if (profile?.department && data.length > 0) {
        const deptSession = data.find((s) => s.department === profile.department);
        if (deptSession) setSelectedSession(deptSession);
      }
    } catch (err) {
      console.error("Load sessions error:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const onOTPDigit = (index, value) => {
    if (!/^\d?$/.test(value)) return;
    const next = [...otpDigits];
    next[index] = value;
    setOtpDigits(next);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    if (value && index < 3) {
      otpRefs.current[index + 1]?.focus();
    } else if (value && index === 3) {
      // Auto-submit when last digit entered
      handlePunch(next.join(""));
    }
  };

  const onOTPKeyPress = (index, key) => {
    if (key === "Backspace" && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
      const next = [...otpDigits];
      next[index - 1] = "";
      setOtpDigits(next);
    }
  };

  const handlePunch = async (otp) => {
    // Synchronous re-entry guard. OTP auto-submits on the 4th digit AND the
    // user can tap the "Punch In" button — both paths can fire in the same
    // microtask. setState is async, so a useState flag would not block the
    // second call. Use a ref.
    if (punchInFlight.current) return;
    punchInFlight.current = true;

    if (!selectedSession) {
      punchInFlight.current = false;
      Alert.alert("No Session", "Please select an active session first.");
      return;
    }
    if (otp.length < 4) {
      punchInFlight.current = false;
      Alert.alert("Incomplete", "Please enter the complete 4-digit OTP.");
      return;
    }

    setPunching(true);
    setPunchResult(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      // 0. Require fresh biometric — binds the punch to the actual person
      // holding the phone, not just the device.
      const bio = await requireBiometric("Confirm attendance with biometric");
      if (!bio.ok) {
        throw new Error(bio.message);
      }

      // 1. Get current location + mock check
      const location = await getLocationWithMockCheck();
      if (!location.success) {
        throw new Error("Location access denied. Please enable GPS.");
      }
      if (location.isMocked) {
        throw new Error("Mock location detected. Fake GPS is not allowed.");
      }

      // 2. Validate geofence
      const fence = isWithinGeofence(
        location.latitude, location.longitude,
        selectedSession.latitude, selectedSession.longitude,
        selectedSession.geofence_radius_m || 200
      );
      if (!fence.withinFence) {
        throw new Error(`You are ${fence.distance}m away from the classroom. Must be within ${fence.radiusMeters}m.`);
      }

      // 3. Validate OTP
      const sessionResult = await getSessionForOtpValidation(selectedSession.id);
      if (!sessionResult.ok) throw new Error(sessionResult.message);
      const session = sessionResult.session;

      if (!session?.is_active) throw new Error("Session has ended.");
      if (session.otp_code !== otp) throw new Error("Invalid OTP code.");

      const now = new Date();
      const otpExpiry = new Date(session.otp_expires_at);
      if (now > otpExpiry) throw new Error("OTP expired. Wait for the next code.");

      // 4. Check device binding
      const deviceId = await getDeviceId();
      if (profile.device_id && profile.device_id !== deviceId) {
        throw new Error("This device is not registered to your account.");
      }

      // 5. Check duplicate punch
      const dup = await existsAttendance(selectedSession.id, profile.id);
      if (!dup.ok) throw new Error(dup.message || "Could not verify duplicate punch.");
      if (dup.exists) {
        throw new Error("You have already punched in for this session.");
      }

      // 6. Determine status (present vs late)
      const sessionStart = new Date(session.started_at);
      const graceEnd = new Date(sessionStart.getTime() + (session.grace_period_min || 15) * 60000);
      const lateEnd = new Date(sessionStart.getTime() + (session.late_cutoff_min || 30) * 60000);

      let status = "present";
      if (now > lateEnd) {
        throw new Error("Attendance window has closed for this session.");
      } else if (now > graceEnd) {
        status = "late";
      }

      // 7. Insert attendance record
      const insertResult = await recordPunch({
        session_id: selectedSession.id,
        student_id: profile.id,
        latitude: location.latitude,
        longitude: location.longitude,
        device_id: deviceId,
        status,
        verification_method: "otp",
        is_mock_location: location.isMocked,
      });
      if (!insertResult.ok) throw new Error(insertResult.message);

      setPunchResult({ success: true, status });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      setPunchResult({ success: false, msg: err.message });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setPunching(false);
      punchInFlight.current = false;
    }
  };

  const resetPunch = () => {
    setOtpDigits(["", "", "", ""]);
    setPunchResult(null);
    otpRefs.current[0]?.focus();
  };

  const handleLogout = async () => {
    await logoutUser();
    navigation.replace("Login");
  };

  const bg = isDark ? "#0f172a" : "#f8fafc";
  const cardBg = isDark ? "#1e293b" : "#fff";
  const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
  const textSecondary = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#334155" : "#e2e8f0";
  const inputBg = isDark ? "#0f172a" : "#f1f5f9";

  return (
    <View style={[styles.container, { backgroundColor: bg }]}>
      {/* Header */}
      <LinearGradient
        colors={isDark ? ["#1e293b", "#334155"] : ["#2563eb", "#1d4ed8"]}
        style={styles.header}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.greeting}>
              {new Date().getHours() < 12 ? "Good Morning" : new Date().getHours() < 18 ? "Good Afternoon" : "Good Evening"}
            </Text>
            <Text style={styles.userName}>{profile?.name || "Student"}</Text>
            <Text style={styles.userRoll}>{profile?.roll_number || profile?.department || ""}</Text>
          </View>
          <Pressable onPress={handleLogout} style={styles.logoutBtn}>
            <MaterialCommunityIcons name="logout" size={22} color="#fff" />
          </Pressable>
        </View>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadActiveSessions(); }} />}
      >
        {/* Session Selector */}
        {sessions.length > 1 && (
          <Animated.View entering={FadeInDown.delay(100)}>
            <Text style={[styles.sectionLabel, { color: textSecondary }]}>SELECT SESSION</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.sessionScroll}>
              {sessions.map((s) => (
                <Pressable
                  key={s.id}
                  style={[
                    styles.sessionChip,
                    { borderColor: selectedSession?.id === s.id ? "#2563eb" : border },
                    selectedSession?.id === s.id && { backgroundColor: "rgba(37,99,235,0.1)" },
                  ]}
                  onPress={() => {
                    setSelectedSession(s);
                    resetPunch();
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                >
                  <MaterialCommunityIcons
                    name="broadcast"
                    size={16}
                    color={selectedSession?.id === s.id ? "#2563eb" : textSecondary}
                  />
                  <Text style={[styles.sessionChipText, {
                    color: selectedSession?.id === s.id ? "#2563eb" : textPrimary,
                  }]}>
                    {s.class_name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </Animated.View>
        )}

        {/* No Sessions */}
        {!loading && sessions.length === 0 && (
          <Animated.View entering={FadeIn} style={[styles.emptyCard, { backgroundColor: cardBg, borderColor: border }]}>
            <MaterialCommunityIcons name="broadcast-off" size={48} color={textSecondary} />
            <Text style={[styles.emptyTitle, { color: textPrimary }]}>No Active Sessions</Text>
            <Text style={[styles.emptySubtext, { color: textSecondary }]}>
              Wait for your teacher to start an attendance session.
            </Text>
          </Animated.View>
        )}

        {/* OTP Entry */}
        {selectedSession && !punchResult && (
          <Animated.View entering={FadeInDown.delay(200)} style={[styles.otpCard, { backgroundColor: cardBg, borderColor: border }]}>
            <View style={styles.otpHeader}>
              <MaterialCommunityIcons name="broadcast" size={20} color="#10b981" />
              <Text style={[styles.otpSessionName, { color: textPrimary }]}>{selectedSession.class_name}</Text>
              <View style={styles.liveDot} />
            </View>

            <Text style={[styles.otpInstruction, { color: textSecondary }]}>
              Enter the 4-digit OTP announced by your teacher
            </Text>

            <View style={styles.otpRow}>
              {otpDigits.map((digit, index) => (
                <View key={index} style={styles.otpSlot}>
                  <TextInput
                    ref={(ref) => (otpRefs.current[index] = ref)}
                    style={[
                      styles.otpBox,
                      { backgroundColor: inputBg, borderColor: digit ? "#2563eb" : border, color: textPrimary },
                      digit && { backgroundColor: "rgba(37,99,235,0.08)" },
                    ]}
                    value={digit}
                    onChangeText={(v) => onOTPDigit(index, v)}
                    onKeyPress={({ nativeEvent }) => onOTPKeyPress(index, nativeEvent.key)}
                    keyboardType="number-pad"
                    maxLength={1}
                    textContentType="oneTimeCode"
                    autoFocus={index === 0}
                  />
                </View>
              ))}
            </View>

            <Pressable
              style={[styles.punchBtn, punching && { opacity: 0.5 }]}
              onPress={() => handlePunch(otpDigits.join(""))}
              disabled={punching}
            >
              <LinearGradient colors={["#059669", "#047857"]} style={styles.punchBtnInner}>
                {punching ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    <MaterialCommunityIcons name="check-circle" size={22} color="#fff" />
                    <Text style={styles.punchBtnText}>Punch In</Text>
                  </>
                )}
              </LinearGradient>
            </Pressable>
          </Animated.View>
        )}

        {/* Punch Result */}
        {punchResult && (
          <Animated.View entering={FadeIn} style={[styles.resultCard, {
            backgroundColor: punchResult.success ? "rgba(16,185,129,0.08)" : "rgba(239,68,68,0.08)",
            borderColor: punchResult.success ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)",
          }]}>
            <MaterialCommunityIcons
              name={punchResult.success ? "check-circle" : "alert-circle"}
              size={56}
              color={punchResult.success ? "#10b981" : "#ef4444"}
            />
            <Text style={[styles.resultTitle, { color: punchResult.success ? "#059669" : "#dc2626" }]}>
              {punchResult.success
                ? punchResult.status === "late" ? "Punched In - Late" : "Punched In - Present"
                : "Punch Failed"}
            </Text>
            <Text style={[styles.resultMsg, { color: textSecondary }]}>
              {punchResult.success
                ? `${selectedSession?.class_name} | ${new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`
                : punchResult.msg}
            </Text>
            {!punchResult.success && (
              <Pressable style={styles.retryBtn} onPress={resetPunch}>
                <Text style={styles.retryText}>Try Again</Text>
              </Pressable>
            )}
          </Animated.View>
        )}

        {loading && (
          <ActivityIndicator size="large" color="#3b82f6" style={{ paddingTop: 60 }} />
        )}

        <View style={{ height: 80 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingTop: 60, paddingBottom: 20, paddingHorizontal: 20,
    borderBottomLeftRadius: 24, borderBottomRightRadius: 24,
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  greeting: { fontSize: 14, color: "rgba(255,255,255,0.7)", fontWeight: "500" },
  userName: { fontSize: 24, color: "#fff", fontWeight: "700", marginTop: 4 },
  userRoll: { fontSize: 14, color: "rgba(255,255,255,0.7)", marginTop: 2 },
  logoutBtn: {
    width: 40, height: 40, borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.15)",
    justifyContent: "center", alignItems: "center",
  },
  scrollContent: { padding: 20 },
  sectionLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 1, marginBottom: 10 },
  sessionScroll: { marginBottom: 20 },
  sessionChip: {
    flexDirection: "row", alignItems: "center", gap: 6,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12,
    borderWidth: 1.5, marginRight: 8,
  },
  sessionChipText: { fontSize: 14, fontWeight: "600" },
  emptyCard: {
    padding: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", gap: 10,
    marginTop: 20,
  },
  emptyTitle: { fontSize: 18, fontWeight: "700" },
  emptySubtext: { fontSize: 14, textAlign: "center", lineHeight: 20 },
  otpCard: {
    padding: 24, borderRadius: 20, borderWidth: 1, alignItems: "center",
  },
  otpHeader: {
    flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 16,
  },
  otpSessionName: { fontSize: 18, fontWeight: "700" },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#10b981" },
  otpInstruction: { fontSize: 14, textAlign: "center", marginBottom: 24, lineHeight: 20 },
  otpRow: { flexDirection: "row", gap: 12, marginBottom: 24 },
  otpSlot: {},
  otpBox: {
    width: 64, height: 72, borderRadius: 16, borderWidth: 2,
    fontSize: 28, fontWeight: "700", textAlign: "center",
  },
  punchBtn: { width: "100%", borderRadius: 16, overflow: "hidden" },
  punchBtnInner: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 18, gap: 10,
  },
  punchBtnText: { fontSize: 18, fontWeight: "700", color: "#fff" },
  resultCard: {
    padding: 32, borderRadius: 20, borderWidth: 1, alignItems: "center", gap: 12,
  },
  resultTitle: { fontSize: 22, fontWeight: "700" },
  resultMsg: { fontSize: 14, textAlign: "center" },
  retryBtn: {
    marginTop: 8, paddingHorizontal: 24, paddingVertical: 10,
    borderRadius: 10, backgroundColor: "rgba(59,130,246,0.1)",
  },
  retryText: { fontSize: 14, fontWeight: "600", color: "#2563eb" },
});
