import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useTheme } from "../ThemeContext";
import { supabase } from "../../lib/supabase";
import { logoutUser } from "../../lib/auth";

export default function StaffHomeScreen({ navigation, profile, isActive }) {
  const { isDark } = useTheme();
  const [activeSessions, setActiveSessions] = useState([]);
  const [recentSessions, setRecentSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState({ today: 0, week: 0, totalStudents: 0 });

  useEffect(() => {
    if (isActive) loadData();
  }, [isActive]);

  const loadData = async () => {
    if (!profile?.id) return;
    try {
      // Fetch active sessions
      const { data: active } = await supabase
        .from("sessions")
        .select("*, attendance(count)")
        .eq("staff_id", profile.id)
        .eq("is_active", true)
        .order("started_at", { ascending: false });

      setActiveSessions(active || []);

      // Fetch recent closed sessions (last 7 days)
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data: recent } = await supabase
        .from("sessions")
        .select("*, attendance(count)")
        .eq("staff_id", profile.id)
        .eq("is_active", false)
        .gte("started_at", weekAgo)
        .order("started_at", { ascending: false })
        .limit(10);

      setRecentSessions(recent || []);

      // Calculate stats
      const today = new Date().toISOString().split("T")[0];
      const todaySessions = (active || []).filter(
        (s) => s.started_at?.startsWith(today)
      ).length + (recent || []).filter(
        (s) => s.started_at?.startsWith(today)
      ).length;

      setStats({
        today: todaySessions,
        week: (recent || []).length + (active || []).length,
        totalStudents: (active || []).reduce(
          (sum, s) => sum + (s.attendance?.[0]?.count || 0), 0
        ),
      });
    } catch (err) {
      console.error("StaffHome load error:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const onRefresh = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    loadData();
  };

  const handleLogout = async () => {
    await logoutUser();
    navigation.replace("Login");
  };

  const formatTime = (isoStr) => {
    if (!isoStr) return "--";
    return new Date(isoStr).toLocaleTimeString("en-US", {
      hour: "2-digit", minute: "2-digit", hour12: true,
    });
  };

  const bg = isDark ? "#0f172a" : "#f8fafc";
  const cardBg = isDark ? "#1e293b" : "#fff";
  const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
  const textSecondary = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#334155" : "#e2e8f0";

  return (
    <View style={[styles.container, { backgroundColor: bg }]}>
      {/* Header */}
      <LinearGradient
        colors={isDark ? ["#1e293b", "#334155"] : ["#2563eb", "#1d4ed8"]}
        style={styles.header}
      >
        <View style={styles.headerContent}>
          <View>
            <Text style={styles.greeting}>
              {new Date().getHours() < 12 ? "Good Morning" : new Date().getHours() < 18 ? "Good Afternoon" : "Good Evening"}
            </Text>
            <Text style={styles.userName}>{profile?.name || "Staff"}</Text>
            <Text style={styles.userDept}>{profile?.department || "Department"}</Text>
          </View>
          <Pressable onPress={handleLogout} style={styles.logoutBtn}>
            <MaterialCommunityIcons name="logout" size={22} color="#fff" />
          </Pressable>
        </View>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Stats Row */}
        <Animated.View entering={FadeInDown.delay(100)} style={styles.statsRow}>
          {[
            { icon: "calendar-today", color: "#3b82f6", value: stats.today, label: "Today" },
            { icon: "calendar-week", color: "#10b981", value: stats.week, label: "This Week" },
            { icon: "account-group", color: "#f59e0b", value: stats.totalStudents, label: "Students" },
          ].map((stat) => (
            <View key={stat.label} style={[styles.statCard, { backgroundColor: cardBg, borderColor: border }]}>
              <MaterialCommunityIcons name={stat.icon} size={24} color={stat.color} />
              <Text style={[styles.statValue, { color: textPrimary }]}>{stat.value}</Text>
              <Text style={[styles.statLabel, { color: textSecondary }]}>{stat.label}</Text>
            </View>
          ))}
        </Animated.View>

        {/* Start New Session Button */}
        <Animated.View entering={FadeInDown.delay(200)}>
          <Pressable
            style={({ pressed }) => [styles.startBtn, pressed && { opacity: 0.85 }]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              // Navigate to Session tab (index 1)
              navigation.getParent()?.setParams({ goToSession: true });
            }}
          >
            <LinearGradient
              colors={["#059669", "#047857"]}
              style={styles.startBtnGradient}
              start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            >
              <MaterialCommunityIcons name="plus-circle" size={24} color="#fff" />
              <Text style={styles.startBtnText}>Start New Session</Text>
            </LinearGradient>
          </Pressable>
        </Animated.View>

        {/* Active Sessions */}
        {activeSessions.length > 0 && (
          <Animated.View entering={FadeInDown.delay(300)}>
            <View style={styles.sectionHeader}>
              <MaterialCommunityIcons name="broadcast" size={20} color="#10b981" />
              <Text style={[styles.sectionTitle, { color: textPrimary }]}>Active Sessions</Text>
              <View style={styles.liveBadge}>
                <View style={styles.liveDot} />
                <Text style={styles.liveText}>LIVE</Text>
              </View>
            </View>
            {activeSessions.map((session) => (
              <Pressable
                key={session.id}
                style={[styles.sessionCard, { backgroundColor: cardBg, borderColor: "#10b981" }]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                }}
              >
                <View style={styles.sessionRow}>
                  <View style={styles.sessionInfo}>
                    <Text style={[styles.sessionName, { color: textPrimary }]}>{session.class_name}</Text>
                    <Text style={[styles.sessionMeta, { color: textSecondary }]}>
                      Started {formatTime(session.started_at)}
                    </Text>
                  </View>
                  <View style={styles.sessionStats}>
                    <View style={styles.otpBadge}>
                      <Text style={styles.otpText}>{session.otp_code || "----"}</Text>
                    </View>
                    <Text style={[styles.sessionCount, { color: textSecondary }]}>
                      {session.attendance?.[0]?.count || 0} students
                    </Text>
                  </View>
                </View>
              </Pressable>
            ))}
          </Animated.View>
        )}

        {/* Recent Sessions */}
        <Animated.View entering={FadeInDown.delay(400)}>
          <View style={styles.sectionHeader}>
            <MaterialCommunityIcons name="history" size={20} color={isDark ? "#60a5fa" : "#3b82f6"} />
            <Text style={[styles.sectionTitle, { color: textPrimary }]}>Recent Sessions</Text>
          </View>
          {loading ? (
            <ActivityIndicator size="large" color="#3b82f6" style={{ padding: 40 }} />
          ) : recentSessions.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: cardBg, borderColor: border }]}>
              <MaterialCommunityIcons name="calendar-blank" size={48} color={textSecondary} />
              <Text style={[styles.emptyText, { color: textSecondary }]}>No recent sessions</Text>
              <Text style={[styles.emptySubtext, { color: textSecondary }]}>Start a session to begin tracking attendance</Text>
            </View>
          ) : (
            recentSessions.map((session) => (
              <View key={session.id} style={[styles.sessionCard, { backgroundColor: cardBg, borderColor: border }]}>
                <View style={styles.sessionRow}>
                  <View style={styles.sessionInfo}>
                    <Text style={[styles.sessionName, { color: textPrimary }]}>{session.class_name}</Text>
                    <Text style={[styles.sessionMeta, { color: textSecondary }]}>
                      {new Date(session.started_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} | {formatTime(session.started_at)} - {formatTime(session.closed_at)}
                    </Text>
                  </View>
                  <View style={styles.sessionEndStats}>
                    <Text style={[styles.sessionCount, { color: textPrimary }]}>
                      {session.attendance?.[0]?.count || 0}
                    </Text>
                    <Text style={[styles.sessionCountLabel, { color: textSecondary }]}>students</Text>
                  </View>
                </View>
              </View>
            ))
          )}
        </Animated.View>

        <View style={{ height: 80 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingTop: 60, paddingBottom: 24, paddingHorizontal: 20,
    borderBottomLeftRadius: 24, borderBottomRightRadius: 24,
  },
  headerContent: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start",
  },
  greeting: { fontSize: 14, color: "rgba(255,255,255,0.7)", fontWeight: "500" },
  userName: { fontSize: 24, color: "#fff", fontWeight: "700", marginTop: 4 },
  userDept: { fontSize: 14, color: "rgba(255,255,255,0.7)", marginTop: 2 },
  logoutBtn: {
    width: 40, height: 40, borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.15)",
    justifyContent: "center", alignItems: "center",
  },
  scrollContent: { padding: 20 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 20 },
  statCard: {
    flex: 1, padding: 14, borderRadius: 16, alignItems: "center", gap: 6,
    borderWidth: 1,
  },
  statValue: { fontSize: 22, fontWeight: "700" },
  statLabel: { fontSize: 11, fontWeight: "500" },
  startBtn: { marginBottom: 24, borderRadius: 16, overflow: "hidden", elevation: 3 },
  startBtnGradient: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 16, gap: 10,
  },
  startBtnText: { fontSize: 16, fontWeight: "700", color: "#fff" },
  sectionHeader: {
    flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12,
  },
  sectionTitle: { fontSize: 18, fontWeight: "700", flex: 1 },
  liveBadge: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: "rgba(16,185,129,0.15)", paddingHorizontal: 8,
    paddingVertical: 3, borderRadius: 8,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#10b981" },
  liveText: { fontSize: 10, fontWeight: "700", color: "#10b981" },
  sessionCard: {
    borderRadius: 14, padding: 16, marginBottom: 10, borderWidth: 1,
  },
  sessionRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
  },
  sessionInfo: { flex: 1 },
  sessionName: { fontSize: 16, fontWeight: "600", marginBottom: 4 },
  sessionMeta: { fontSize: 12, fontWeight: "500" },
  sessionStats: { alignItems: "flex-end", gap: 4 },
  otpBadge: {
    backgroundColor: "rgba(37,99,235,0.1)", paddingHorizontal: 12,
    paddingVertical: 6, borderRadius: 8,
  },
  otpText: { fontSize: 18, fontWeight: "700", color: "#2563eb", letterSpacing: 4 },
  sessionCount: { fontSize: 12, fontWeight: "500" },
  sessionEndStats: { alignItems: "center" },
  sessionCountLabel: { fontSize: 10, fontWeight: "500" },
  emptyCard: {
    padding: 40, borderRadius: 16, alignItems: "center", gap: 8, borderWidth: 1,
  },
  emptyText: { fontSize: 16, fontWeight: "600" },
  emptySubtext: { fontSize: 13, textAlign: "center" },
});
