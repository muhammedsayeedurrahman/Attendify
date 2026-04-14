import { MaterialCommunityIcons } from "@expo/vector-icons";
import dayjs from "dayjs";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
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

export default function ODRequestScreen({ navigation, profile, isActive }) {
  const { isDark } = useTheme();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Upload proof state for a selected request
  const [selectedRequestId, setSelectedRequestId] = useState(null);
  const [proofImage, setProofImage] = useState(null);
  const [reasonText, setReasonText] = useState("");

  useEffect(() => {
    if (isActive) loadRequests();
  }, [isActive]);

  const loadRequests = async () => {
    if (!profile?.id) return;
    try {
      const { data } = await supabase
        .from("od_requests")
        .select("*, sessions:session_id(class_name), staff:staff_id(name)")
        .eq("student_id", profile.id)
        .order("created_at", { ascending: false });

      setRequests(data || []);
    } catch (err) {
      console.error("OD requests error:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.7,
    });

    if (!result.canceled && result.assets?.[0]) {
      setProofImage(result.assets[0]);
    }
  };

  const submitProof = async (requestId) => {
    if (!proofImage && !reasonText.trim()) {
      Alert.alert("Required", "Please upload proof or provide a reason.");
      return;
    }

    setUploading(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      let proofUrl = null;

      // Upload image to Supabase Storage
      if (proofImage) {
        const ext = proofImage.uri.split(".").pop() || "jpg";
        const fileName = `${profile.id}/${Date.now()}.${ext}`;
        const response = await fetch(proofImage.uri);
        const blob = await response.blob();

        const { error: uploadError } = await supabase.storage
          .from("od-proofs")
          .upload(fileName, blob, { contentType: `image/${ext}` });

        if (uploadError) throw new Error(uploadError.message);

        const { data: urlData } = supabase.storage
          .from("od-proofs")
          .getPublicUrl(fileName);

        proofUrl = urlData?.publicUrl;
      }

      // Update the OD request
      const updates = {};
      if (proofUrl) updates.proof_url = proofUrl;
      if (reasonText.trim()) updates.reason = reasonText.trim();

      const { error } = await supabase
        .from("od_requests")
        .update(updates)
        .eq("id", requestId);

      if (error) throw new Error(error.message);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Submitted", "Your OD proof has been submitted for review.");
      setSelectedRequestId(null);
      setProofImage(null);
      setReasonText("");
      loadRequests();
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setUploading(false);
    }
  };

  const bg = isDark ? "#0f172a" : "#f8fafc";
  const cardBg = isDark ? "#1e293b" : "#fff";
  const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
  const textSecondary = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#334155" : "#e2e8f0";
  const inputBg = isDark ? "#0f172a" : "#f1f5f9";

  const getStatusColor = (status) => {
    switch (status) {
      case "approved": return "#10b981";
      case "rejected": return "#ef4444";
      default: return "#f59e0b";
    }
  };

  const getStatusBg = (status) => {
    switch (status) {
      case "approved": return "rgba(16,185,129,0.1)";
      case "rejected": return "rgba(239,68,68,0.1)";
      default: return "rgba(245,158,11,0.1)";
    }
  };

  const renderRequest = ({ item, index }) => {
    const isExpanded = selectedRequestId === item.id;

    return (
      <Animated.View entering={FadeInDown.delay(index * 50)}>
        <Pressable
          style={[styles.requestCard, { backgroundColor: cardBg, borderColor: border }]}
          onPress={() => {
            setSelectedRequestId(isExpanded ? null : item.id);
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          }}
        >
          {/* Header */}
          <View style={styles.requestHeader}>
            <View style={styles.requestLeft}>
              <View style={[styles.statusDot, { backgroundColor: getStatusColor(item.status) }]} />
              <View>
                <Text style={[styles.requestTitle, { color: textPrimary }]}>
                  {item.sessions?.class_name || "On Duty"}
                </Text>
                <Text style={[styles.requestDate, { color: textSecondary }]}>
                  {dayjs(item.created_at).format("MMM DD, YYYY")} | Granted by {item.staff?.name || "Staff"}
                </Text>
              </View>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: getStatusBg(item.status) }]}>
              <Text style={[styles.statusText, { color: getStatusColor(item.status) }]}>
                {item.status.charAt(0).toUpperCase() + item.status.slice(1)}
              </Text>
            </View>
          </View>

          <Text style={[styles.requestReason, { color: textSecondary }]}>
            {item.reason}
          </Text>

          {/* Proof upload section for pending requests */}
          {isExpanded && item.status === "pending" && !item.proof_url && (
            <View style={[styles.proofSection, { borderTopColor: border }]}>
              <Text style={[styles.proofTitle, { color: textPrimary }]}>Submit Proof</Text>

              <Pressable style={[styles.uploadBtn, { borderColor: border }]} onPress={pickImage}>
                {proofImage ? (
                  <Image source={{ uri: proofImage.uri }} style={styles.proofPreview} />
                ) : (
                  <>
                    <MaterialCommunityIcons name="camera-plus" size={28} color={textSecondary} />
                    <Text style={[styles.uploadText, { color: textSecondary }]}>Tap to upload proof</Text>
                  </>
                )}
              </Pressable>

              <TextInput
                style={[styles.reasonInput, { backgroundColor: inputBg, color: textPrimary, borderColor: border }]}
                placeholder="Add details (optional)"
                placeholderTextColor={textSecondary}
                value={reasonText}
                onChangeText={setReasonText}
                multiline
              />

              <Pressable
                style={[styles.submitBtn, uploading && { opacity: 0.5 }]}
                onPress={() => submitProof(item.id)}
                disabled={uploading}
              >
                <LinearGradient colors={["#2563eb", "#1d4ed8"]} style={styles.submitBtnInner}>
                  {uploading ? <ActivityIndicator color="#fff" /> : (
                    <>
                      <MaterialCommunityIcons name="send" size={18} color="#fff" />
                      <Text style={styles.submitBtnText}>Submit Proof</Text>
                    </>
                  )}
                </LinearGradient>
              </Pressable>
            </View>
          )}

          {/* Show proof if already submitted */}
          {isExpanded && item.proof_url && (
            <View style={[styles.proofSection, { borderTopColor: border }]}>
              <Text style={[styles.proofTitle, { color: textPrimary }]}>Proof Submitted</Text>
              <Image source={{ uri: item.proof_url }} style={styles.proofPreview} resizeMode="contain" />
            </View>
          )}

          {isExpanded && item.status !== "pending" && (
            <View style={[styles.proofSection, { borderTopColor: border }]}>
              <View style={styles.reviewRow}>
                <MaterialCommunityIcons
                  name={item.status === "approved" ? "check-circle" : "close-circle"}
                  size={20}
                  color={getStatusColor(item.status)}
                />
                <Text style={[styles.reviewText, { color: textSecondary }]}>
                  {item.status === "approved" ? "Approved" : "Rejected"} on{" "}
                  {item.reviewed_at ? dayjs(item.reviewed_at).format("MMM DD, h:mm A") : "N/A"}
                </Text>
              </View>
            </View>
          )}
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
        <Text style={styles.headerTitle}>OD Requests</Text>
        <Text style={styles.headerSub}>
          {requests.filter((r) => r.status === "pending").length} pending
        </Text>
      </LinearGradient>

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
              <MaterialCommunityIcons name="file-document-check-outline" size={48} color={textSecondary} />
              <Text style={[styles.emptyText, { color: textSecondary }]}>No OD requests</Text>
              <Text style={[styles.emptySubtext, { color: textSecondary }]}>
                Your teacher will grant OD when applicable
              </Text>
            </View>
          }
        />
      )}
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
  requestCard: { borderRadius: 16, padding: 16, borderWidth: 1, marginBottom: 12 },
  requestHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 },
  requestLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  requestTitle: { fontSize: 16, fontWeight: "600" },
  requestDate: { fontSize: 12, marginTop: 2 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  statusText: { fontSize: 11, fontWeight: "700" },
  requestReason: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
  proofSection: { marginTop: 12, paddingTop: 12, borderTopWidth: 1 },
  proofTitle: { fontSize: 14, fontWeight: "600", marginBottom: 10 },
  uploadBtn: {
    height: 120, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed",
    justifyContent: "center", alignItems: "center", marginBottom: 12, overflow: "hidden",
  },
  uploadText: { fontSize: 13, marginTop: 4 },
  proofPreview: { width: "100%", height: 120, borderRadius: 12 },
  reasonInput: {
    height: 60, borderRadius: 12, paddingHorizontal: 14, paddingTop: 12,
    fontSize: 14, borderWidth: 1, textAlignVertical: "top", marginBottom: 12,
  },
  submitBtn: { borderRadius: 12, overflow: "hidden" },
  submitBtnInner: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 14, gap: 8,
  },
  submitBtnText: { fontSize: 15, fontWeight: "700", color: "#fff" },
  reviewRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  reviewText: { fontSize: 13 },
  emptyContainer: { alignItems: "center", paddingTop: 100, gap: 8 },
  emptyText: { fontSize: 16, fontWeight: "600" },
  emptySubtext: { fontSize: 13, textAlign: "center" },
});
