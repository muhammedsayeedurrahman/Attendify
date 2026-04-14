import { MaterialCommunityIcons } from "@expo/vector-icons";
import dayjs from "dayjs";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useTheme } from "../ThemeContext";
import { supabase } from "../../lib/supabase";

export default function ODManageScreen({ navigation, profile, isActive }) {
  const { isDark } = useTheme();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState("pending");
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [processing, setProcessing] = useState(false);

  // Grant OD state
  const [showGrant, setShowGrant] = useState(false);
  const [grantRolls, setGrantRolls] = useState("");
  const [grantReason, setGrantReason] = useState("");
  const [granting, setGranting] = useState(false);

  useEffect(() => {
    if (isActive) loadRequests();
  }, [isActive, filter]);

  const loadRequests = async () => {
    if (!profile?.id) return;
    try {
      const { data } = await supabase
        .from("od_requests")
        .select("*, profiles:student_id(name, roll_number), sessions:session_id(class_name)")
        .eq("staff_id", profile.id)
        .eq("status", filter)
        .order("created_at", { ascending: false });

      setRequests(data || []);
    } catch (err) {
      console.error("OD load error:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleAction = async (requestId, action) => {
    setProcessing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      const { error } = await supabase
        .from("od_requests")
        .update({
          status: action,
          reviewed_at: new Date().toISOString(),
        })
        .eq("id", requestId);

      if (error) throw new Error(error.message);

      // If approved and has session_id, update attendance
      if (action === "approved") {
        const req = requests.find((r) => r.id === requestId);
        if (req?.session_id) {
          await supabase
            .from("attendance")
            .upsert({
              session_id: req.session_id,
              student_id: req.student_id,
              status: "present",
              verification_method: "manual",
            });
        }
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setModalVisible(false);
      loadRequests();
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setProcessing(false);
    }
  };

  const grantOD = async () => {
    if (!grantRolls.trim() || !grantReason.trim()) {
      Alert.alert("Required", "Please enter roll numbers and reason.");
      return;
    }

    setGranting(true);
    try {
      const rolls = grantRolls.split(",").map((r) => r.trim()).filter(Boolean);

      // Look up student IDs by roll numbers
      const { data: students } = await supabase
        .from("profiles")
        .select("id, roll_number")
        .in("roll_number", rolls)
        .eq("role", "student");

      if (!students?.length) {
        Alert.alert("Not Found", "No students found with those roll numbers.");
        setGranting(false);
        return;
      }

      const inserts = students.map((s) => ({
        student_id: s.id,
        staff_id: profile.id,
        reason: grantReason.trim(),
        status: "pending",
      }));

      const { error } = await supabase.from("od_requests").insert(inserts);
      if (error) throw new Error(error.message);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Success", `OD granted to ${students.length} student(s). They need to submit proof.`);
      setShowGrant(false);
      setGrantRolls("");
      setGrantReason("");
      loadRequests();
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setGranting(false);
    }
  };

  const bg = isDark ? "#0f172a" : "#f8fafc";
  const cardBg = isDark ? "#1e293b" : "#fff";
  const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
  const textSecondary = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#334155" : "#e2e8f0";
  const inputBg = isDark ? "#0f172a" : "#f1f5f9";

  const renderRequest = ({ item, index }) => (
    <Animated.View entering={FadeInDown.delay(index * 50)}>
      <Pressable
        style={[styles.requestCard, { backgroundColor: cardBg, borderColor: border }]}
        onPress={() => {
          setSelectedRequest(item);
          setModalVisible(true);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        }}
      >
        <View style={styles.requestRow}>
          <View style={[styles.avatar, { backgroundColor: "rgba(37,99,235,0.1)" }]}>
            <Text style={{ color: "#2563eb", fontWeight: "700" }}>
              {item.profiles?.name?.charAt(0) || "?"}
            </Text>
          </View>
          <View style={styles.requestInfo}>
            <Text style={[styles.requestName, { color: textPrimary }]}>{item.profiles?.name || "Unknown"}</Text>
            <Text style={[styles.requestMeta, { color: textSecondary }]}>
              {item.profiles?.roll_number || ""} | {dayjs(item.created_at).format("MMM DD, h:mm A")}
            </Text>
            <Text style={[styles.requestReason, { color: textSecondary }]} numberOfLines={1}>
              {item.reason}
            </Text>
          </View>
          {item.proof_url && (
            <MaterialCommunityIcons name="paperclip" size={18} color={textSecondary} />
          )}
          <MaterialCommunityIcons name="chevron-right" size={20} color={textSecondary} />
        </View>
      </Pressable>
    </Animated.View>
  );

  return (
    <View style={[styles.container, { backgroundColor: bg }]}>
      <LinearGradient
        colors={isDark ? ["#1e293b", "#334155"] : ["#2563eb", "#1d4ed8"]}
        style={styles.header}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.headerTitle}>OD Management</Text>
            <Text style={styles.headerSub}>{requests.length} {filter} requests</Text>
          </View>
          <Pressable
            style={styles.grantBtn}
            onPress={() => setShowGrant(true)}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={styles.grantBtnText}>Grant OD</Text>
          </Pressable>
        </View>
      </LinearGradient>

      {/* Filter Tabs */}
      <View style={[styles.filterRow, { borderBottomColor: border }]}>
        {["pending", "approved", "rejected"].map((f) => (
          <Pressable
            key={f}
            style={[styles.filterTab, filter === f && styles.filterTabActive]}
            onPress={() => { setFilter(f); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); }}
          >
            <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator size="large" color="#3b82f6" style={{ flex: 1 }} />
      ) : (
        <FlatList
          data={requests}
          renderItem={renderRequest}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadRequests(); }} />}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <MaterialCommunityIcons name="file-document-outline" size={48} color={textSecondary} />
              <Text style={[styles.emptyText, { color: textSecondary }]}>No {filter} OD requests</Text>
            </View>
          }
        />
      )}

      {/* Request Detail Modal */}
      <Modal visible={modalVisible} animationType="slide" transparent onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: cardBg }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: textPrimary }]}>OD Request</Text>
              <Pressable onPress={() => setModalVisible(false)}>
                <MaterialCommunityIcons name="close" size={24} color={textSecondary} />
              </Pressable>
            </View>

            {selectedRequest && (
              <>
                <View style={[styles.detailRow, { borderBottomColor: border }]}>
                  <Text style={[styles.detailLabel, { color: textSecondary }]}>Student</Text>
                  <Text style={[styles.detailValue, { color: textPrimary }]}>{selectedRequest.profiles?.name}</Text>
                </View>
                <View style={[styles.detailRow, { borderBottomColor: border }]}>
                  <Text style={[styles.detailLabel, { color: textSecondary }]}>Roll Number</Text>
                  <Text style={[styles.detailValue, { color: textPrimary }]}>{selectedRequest.profiles?.roll_number || "N/A"}</Text>
                </View>
                <View style={[styles.detailRow, { borderBottomColor: border }]}>
                  <Text style={[styles.detailLabel, { color: textSecondary }]}>Reason</Text>
                  <Text style={[styles.detailValue, { color: textPrimary }]}>{selectedRequest.reason}</Text>
                </View>
                <View style={[styles.detailRow, { borderBottomColor: border }]}>
                  <Text style={[styles.detailLabel, { color: textSecondary }]}>Submitted</Text>
                  <Text style={[styles.detailValue, { color: textPrimary }]}>
                    {dayjs(selectedRequest.created_at).format("MMM DD, YYYY h:mm A")}
                  </Text>
                </View>
                {selectedRequest.sessions?.class_name && (
                  <View style={[styles.detailRow, { borderBottomColor: border }]}>
                    <Text style={[styles.detailLabel, { color: textSecondary }]}>Session</Text>
                    <Text style={[styles.detailValue, { color: textPrimary }]}>{selectedRequest.sessions.class_name}</Text>
                  </View>
                )}
                {selectedRequest.proof_url && (
                  <View style={styles.proofContainer}>
                    <Text style={[styles.detailLabel, { color: textSecondary, marginBottom: 8 }]}>Proof</Text>
                    <Image source={{ uri: selectedRequest.proof_url }} style={styles.proofImage} resizeMode="contain" />
                  </View>
                )}

                {selectedRequest.status === "pending" && (
                  <View style={styles.actionRow}>
                    <Pressable
                      style={[styles.rejectBtn, processing && { opacity: 0.5 }]}
                      onPress={() => handleAction(selectedRequest.id, "rejected")}
                      disabled={processing}
                    >
                      <MaterialCommunityIcons name="close" size={18} color="#ef4444" />
                      <Text style={styles.rejectText}>Reject</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.approveBtn, processing && { opacity: 0.5 }]}
                      onPress={() => handleAction(selectedRequest.id, "approved")}
                      disabled={processing}
                    >
                      {processing ? <ActivityIndicator color="#fff" size="small" /> : (
                        <>
                          <MaterialCommunityIcons name="check" size={18} color="#fff" />
                          <Text style={styles.approveText}>Approve</Text>
                        </>
                      )}
                    </Pressable>
                  </View>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Grant OD Modal */}
      <Modal visible={showGrant} animationType="slide" transparent onRequestClose={() => setShowGrant(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: cardBg }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: textPrimary }]}>Grant OD</Text>
              <Pressable onPress={() => setShowGrant(false)}>
                <MaterialCommunityIcons name="close" size={24} color={textSecondary} />
              </Pressable>
            </View>

            <Text style={[styles.formLabel, { color: textPrimary }]}>Student Roll Numbers</Text>
            <TextInput
              style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: border }]}
              placeholder="e.g. CS2101, CS2102, CS2103"
              placeholderTextColor={textSecondary}
              value={grantRolls}
              onChangeText={setGrantRolls}
              autoCapitalize="characters"
            />
            <Text style={[styles.inputHint, { color: textSecondary }]}>Separate multiple roll numbers with commas</Text>

            <Text style={[styles.formLabel, { color: textPrimary, marginTop: 16 }]}>Reason</Text>
            <TextInput
              style={[styles.input, styles.inputMulti, { backgroundColor: inputBg, color: textPrimary, borderColor: border }]}
              placeholder="e.g. Attending technical symposium"
              placeholderTextColor={textSecondary}
              value={grantReason}
              onChangeText={setGrantReason}
              multiline
              numberOfLines={3}
            />

            <Pressable
              style={[styles.grantSubmitBtn, granting && { opacity: 0.5 }]}
              onPress={grantOD}
              disabled={granting}
            >
              <LinearGradient colors={["#2563eb", "#1d4ed8"]} style={styles.grantSubmitInner}>
                {granting ? <ActivityIndicator color="#fff" /> : (
                  <>
                    <MaterialCommunityIcons name="send" size={18} color="#fff" />
                    <Text style={styles.grantSubmitText}>Grant OD</Text>
                  </>
                )}
              </LinearGradient>
            </Pressable>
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
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  headerTitle: { fontSize: 24, fontWeight: "700", color: "#fff" },
  headerSub: { fontSize: 14, color: "rgba(255,255,255,0.7)", marginTop: 4 },
  grantBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: "rgba(255,255,255,0.2)", paddingHorizontal: 12,
    paddingVertical: 8, borderRadius: 10,
  },
  grantBtnText: { fontSize: 13, fontWeight: "600", color: "#fff" },
  filterRow: {
    flexDirection: "row", paddingHorizontal: 16, paddingTop: 12,
    borderBottomWidth: 1, gap: 8,
  },
  filterTab: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
  filterTabActive: { backgroundColor: "rgba(37,99,235,0.1)" },
  filterText: { fontSize: 14, fontWeight: "500", color: "#94a3b8" },
  filterTextActive: { color: "#2563eb", fontWeight: "600" },
  listContent: { padding: 16, paddingBottom: 80 },
  requestCard: { borderRadius: 14, padding: 14, borderWidth: 1, marginBottom: 10 },
  requestRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 12, justifyContent: "center", alignItems: "center" },
  requestInfo: { flex: 1 },
  requestName: { fontSize: 15, fontWeight: "600" },
  requestMeta: { fontSize: 12, marginTop: 2 },
  requestReason: { fontSize: 12, marginTop: 2, fontStyle: "italic" },
  emptyContainer: { flex: 1, alignItems: "center", paddingTop: 100, gap: 8 },
  emptyText: { fontSize: 16, fontWeight: "500" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  modalContent: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: "85%" },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 20 },
  modalTitle: { fontSize: 20, fontWeight: "700" },
  detailRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 12, borderBottomWidth: 1 },
  detailLabel: { fontSize: 13, fontWeight: "500" },
  detailValue: { fontSize: 14, fontWeight: "600", flex: 1, textAlign: "right" },
  proofContainer: { paddingVertical: 12 },
  proofImage: { width: "100%", height: 200, borderRadius: 12 },
  actionRow: { flexDirection: "row", gap: 12, marginTop: 20 },
  rejectBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 14, borderRadius: 12, gap: 6,
    backgroundColor: "rgba(239,68,68,0.1)", borderWidth: 1, borderColor: "rgba(239,68,68,0.2)",
  },
  rejectText: { fontSize: 15, fontWeight: "600", color: "#ef4444" },
  approveBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 14, borderRadius: 12, gap: 6,
    backgroundColor: "#059669",
  },
  approveText: { fontSize: 15, fontWeight: "600", color: "#fff" },
  formLabel: { fontSize: 14, fontWeight: "600", marginBottom: 8 },
  input: { height: 50, borderRadius: 12, paddingHorizontal: 16, fontSize: 15, borderWidth: 1 },
  inputMulti: { height: 80, paddingTop: 12, textAlignVertical: "top" },
  inputHint: { fontSize: 11, marginTop: 4 },
  grantSubmitBtn: { marginTop: 24, borderRadius: 14, overflow: "hidden" },
  grantSubmitInner: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 16, gap: 8,
  },
  grantSubmitText: { fontSize: 16, fontWeight: "700", color: "#fff" },
});
