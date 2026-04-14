import { MaterialCommunityIcons } from "@expo/vector-icons";
import dayjs from "dayjs";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useTheme } from "../ThemeContext";
import { supabase } from "../../lib/supabase";

export default function StaffHistoryScreen({ navigation, profile, isActive }) {
  const { isDark } = useTheme();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedSession, setSelectedSession] = useState(null);
  const [sessionStudents, setSessionStudents] = useState([]);
  const [modalVisible, setModalVisible] = useState(false);

  useEffect(() => {
    if (isActive) loadSessions();
  }, [isActive]);

  const loadSessions = async () => {
    if (!profile?.id) return;
    try {
      const { data } = await supabase
        .from("sessions")
        .select("*, attendance(count)")
        .eq("staff_id", profile.id)
        .order("started_at", { ascending: false })
        .limit(50);

      setSessions(data || []);
    } catch (err) {
      console.error("StaffHistory error:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const viewSessionDetail = async (session) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedSession(session);

    const { data } = await supabase
      .from("attendance")
      .select("*, profiles:student_id(name, roll_number)")
      .eq("session_id", session.id)
      .order("punch_in_at", { ascending: true });

    setSessionStudents(data || []);
    setModalVisible(true);
  };

  const bg = isDark ? "#0f172a" : "#f8fafc";
  const cardBg = isDark ? "#1e293b" : "#fff";
  const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
  const textSecondary = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#334155" : "#e2e8f0";

  const renderSession = ({ item, index }) => {
    const count = item.attendance?.[0]?.count || 0;
    const isActive = item.is_active;
    const date = dayjs(item.started_at);

    return (
      <Animated.View entering={FadeInDown.delay(index * 50)}>
        <Pressable
          style={[styles.sessionCard, { backgroundColor: cardBg, borderColor: isActive ? "#10b981" : border }]}
          onPress={() => viewSessionDetail(item)}
        >
          <View style={styles.sessionLeft}>
            <View style={[styles.dateBox, { backgroundColor: isActive ? "rgba(16,185,129,0.1)" : "rgba(59,130,246,0.1)" }]}>
              <Text style={[styles.dateDay, { color: isActive ? "#10b981" : "#3b82f6" }]}>{date.format("DD")}</Text>
              <Text style={[styles.dateMonth, { color: isActive ? "#10b981" : "#3b82f6" }]}>{date.format("MMM")}</Text>
            </View>
          </View>

          <View style={styles.sessionMiddle}>
            <View style={styles.nameRow}>
              <Text style={[styles.sessionName, { color: textPrimary }]}>{item.class_name}</Text>
              {isActive && (
                <View style={styles.activeDot}>
                  <View style={styles.activeDotInner} />
                </View>
              )}
            </View>
            <Text style={[styles.sessionTime, { color: textSecondary }]}>
              {date.format("h:mm A")}
              {item.closed_at ? ` - ${dayjs(item.closed_at).format("h:mm A")}` : " - Ongoing"}
            </Text>
          </View>

          <View style={styles.sessionRight}>
            <Text style={[styles.studentCount, { color: textPrimary }]}>{count}</Text>
            <Text style={[styles.studentLabel, { color: textSecondary }]}>students</Text>
          </View>

          <MaterialCommunityIcons name="chevron-right" size={20} color={textSecondary} />
        </Pressable>
      </Animated.View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: bg }]}>
      <LinearGradient
        colors={isDark ? ["#1e293b", "#334155"] : ["#2563eb", "#1d4ed8"]}
        style={styles.header}
      >
        <Text style={styles.headerTitle}>Session History</Text>
        <Text style={styles.headerSub}>
          {sessions.length} sessions total
        </Text>
      </LinearGradient>

      {loading ? (
        <ActivityIndicator size="large" color="#3b82f6" style={{ flex: 1 }} />
      ) : (
        <FlatList
          data={sessions}
          renderItem={renderSession}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadSessions(); }} />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <MaterialCommunityIcons name="history" size={48} color={textSecondary} />
              <Text style={[styles.emptyText, { color: textSecondary }]}>No sessions yet</Text>
            </View>
          }
        />
      )}

      {/* Session Detail Modal */}
      <Modal visible={modalVisible} animationType="slide" transparent onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: cardBg }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: textPrimary }]}>{selectedSession?.class_name}</Text>
                <Text style={[styles.modalSub, { color: textSecondary }]}>
                  {selectedSession && dayjs(selectedSession.started_at).format("MMM DD, YYYY | h:mm A")}
                </Text>
              </View>
              <Pressable onPress={() => setModalVisible(false)}>
                <MaterialCommunityIcons name="close" size={24} color={textSecondary} />
              </Pressable>
            </View>

            {/* Stats */}
            <View style={styles.modalStats}>
              <View style={[styles.modalStatCard, { backgroundColor: "rgba(16,185,129,0.1)" }]}>
                <Text style={[styles.modalStatNum, { color: "#10b981" }]}>
                  {sessionStudents.filter((s) => s.status === "present").length}
                </Text>
                <Text style={[styles.modalStatLabel, { color: "#10b981" }]}>Present</Text>
              </View>
              <View style={[styles.modalStatCard, { backgroundColor: "rgba(245,158,11,0.1)" }]}>
                <Text style={[styles.modalStatNum, { color: "#f59e0b" }]}>
                  {sessionStudents.filter((s) => s.status === "late").length}
                </Text>
                <Text style={[styles.modalStatLabel, { color: "#f59e0b" }]}>Late</Text>
              </View>
              <View style={[styles.modalStatCard, { backgroundColor: "rgba(59,130,246,0.1)" }]}>
                <Text style={[styles.modalStatNum, { color: "#3b82f6" }]}>{sessionStudents.length}</Text>
                <Text style={[styles.modalStatLabel, { color: "#3b82f6" }]}>Total</Text>
              </View>
            </View>

            {/* Student List */}
            <FlatList
              data={sessionStudents}
              keyExtractor={(item) => item.id}
              showsVerticalScrollIndicator={false}
              renderItem={({ item }) => (
                <View style={[styles.studentRow, { borderBottomColor: border }]}>
                  <View style={[styles.studentAvatar, { backgroundColor: item.status === "late" ? "#fef3c7" : "#d1fae5" }]}>
                    <Text style={{ color: item.status === "late" ? "#d97706" : "#059669", fontWeight: "700" }}>
                      {item.profiles?.name?.charAt(0) || "?"}
                    </Text>
                  </View>
                  <View style={styles.studentInfo}>
                    <Text style={[styles.studentName, { color: textPrimary }]}>{item.profiles?.name || "Unknown"}</Text>
                    <Text style={[styles.studentMeta, { color: textSecondary }]}>
                      {item.profiles?.roll_number || ""} | {dayjs(item.punch_in_at).format("h:mm A")} | {item.verification_method || "otp"}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: item.status === "late" ? "rgba(245,158,11,0.15)" : "rgba(16,185,129,0.15)" }]}>
                    <Text style={{ fontSize: 11, fontWeight: "600", color: item.status === "late" ? "#d97706" : "#059669" }}>
                      {item.status === "late" ? "Late" : "Present"}
                    </Text>
                  </View>
                </View>
              )}
              ListEmptyComponent={
                <View style={{ padding: 40, alignItems: "center" }}>
                  <Text style={{ color: textSecondary }}>No attendance records</Text>
                </View>
              }
            />
          </View>
        </View>
      </Modal>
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
  listContent: { padding: 16, paddingBottom: 80 },
  sessionCard: {
    flexDirection: "row", alignItems: "center", padding: 14,
    borderRadius: 14, borderWidth: 1, marginBottom: 10, gap: 12,
  },
  sessionLeft: {},
  dateBox: { width: 48, height: 48, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  dateDay: { fontSize: 18, fontWeight: "700" },
  dateMonth: { fontSize: 10, fontWeight: "600" },
  sessionMiddle: { flex: 1 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  sessionName: { fontSize: 15, fontWeight: "600" },
  activeDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "rgba(16,185,129,0.3)", justifyContent: "center", alignItems: "center" },
  activeDotInner: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#10b981" },
  sessionTime: { fontSize: 12, marginTop: 2 },
  sessionRight: { alignItems: "center" },
  studentCount: { fontSize: 20, fontWeight: "700" },
  studentLabel: { fontSize: 10 },
  emptyContainer: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 100, gap: 8 },
  emptyText: { fontSize: 16, fontWeight: "500" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  modalContent: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: "85%" },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: "700" },
  modalSub: { fontSize: 13, marginTop: 4 },
  modalStats: { flexDirection: "row", gap: 10, marginBottom: 20 },
  modalStatCard: { flex: 1, padding: 12, borderRadius: 12, alignItems: "center" },
  modalStatNum: { fontSize: 24, fontWeight: "700" },
  modalStatLabel: { fontSize: 11, fontWeight: "600", marginTop: 2 },
  studentRow: {
    flexDirection: "row", alignItems: "center", paddingVertical: 12,
    borderBottomWidth: 1, gap: 12,
  },
  studentAvatar: { width: 36, height: 36, borderRadius: 10, justifyContent: "center", alignItems: "center" },
  studentInfo: { flex: 1 },
  studentName: { fontSize: 14, fontWeight: "600" },
  studentMeta: { fontSize: 12, marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
});
