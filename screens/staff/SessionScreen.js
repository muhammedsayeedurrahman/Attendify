import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { useTheme } from "../ThemeContext";
import {
  loadActiveSessionForStaff,
  createSession,
  endSession as endSessionRpc,
  listAttendanceForSession,
  subscribeToSessionAttendance,
} from "../../lib/data";
import { getLocationWithMockCheck } from "../../lib/geofence";
import { generateOTPCode, getOTPSecondsRemaining, rotateSessionOTP } from "../../lib/otp";
import { requireBiometric } from "../../lib/biometric";

const GRACE_OPTIONS = [15, 20, 30];

export default function SessionScreen({ navigation, profile, isActive }) {
  const { isDark } = useTheme();

  // Session creation form
  const [className, setClassName] = useState("");
  const [gracePeriod, setGracePeriod] = useState(15);
  const [creating, setCreating] = useState(false);

  // Active session state
  const [activeSession, setActiveSession] = useState(null);
  const [currentOTP, setCurrentOTP] = useState("----");
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(0);
  const [punchedStudents, setPunchedStudents] = useState([]);
  const [showCreate, setShowCreate] = useState(true);
  const [ending, setEnding] = useState(false);

  const otpTimerRef = useRef(null);
  const otpRotateRef = useRef(null);
  const realtimeRef = useRef(null);

  // Load active session on mount
  useEffect(() => {
    if (isActive) loadActiveSession();
    return () => cleanupTimers();
  }, [isActive]);

  const cleanupTimers = () => {
    if (otpTimerRef.current) clearInterval(otpTimerRef.current);
    if (otpRotateRef.current) clearInterval(otpRotateRef.current);
    if (realtimeRef.current) {
      realtimeRef.current.unsubscribe();
      realtimeRef.current = null;
    }
  };

  const loadActiveSession = async () => {
    if (!profile?.id) return;
    const result = await loadActiveSessionForStaff(profile.id);
    const data = result.ok ? result.session : null;

    if (data) {
      setActiveSession(data);
      setCurrentOTP(data.otp_code || "----");
      setShowCreate(false);
      startOTPCountdown(data.otp_expires_at);
      startOTPRotation(data.id);
      subscribeToAttendance(data.id);
      loadPunchedStudents(data.id);
    } else {
      setShowCreate(true);
    }
  };

  const loadPunchedStudents = async (sessionId) => {
    const result = await listAttendanceForSession(sessionId);
    setPunchedStudents(result.ok ? result.rows : []);
  };

  // ── Start Session ──
  const startSession = async () => {
    if (!className.trim()) {
      Alert.alert("Required", "Please enter a class name.");
      return;
    }

    setCreating(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      // Biometric gate — staff must prove identity before opening a session.
      const bio = await requireBiometric("Confirm session start");
      if (!bio.ok) {
        Alert.alert("Biometric Required", bio.message);
        setCreating(false);
        return;
      }

      // Get staff's current location as geofence center
      const loc = await getLocationWithMockCheck();
      if (!loc.success) {
        Alert.alert("Location Required", "Please enable GPS to start a session.");
        setCreating(false);
        return;
      }
      if (loc.isMocked) {
        Alert.alert(
          "Mock Location Detected",
          "Disable any Fake-GPS app and turn off Mock Location in Developer Options before starting a session."
        );
        setCreating(false);
        return;
      }

      const otpCode = generateOTPCode();
      const otpExpires = new Date(Date.now() + 60 * 1000).toISOString();

      const created = await createSession({
        staff_id: profile.id,
        class_name: className.trim(),
        department: profile.department || null,
        latitude: loc.latitude,
        longitude: loc.longitude,
        geofence_radius_m: 200,
        otp_code: otpCode,
        otp_expires_at: otpExpires,
        grace_period_min: gracePeriod,
        late_cutoff_min: gracePeriod + 15,
      });
      if (!created.ok) throw new Error(created.message);
      const session = created.session;

      setActiveSession(session);
      setCurrentOTP(otpCode);
      setShowCreate(false);
      startOTPCountdown(otpExpires);
      startOTPRotation(session.id);
      subscribeToAttendance(session.id);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setCreating(false);
    }
  };

  // ── OTP Timer ──
  const startOTPCountdown = (expiresAt) => {
    if (otpTimerRef.current) clearInterval(otpTimerRef.current);
    setOtpSecondsLeft(getOTPSecondsRemaining(expiresAt));

    otpTimerRef.current = setInterval(() => {
      const remaining = getOTPSecondsRemaining(expiresAt);
      setOtpSecondsLeft(remaining);
      if (remaining <= 0) clearInterval(otpTimerRef.current);
    }, 1000);
  };

  // ── OTP Auto-Rotation (every 60s) ──
  const startOTPRotation = (sessionId) => {
    if (otpRotateRef.current) clearInterval(otpRotateRef.current);

    otpRotateRef.current = setInterval(async () => {
      const result = await rotateSessionOTP(sessionId);
      if (result.success) {
        setCurrentOTP(result.code);
        startOTPCountdown(result.expiresAt);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    }, 60000);
  };

  // ── Realtime subscription for new punches ──
  const subscribeToAttendance = (sessionId) => {
    if (realtimeRef.current) {
      realtimeRef.current.unsubscribe();
    }

    realtimeRef.current = subscribeToSessionAttendance(sessionId, async () => {
      await loadPunchedStudents(sessionId);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    });
  };

  // ── End Session ──
  const endSession = () => {
    Alert.alert("End Session", "Are you sure you want to close this session?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "End",
        style: "destructive",
        onPress: async () => {
          // Biometric gate — closing the session early cuts off late arrivals.
          // Same threat model as session creation: someone holding the unlocked
          // phone could otherwise close it without staff consent.
          const bio = await requireBiometric("Confirm session end");
          if (!bio.ok) {
            Alert.alert("Biometric Required", bio.message);
            return;
          }
          setEnding(true);
          try {
            const ended = await endSessionRpc(activeSession.id);
            if (!ended.ok) throw new Error(ended.message);

            cleanupTimers();
            setActiveSession(null);
            setCurrentOTP("----");
            setPunchedStudents([]);
            setShowCreate(true);
            setClassName("");
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          } catch (err) {
            Alert.alert("Error", err.message);
          } finally {
            setEnding(false);
          }
        },
      },
    ]);
  };

  const bg = isDark ? "#0f172a" : "#f8fafc";
  const cardBg = isDark ? "#1e293b" : "#fff";
  const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
  const textSecondary = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#334155" : "#e2e8f0";
  const inputBg = isDark ? "#0f172a" : "#f1f5f9";

  // ── Create Session Form ──
  if (showCreate) {
    return (
      <View style={[styles.container, { backgroundColor: bg }]}>
        <LinearGradient
          colors={isDark ? ["#1e293b", "#334155"] : ["#2563eb", "#1d4ed8"]}
          style={styles.header}
        >
          <Text style={styles.headerTitle}>Start Session</Text>
          <Text style={styles.headerSub}>Create an attendance session for your class</Text>
        </LinearGradient>

        <ScrollView contentContainerStyle={styles.formContent} showsVerticalScrollIndicator={false}>
          <Animated.View entering={FadeInDown.delay(100)} style={[styles.formCard, { backgroundColor: cardBg, borderColor: border }]}>
            <Text style={[styles.formLabel, { color: textPrimary }]}>Class Name</Text>
            <TextInput
              style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: border }]}
              placeholder="e.g. CS101 - Data Structures"
              placeholderTextColor={textSecondary}
              value={className}
              onChangeText={setClassName}
              autoCapitalize="words"
            />

            <Text style={[styles.formLabel, { color: textPrimary, marginTop: 20 }]}>Grace Period</Text>
            <View style={styles.graceRow}>
              {GRACE_OPTIONS.map((mins) => (
                <Pressable
                  key={mins}
                  style={[
                    styles.graceOption,
                    { borderColor: gracePeriod === mins ? "#2563eb" : border },
                    gracePeriod === mins && { backgroundColor: "rgba(37,99,235,0.1)" },
                  ]}
                  onPress={() => {
                    setGracePeriod(mins);
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                >
                  <Text style={[styles.graceText, { color: gracePeriod === mins ? "#2563eb" : textSecondary }]}>
                    {mins} min
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.infoRow}>
              <MaterialCommunityIcons name="information-outline" size={16} color={textSecondary} />
              <Text style={[styles.infoText, { color: textSecondary }]}>
                Students can mark attendance as "present" within {gracePeriod} minutes. After that, they'll be marked "late" for {gracePeriod + 15} minutes, then "absent".
              </Text>
            </View>

            <Pressable
              style={({ pressed }) => [styles.startSessionBtn, pressed && { opacity: 0.85 }, creating && { opacity: 0.5 }]}
              onPress={startSession}
              disabled={creating}
            >
              <LinearGradient colors={["#059669", "#047857"]} style={styles.startBtnInner} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                {creating ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    <MaterialCommunityIcons name="broadcast" size={22} color="#fff" />
                    <Text style={styles.startBtnLabel}>Start Session</Text>
                  </>
                )}
              </LinearGradient>
            </Pressable>
          </Animated.View>
        </ScrollView>
      </View>
    );
  }

  // ── Active Session View ──
  const presentCount = punchedStudents.filter((s) => s.status === "present").length;
  const lateCount = punchedStudents.filter((s) => s.status === "late").length;

  return (
    <View style={[styles.container, { backgroundColor: bg }]}>
      <LinearGradient
        colors={["#059669", "#047857"]}
        style={styles.header}
      >
        <View style={styles.sessionHeaderRow}>
          <View>
            <Text style={styles.sessionClassName}>{activeSession?.class_name}</Text>
            <Text style={styles.sessionStartedAt}>
              Started at {new Date(activeSession?.started_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
            </Text>
          </View>
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>LIVE</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView contentContainerStyle={styles.sessionContent} showsVerticalScrollIndicator={false}>
        {/* OTP Display */}
        <Animated.View entering={FadeIn} style={[styles.otpCard, { backgroundColor: cardBg, borderColor: border }]}>
          <Text style={[styles.otpLabel, { color: textSecondary }]}>CURRENT OTP</Text>
          <Text style={[styles.otpDisplay, { color: textPrimary }]}>
            {currentOTP.split("").join("  ")}
          </Text>
          <View style={styles.timerRow}>
            <MaterialCommunityIcons name="timer-outline" size={16} color={otpSecondsLeft <= 10 ? "#ef4444" : "#10b981"} />
            <Text style={[styles.timerText, { color: otpSecondsLeft <= 10 ? "#ef4444" : "#10b981" }]}>
              {otpSecondsLeft}s remaining
            </Text>
          </View>
          <View style={styles.progressBar}>
            <View style={[styles.progressFill, { width: `${(otpSecondsLeft / 60) * 100}%` }]} />
          </View>
          <Text style={[styles.otpHint, { color: textSecondary }]}>
            Announce this code to your class. It auto-rotates every 60 seconds.
          </Text>
        </Animated.View>

        {/* Student Count */}
        <View style={styles.countRow}>
          <View style={[styles.countCard, { backgroundColor: "rgba(16,185,129,0.1)" }]}>
            <Text style={[styles.countNum, { color: "#10b981" }]}>{presentCount}</Text>
            <Text style={[styles.countLabel, { color: "#10b981" }]}>Present</Text>
          </View>
          <View style={[styles.countCard, { backgroundColor: "rgba(245,158,11,0.1)" }]}>
            <Text style={[styles.countNum, { color: "#f59e0b" }]}>{lateCount}</Text>
            <Text style={[styles.countLabel, { color: "#f59e0b" }]}>Late</Text>
          </View>
          <View style={[styles.countCard, { backgroundColor: "rgba(59,130,246,0.1)" }]}>
            <Text style={[styles.countNum, { color: "#3b82f6" }]}>{punchedStudents.length}</Text>
            <Text style={[styles.countLabel, { color: "#3b82f6" }]}>Total</Text>
          </View>
        </View>

        {/* Live Punch Feed */}
        <View style={styles.sectionHeader}>
          <MaterialCommunityIcons name="account-check" size={20} color={isDark ? "#60a5fa" : "#3b82f6"} />
          <Text style={[styles.sectionTitle, { color: textPrimary }]}>Punch Feed</Text>
        </View>

        {punchedStudents.length === 0 ? (
          <View style={[styles.emptyFeed, { backgroundColor: cardBg, borderColor: border }]}>
            <MaterialCommunityIcons name="account-clock" size={40} color={textSecondary} />
            <Text style={[styles.emptyText, { color: textSecondary }]}>Waiting for students to punch in...</Text>
          </View>
        ) : (
          punchedStudents.map((student, idx) => (
            <View key={student.id} style={[styles.studentRow, { backgroundColor: cardBg, borderColor: border }]}>
              <View style={[styles.studentAvatar, { backgroundColor: student.status === "late" ? "#fef3c7" : "#d1fae5" }]}>
                <Text style={[styles.studentInitials, { color: student.status === "late" ? "#d97706" : "#059669" }]}>
                  {student.profiles?.name?.charAt(0)?.toUpperCase() || "?"}
                </Text>
              </View>
              <View style={styles.studentInfo}>
                <Text style={[styles.studentName, { color: textPrimary }]}>
                  {student.profiles?.name || "Unknown"}
                </Text>
                <Text style={[styles.studentRoll, { color: textSecondary }]}>
                  {student.profiles?.roll_number || ""} | {new Date(student.punch_in_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                </Text>
              </View>
              <View style={[styles.statusBadge, { backgroundColor: student.status === "late" ? "rgba(245,158,11,0.15)" : "rgba(16,185,129,0.15)" }]}>
                <Text style={[styles.statusText, { color: student.status === "late" ? "#d97706" : "#059669" }]}>
                  {student.status === "late" ? "Late" : "Present"}
                </Text>
              </View>
            </View>
          ))
        )}

        {/* End Session */}
        <Pressable
          style={({ pressed }) => [styles.endBtn, pressed && { opacity: 0.85 }]}
          onPress={endSession}
          disabled={ending}
        >
          {ending ? (
            <ActivityIndicator color="#ef4444" />
          ) : (
            <>
              <MaterialCommunityIcons name="stop-circle" size={22} color="#ef4444" />
              <Text style={styles.endBtnText}>End Session</Text>
            </>
          )}
        </Pressable>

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
  headerTitle: { fontSize: 24, fontWeight: "700", color: "#fff" },
  headerSub: { fontSize: 14, color: "rgba(255,255,255,0.7)", marginTop: 4 },
  formContent: { padding: 20 },
  formCard: { padding: 20, borderRadius: 20, borderWidth: 1 },
  formLabel: { fontSize: 14, fontWeight: "600", marginBottom: 8 },
  input: {
    height: 50, borderRadius: 12, paddingHorizontal: 16,
    fontSize: 15, borderWidth: 1,
  },
  graceRow: { flexDirection: "row", gap: 10 },
  graceOption: {
    flex: 1, paddingVertical: 12, borderRadius: 12,
    borderWidth: 1.5, alignItems: "center",
  },
  graceText: { fontSize: 14, fontWeight: "600" },
  infoRow: {
    flexDirection: "row", gap: 8, marginTop: 16,
    backgroundColor: "rgba(59,130,246,0.06)", padding: 12, borderRadius: 10,
  },
  infoText: { fontSize: 12, flex: 1, lineHeight: 18 },
  startSessionBtn: { marginTop: 24, borderRadius: 14, overflow: "hidden" },
  startBtnInner: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 16, gap: 8,
  },
  startBtnLabel: { fontSize: 16, fontWeight: "700", color: "#fff" },
  sessionHeaderRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
  },
  sessionClassName: { fontSize: 22, fontWeight: "700", color: "#fff" },
  sessionStartedAt: { fontSize: 13, color: "rgba(255,255,255,0.7)", marginTop: 4 },
  liveBadge: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: "rgba(255,255,255,0.2)", paddingHorizontal: 10,
    paddingVertical: 5, borderRadius: 10,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#fff" },
  liveText: { fontSize: 11, fontWeight: "700", color: "#fff" },
  sessionContent: { padding: 20 },
  otpCard: {
    padding: 24, borderRadius: 20, borderWidth: 1,
    alignItems: "center", marginBottom: 20,
  },
  otpLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 2, marginBottom: 8 },
  otpDisplay: { fontSize: 48, fontWeight: "800", letterSpacing: 8, marginBottom: 12 },
  timerRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  timerText: { fontSize: 14, fontWeight: "600" },
  progressBar: {
    width: "100%", height: 4, borderRadius: 2,
    backgroundColor: "rgba(148,163,184,0.2)", marginBottom: 12, overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 2, backgroundColor: "#10b981" },
  otpHint: { fontSize: 12, textAlign: "center", lineHeight: 18 },
  countRow: { flexDirection: "row", gap: 10, marginBottom: 20 },
  countCard: { flex: 1, padding: 14, borderRadius: 14, alignItems: "center" },
  countNum: { fontSize: 28, fontWeight: "700" },
  countLabel: { fontSize: 11, fontWeight: "600", marginTop: 2 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  sectionTitle: { fontSize: 18, fontWeight: "700" },
  emptyFeed: {
    padding: 32, borderRadius: 16, alignItems: "center", gap: 8,
    borderWidth: 1,
  },
  emptyText: { fontSize: 14, fontWeight: "500" },
  studentRow: {
    flexDirection: "row", alignItems: "center", padding: 14,
    borderRadius: 14, borderWidth: 1, marginBottom: 8, gap: 12,
  },
  studentAvatar: {
    width: 40, height: 40, borderRadius: 12,
    justifyContent: "center", alignItems: "center",
  },
  studentInitials: { fontSize: 16, fontWeight: "700" },
  studentInfo: { flex: 1 },
  studentName: { fontSize: 14, fontWeight: "600" },
  studentRoll: { fontSize: 12, marginTop: 2 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  statusText: { fontSize: 11, fontWeight: "700" },
  endBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 16, borderRadius: 14, gap: 8, marginTop: 24,
    backgroundColor: "rgba(239,68,68,0.1)", borderWidth: 1,
    borderColor: "rgba(239,68,68,0.2)",
  },
  endBtnText: { fontSize: 16, fontWeight: "600", color: "#ef4444" },
});
