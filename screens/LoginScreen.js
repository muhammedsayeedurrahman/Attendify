import { MaterialCommunityIcons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import * as LocalAuthentication from "expo-local-authentication";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import Animated, {
  FadeIn,
  FadeInDown,
  SlideInDown,
} from "react-native-reanimated";

// Legacy API (kept for backward compatibility)
import { getHistory, loginByPin, punchActionMobile } from "../api";

// Supabase auth
import { loginUser, loginStudent, registerUser, getCurrentSession } from "../lib/auth";

const { width } = Dimensions.get("window");

/* ───────────────────────── Theme Tokens ───────────────────────── */

const palette = {
  accent:      "#2563EB",
  accentLight: "#3B82F6",
  accentMuted: "rgba(37,99,235,0.08)",
  accentBorder:"rgba(37,99,235,0.18)",
  green:       "#059669",
  greenLight:  "#10B981",
  greenMuted:  "rgba(5,150,105,0.08)",
  greenBorder: "rgba(5,150,105,0.16)",
  red:         "#DC2626",
  redLight:    "#EF4444",
  redMuted:    "rgba(220,38,38,0.08)",
  redBorder:   "rgba(220,38,38,0.16)",
  white:       "#FFFFFF",
};

const themes = {
  dark: {
    ...palette,
    scheme:          "dark",
    statusBar:       "light-content",
    bg:              "#000000",
    bgSecondary:     "#0F172A",
    surface:         "#1E293B",
    surfaceElevated: "#1E293B",
    surfaceBorder:   "rgba(255,255,255,0.06)",
    text:            "#F8FAFC",
    textSecondary:   "#94A3B8",
    textTertiary:    "#64748B",
    separator:       "rgba(255,255,255,0.06)",
    pinBg:           "rgba(15,23,42,0.8)",
    pinBorder:       "rgba(100,116,139,0.25)",
    pinDot:          "#FFFFFF",
    avatarBg:        "#2563EB",
    modalBg:         "#0F172A",
    blurTint:        "dark",
    gradientBg:      ["#000000", "#0A0F1E", "#0F172A"],
    punchInColors:   ["#059669", "#047857"],
    punchOutColors:  ["#DC2626", "#B91C1C"],
    accentGradient:  ["#2563EB", "#1D4ED8"],
  },
  light: {
    ...palette,
    scheme:          "light",
    statusBar:       "dark-content",
    bg:              "#FFFFFF",
    bgSecondary:     "#F8FAFC",
    surface:         "#F1F5F9",
    surfaceElevated: "#FFFFFF",
    surfaceBorder:   "rgba(0,0,0,0.06)",
    text:            "#0F172A",
    textSecondary:   "#475569",
    textTertiary:    "#94A3B8",
    separator:       "rgba(0,0,0,0.06)",
    pinBg:           "#F1F5F9",
    pinBorder:       "rgba(0,0,0,0.10)",
    pinDot:          "#0F172A",
    avatarBg:        "#2563EB",
    modalBg:         "#FFFFFF",
    blurTint:        "light",
    gradientBg:      ["#FFFFFF", "#F8FAFC", "#F1F5F9"],
    punchInColors:   ["#059669", "#047857"],
    punchOutColors:  ["#DC2626", "#B91C1C"],
    accentGradient:  ["#2563EB", "#1D4ED8"],
  },
};

/* ──────────────────────── Component ──────────────────────── */

export default function LoginScreen({ navigation }) {
  const colorScheme = useColorScheme();
  const t = themes[colorScheme === "light" ? "light" : "dark"];

  // Auth mode: "select" (role pick), "login" (Supabase login), "register", "legacy" (old PIN flow)
  const [authMode, setAuthMode] = useState("select");
  const [role, setRole] = useState("student"); // "staff" or "student"

  // Supabase form fields
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [busy, setBusy] = useState(false);

  // Legacy PIN auth state
  const [pin, setPin] = useState(["", "", "", ""]);
  const [note, setNote] = useState("");
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricType, setBiometricType] = useState("");
  const [registeredUsers, setRegisteredUsers] = useState([]);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [showPinModal, setShowPinModal] = useState(false);
  const [currentLocation, setCurrentLocation] = useState(null);

  const loginBoxes = useRef([]);

  /* ── Lifecycle ── */

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    checkBiometrics();
    loadRegisteredUsers();
    requestLocationPermission();
    checkExistingSession();
    return () => clearInterval(timer);
  }, []);

  /* ── Check for existing Supabase session ── */
  const checkExistingSession = async () => {
    try {
      const result = await getCurrentSession();
      if (result?.profile) {
        navigateToRole(result.profile);
      }
    } catch {}
  };

  const navigateToRole = (profile) => {
    if (profile.role === "staff") {
      navigation.replace("StaffTabs", { profile });
    } else if (profile.role === "student") {
      navigation.replace("StudentTabs", { profile });
    }
  };

  /* ── Location ── */
  const requestLocationPermission = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") getCurrentLocationData();
    } catch {}
  };

  const getCurrentLocationData = async () => {
    try {
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const address = await Location.reverseGeocodeAsync({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      });
      setCurrentLocation({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        address: address[0] ? `${address[0].city || ""}, ${address[0].region || ""}` : "Location Active",
      });
    } catch {}
  };

  /* ── Biometrics ── */
  const checkBiometrics = async () => {
    const compatible = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (compatible && enrolled) {
      setBiometricAvailable(true);
      setBiometricType(
        types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION) ? "Face ID" : "Touch ID"
      );
    }
  };

  const loadRegisteredUsers = async () => {
    try {
      const data = await AsyncStorage.getItem("registered_users");
      if (data) setRegisteredUsers(JSON.parse(data));
    } catch {}
  };

  /* ── Supabase Login ── */
  const handleSupabaseLogin = async () => {
    if (role === "student" && !rollNumber.trim()) {
      Alert.alert("Required", "Please enter your roll number.");
      return;
    }
    if (role === "staff" && !email.trim()) {
      Alert.alert("Required", "Please enter your email.");
      return;
    }
    if (!password.trim()) {
      Alert.alert("Required", "Please enter your password.");
      return;
    }

    setBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      let result;
      if (role === "student") {
        result = await loginStudent(rollNumber.trim(), password);
      } else {
        result = await loginUser(email.trim(), password);
      }

      if (!result.success) {
        throw new Error(result.msg);
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      navigateToRole(result.profile);
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Login Failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  /* ── Supabase Register ── */
  const handleRegister = async () => {
    if (!name.trim() || !email.trim() || !password.trim()) {
      Alert.alert("Required", "Please fill in name, email, and password.");
      return;
    }
    if (role === "student" && !rollNumber.trim()) {
      Alert.alert("Required", "Please enter your roll number.");
      return;
    }

    setBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      const result = await registerUser({
        email: email.trim(),
        password,
        role,
        name: name.trim(),
        department: department.trim() || null,
        rollNumber: role === "student" ? rollNumber.trim() : null,
      });

      if (!result.success) throw new Error(result.msg);

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Registered", "Account created successfully. Please log in.", [
        { text: "OK", onPress: () => setAuthMode("login") },
      ]);
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Registration Failed", e.message);
    } finally {
      setBusy(false);
    }
  };

  /* ── Legacy PIN Login ── */
  const onDigit = (idx, v) => {
    if (!/^\d?$/.test(v)) return;
    const next = [...pin];
    next[idx] = v;
    setPin(next);
    if (v && idx < 3) loginBoxes.current[idx + 1]?.focus();
    else if (v && idx === 3) loginWithPin(next.join(""));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const loginWithPin = async (finalPin = pin.join("")) => {
    if (finalPin.length < 4) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Incomplete PIN", "Please enter your 4-digit PIN.");
      return;
    }
    try {
      setBusy(true);
      const auth = await loginByPin(finalPin);
      if (!auth?.success) throw new Error(auth.msg || "Invalid PIN entered.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setShowPinModal(false);
      setPin(["", "", "", ""]);
      const authRole = (auth.role || "").toLowerCase();
      if (authRole === "employee") {
        const hist = await getHistory(auth.user.id);
        navigation.replace("MainTabs", { user: auth.user, hist });
      } else if (authRole === "admin") {
        navigation.replace("Admin", { user: auth.user });
      }
      setBusy(false);
    } catch (e) {
      setBusy(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Login Failed", e.message);
      setPin(["", "", "", ""]);
    }
  };

  /* ── Formatters ── */
  const formatTime = () =>
    currentTime.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });

  const formatDate = () =>
    currentTime.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  const greeting =
    currentTime.getHours() < 12 ? "Good Morning" : currentTime.getHours() < 18 ? "Good Afternoon" : "Good Evening";

  const ds = dynamicStyles(t);

  /* ─────────────────────── ROLE SELECT SCREEN ─────────────────────── */
  if (authMode === "select") {
    return (
      <>
        <StatusBar barStyle={t.statusBar} />
        <LinearGradient colors={t.gradientBg} style={s.page}>
          <ScrollView contentContainerStyle={s.scrollContainer} showsVerticalScrollIndicator={false}>
            {/* Clock */}
            <Animated.View entering={FadeInDown.delay(80).springify()} style={s.clockSection}>
              <Text style={[s.clockTime, { color: t.text }]}>{formatTime()}</Text>
              <Text style={[s.clockDate, { color: t.textSecondary }]}>{formatDate()}</Text>
              <View style={ds.greetingPill}>
                <Text style={[s.greetingText, { color: t.textTertiary }]}>{greeting}</Text>
              </View>
            </Animated.View>

            {/* Location */}
            {currentLocation && (
              <Animated.View entering={FadeIn.delay(180)} style={ds.locationRow}>
                <View style={ds.locationIcon}>
                  <MaterialCommunityIcons name="map-marker-outline" size={15} color={t.greenLight} />
                </View>
                <Text style={[s.locationText, { color: t.textSecondary }]} numberOfLines={1}>
                  {currentLocation.address}
                </Text>
              </Animated.View>
            )}

            {/* Brand */}
            <Animated.View entering={FadeInDown.delay(200).springify()} style={s.brandSection}>
              <Text style={[s.brandName, { color: t.text }]}>Attendify</Text>
              <Text style={[s.brandTag, { color: t.textTertiary }]}>College Attendance System</Text>
            </Animated.View>

            {/* Role Selection */}
            <Animated.View entering={FadeInDown.delay(280).springify()} style={s.punchRow}>
              <Pressable
                style={({ pressed }) => [s.punchCard, pressed && s.punchCardPressed]}
                onPress={() => { setRole("staff"); setAuthMode("login"); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); }}
              >
                <LinearGradient colors={["#2563EB", "#1D4ED8"]} style={s.punchGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                  <View style={s.punchIconWrap}>
                    <MaterialCommunityIcons name="school-outline" size={28} color="#fff" />
                  </View>
                  <Text style={s.punchTitle}>I am Staff</Text>
                  <Text style={s.punchSub}>Teacher / Faculty</Text>
                </LinearGradient>
              </Pressable>

              <Pressable
                style={({ pressed }) => [s.punchCard, pressed && s.punchCardPressed]}
                onPress={() => { setRole("student"); setAuthMode("login"); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); }}
              >
                <LinearGradient colors={["#059669", "#047857"]} style={s.punchGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                  <View style={s.punchIconWrap}>
                    <MaterialCommunityIcons name="account-school-outline" size={28} color="#fff" />
                  </View>
                  <Text style={s.punchTitle}>I am Student</Text>
                  <Text style={s.punchSub}>Enroll / Attend</Text>
                </LinearGradient>
              </Pressable>
            </Animated.View>

            {/* Legacy Login Option */}
            <Animated.View entering={FadeInDown.delay(400).springify()} style={s.loginActions}>
              <Pressable
                style={({ pressed }) => [s.pinLink, pressed && { opacity: 0.6 }]}
                onPress={() => setAuthMode("legacy")}
              >
                <MaterialCommunityIcons name="lock-outline" size={15} color={t.textTertiary} />
                <Text style={[s.pinLinkText, { color: t.textTertiary }]}>Legacy PIN Login</Text>
              </Pressable>
            </Animated.View>

            <View style={{ height: 48 }} />
          </ScrollView>
        </LinearGradient>
      </>
    );
  }

  /* ─────────────────────── LOGIN / REGISTER FORM ─────────────────────── */
  if (authMode === "login" || authMode === "register") {
    const isRegister = authMode === "register";

    return (
      <>
        <StatusBar barStyle={t.statusBar} />
        <LinearGradient colors={t.gradientBg} style={s.page}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={s.scrollContainer} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Back */}
              <Animated.View entering={FadeIn.delay(50)}>
                <Pressable
                  style={[s.backBtn, { backgroundColor: t.surfaceBorder }]}
                  onPress={() => { setAuthMode("select"); setEmail(""); setPassword(""); setRollNumber(""); setName(""); setDepartment(""); }}
                >
                  <MaterialCommunityIcons name="arrow-left" size={20} color={t.text} />
                </Pressable>
              </Animated.View>

              {/* Header */}
              <Animated.View entering={FadeInDown.delay(100).springify()} style={s.formHeader}>
                <LinearGradient
                  colors={role === "staff" ? ["#2563EB", "#1D4ED8"] : ["#059669", "#047857"]}
                  style={s.formIconBg}
                >
                  <MaterialCommunityIcons
                    name={role === "staff" ? "school-outline" : "account-school-outline"}
                    size={32} color="#fff"
                  />
                </LinearGradient>
                <Text style={[s.formTitle, { color: t.text }]}>
                  {isRegister ? "Create Account" : `${role === "staff" ? "Staff" : "Student"} Login`}
                </Text>
                <Text style={[s.formSubtitle, { color: t.textSecondary }]}>
                  {isRegister
                    ? `Register as ${role}`
                    : role === "student"
                      ? "Enter your roll number and password"
                      : "Enter your email and password"
                  }
                </Text>
              </Animated.View>

              {/* Form */}
              <Animated.View entering={FadeInDown.delay(200).springify()} style={ds.card}>
                {isRegister && (
                  <>
                    <Text style={[s.inputLabel, { color: t.textSecondary }]}>Full Name</Text>
                    <TextInput
                      style={[s.formInput, { backgroundColor: t.pinBg, borderColor: t.pinBorder, color: t.text }]}
                      placeholder="Enter your full name"
                      placeholderTextColor={t.textTertiary}
                      value={name}
                      onChangeText={setName}
                      autoCapitalize="words"
                    />
                  </>
                )}

                {role === "student" && (
                  <>
                    <Text style={[s.inputLabel, { color: t.textSecondary }]}>Roll Number</Text>
                    <TextInput
                      style={[s.formInput, { backgroundColor: t.pinBg, borderColor: t.pinBorder, color: t.text }]}
                      placeholder="e.g. CS2101"
                      placeholderTextColor={t.textTertiary}
                      value={rollNumber}
                      onChangeText={setRollNumber}
                      autoCapitalize="characters"
                    />
                  </>
                )}

                {(role === "staff" || isRegister) && (
                  <>
                    <Text style={[s.inputLabel, { color: t.textSecondary }]}>Email</Text>
                    <TextInput
                      style={[s.formInput, { backgroundColor: t.pinBg, borderColor: t.pinBorder, color: t.text }]}
                      placeholder="your@email.com"
                      placeholderTextColor={t.textTertiary}
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                    />
                  </>
                )}

                {isRegister && (
                  <>
                    <Text style={[s.inputLabel, { color: t.textSecondary }]}>Department</Text>
                    <TextInput
                      style={[s.formInput, { backgroundColor: t.pinBg, borderColor: t.pinBorder, color: t.text }]}
                      placeholder="e.g. Computer Science"
                      placeholderTextColor={t.textTertiary}
                      value={department}
                      onChangeText={setDepartment}
                      autoCapitalize="words"
                    />
                  </>
                )}

                <Text style={[s.inputLabel, { color: t.textSecondary }]}>Password</Text>
                <TextInput
                  style={[s.formInput, { backgroundColor: t.pinBg, borderColor: t.pinBorder, color: t.text }]}
                  placeholder="Enter password"
                  placeholderTextColor={t.textTertiary}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                />

                {/* Submit */}
                <Pressable
                  style={({ pressed }) => [
                    s.primaryBtn,
                    { backgroundColor: role === "staff" ? "#2563EB" : "#059669" },
                    pressed && { opacity: 0.85 },
                    busy && { opacity: 0.5 },
                  ]}
                  onPress={isRegister ? handleRegister : handleSupabaseLogin}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <MaterialCommunityIcons name={isRegister ? "account-plus" : "login"} size={18} color="#fff" />
                      <Text style={s.primaryBtnText}>{isRegister ? "Register" : "Login"}</Text>
                    </>
                  )}
                </Pressable>

                {/* Toggle Login/Register */}
                <Pressable
                  style={({ pressed }) => [s.toggleLink, pressed && { opacity: 0.6 }]}
                  onPress={() => setAuthMode(isRegister ? "login" : "register")}
                >
                  <Text style={[s.toggleText, { color: t.textTertiary }]}>
                    {isRegister ? "Already have an account? Login" : "Don't have an account? Register"}
                  </Text>
                </Pressable>
              </Animated.View>

              <View style={{ height: 48 }} />
            </ScrollView>
          </KeyboardAvoidingView>
        </LinearGradient>
      </>
    );
  }

  /* ─────────────────────── LEGACY PIN LOGIN ─────────────────────── */
  return (
    <>
      <StatusBar barStyle={t.statusBar} />
      <LinearGradient colors={t.gradientBg} style={s.page}>
        <ScrollView contentContainerStyle={s.scrollContainer} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {/* Back */}
          <Animated.View entering={FadeIn.delay(50)}>
            <Pressable style={[s.backBtn, { backgroundColor: t.surfaceBorder }]} onPress={() => setAuthMode("select")}>
              <MaterialCommunityIcons name="arrow-left" size={20} color={t.text} />
            </Pressable>
          </Animated.View>

          {/* Clock */}
          <Animated.View entering={FadeInDown.delay(80).springify()} style={s.clockSection}>
            <Text style={[s.clockTime, { color: t.text }]}>{formatTime()}</Text>
            <Text style={[s.clockDate, { color: t.textSecondary }]}>{formatDate()}</Text>
          </Animated.View>

          {/* Brand */}
          <Animated.View entering={FadeInDown.delay(200).springify()} style={s.brandSection}>
            <Text style={[s.brandName, { color: t.text }]}>InstantLog</Text>
            <Text style={[s.brandTag, { color: t.textTertiary }]}>Biometric Attendance System</Text>
          </Animated.View>

          {/* Login with PIN Button */}
          <Animated.View entering={FadeInDown.delay(300).springify()} style={s.loginActions}>
            <Pressable
              style={({ pressed }) => [
                s.biometricBtn,
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => { setPin(["", "", "", ""]); setShowPinModal(true); }}
            >
              <LinearGradient colors={t.accentGradient} style={s.biometricBtnGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                <MaterialCommunityIcons name="lock-outline" size={22} color="#fff" />
                <Text style={s.biometricBtnText}>Login with PIN</Text>
              </LinearGradient>
            </Pressable>
          </Animated.View>

          <View style={{ height: 48 }} />
        </ScrollView>

        {/* PIN Modal (Legacy) */}
        <Modal visible={showPinModal} animationType="fade" transparent statusBarTranslucent>
          <BlurView intensity={90} tint={t.blurTint} style={s.modalOverlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => { setShowPinModal(false); setPin(["", "", "", ""]); }} />
            <Animated.View entering={SlideInDown.springify().damping(20)} style={[s.modalSheet, { backgroundColor: t.modalBg }]}>
              <View style={s.modalHandle} />
              <View style={s.modalHeader}>
                <LinearGradient colors={t.accentGradient} style={s.modalIconBg}>
                  <MaterialCommunityIcons name="lock-outline" size={32} color="#fff" />
                </LinearGradient>
                <Text style={[s.modalTitle, { color: t.text }]}>Login with PIN</Text>
                <Text style={[s.modalSubtitle, { color: t.textSecondary }]}>Enter your 4-digit PIN to continue</Text>
              </View>

              <View style={s.pinRow}>
                {pin.map((digit, index) => (
                  <View key={index} style={s.pinSlot}>
                    <TextInput
                      ref={(ref) => (loginBoxes.current[index] = ref)}
                      style={[ds.modalPinBox, digit && ds.modalPinBoxActive]}
                      value={digit}
                      onChangeText={(v) => onDigit(index, v)}
                      keyboardType="number-pad"
                      maxLength={1}
                      secureTextEntry
                      textContentType="oneTimeCode"
                      autoFocus={index === 0}
                    />
                    {digit ? <View style={[s.modalPinDot, { backgroundColor: t.pinDot }]} /> : null}
                  </View>
                ))}
              </View>

              <Pressable
                style={({ pressed }) => [s.primaryBtn, { backgroundColor: t.accent }, pressed && { opacity: 0.85 }, busy && { opacity: 0.5 }]}
                onPress={() => loginWithPin()}
                disabled={busy}
              >
                {busy ? <ActivityIndicator color="#fff" /> : (
                  <>
                    <Text style={s.primaryBtnText}>Continue</Text>
                    <MaterialCommunityIcons name="arrow-right" size={18} color="#fff" />
                  </>
                )}
              </Pressable>

              <Pressable style={({ pressed }) => [s.cancelBtn, pressed && { opacity: 0.6 }]} onPress={() => { setShowPinModal(false); setPin(["", "", "", ""]); }}>
                <Text style={[s.cancelText, { color: t.textTertiary }]}>Cancel</Text>
              </Pressable>
            </Animated.View>
          </BlurView>
        </Modal>
      </LinearGradient>
    </>
  );
}

/* ─────────── Dynamic (theme-aware) style factories ─────────── */

function dynamicStyles(t) {
  return StyleSheet.create({
    greetingPill: {
      marginTop: 10, paddingHorizontal: 14, paddingVertical: 5,
      borderRadius: 20, backgroundColor: t.surfaceBorder,
    },
    locationRow: {
      flexDirection: "row", alignItems: "center", alignSelf: "center",
      backgroundColor: t.greenMuted, paddingHorizontal: 14, paddingVertical: 8,
      borderRadius: 20, marginBottom: 28, borderWidth: 1, borderColor: t.greenBorder,
    },
    locationIcon: {
      width: 28, height: 28, borderRadius: 14, backgroundColor: t.greenMuted,
      justifyContent: "center", alignItems: "center", marginRight: 8,
    },
    card: {
      backgroundColor: t.surface, borderRadius: 20, padding: 22,
      marginBottom: 16, borderWidth: 1, borderColor: t.surfaceBorder,
    },
    modalPinBox: {
      width: 62, height: 70, borderRadius: 16, backgroundColor: t.pinBg,
      borderWidth: 1.5, borderColor: t.pinBorder, fontSize: 30,
      fontWeight: "700", color: "transparent", textAlign: "center",
    },
    modalPinBoxActive: { borderColor: t.accent, backgroundColor: t.accentMuted },
  });
}

/* ─────────── Static styles ─────────── */

const s = StyleSheet.create({
  page: { flex: 1 },
  scrollContainer: {
    paddingTop: Platform.OS === "ios" ? 64 : 44,
    paddingHorizontal: 20, paddingBottom: 20,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: 12,
    justifyContent: "center", alignItems: "center", marginBottom: 16,
  },
  clockSection: { alignItems: "center", marginBottom: 20 },
  clockTime: { fontSize: 54, fontWeight: "200", letterSpacing: -4 },
  clockDate: { fontSize: 15, fontWeight: "400", marginTop: 2 },
  greetingText: { fontSize: 12, fontWeight: "600", letterSpacing: 0.8, textTransform: "uppercase" },
  locationText: { fontSize: 13, fontWeight: "500" },
  brandSection: { alignItems: "center", marginBottom: 28 },
  brandName: { fontSize: 28, fontWeight: "700", letterSpacing: -0.8 },
  brandTag: { fontSize: 13, fontWeight: "500", marginTop: 3, letterSpacing: 0.3 },
  punchRow: { flexDirection: "row", gap: 12, marginBottom: 24 },
  punchCard: {
    flex: 1, height: 148, borderRadius: 20, overflow: "hidden",
    elevation: 6, shadowColor: "#000", shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18, shadowRadius: 6,
  },
  punchCardPressed: { opacity: 0.88 },
  punchGradient: { flex: 1, justifyContent: "center", alignItems: "center", paddingVertical: 18 },
  punchIconWrap: {
    width: 56, height: 56, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.18)",
    justifyContent: "center", alignItems: "center", marginBottom: 10,
  },
  punchTitle: { fontSize: 15, fontWeight: "700", color: "#fff", letterSpacing: 0.2 },
  punchSub: { fontSize: 11, fontWeight: "500", color: "rgba(255,255,255,0.75)", marginTop: 2 },
  loginActions: { marginTop: 4, marginBottom: 8 },
  biometricBtn: {
    height: 52, borderRadius: 14, overflow: "hidden", elevation: 3,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12, shadowRadius: 4, marginBottom: 12,
  },
  biometricBtnGradient: {
    flex: 1, flexDirection: "row", justifyContent: "center",
    alignItems: "center", paddingHorizontal: 20, gap: 8,
  },
  biometricBtnText: { fontSize: 14, fontWeight: "600", color: "#fff" },
  pinLink: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 8, gap: 5,
  },
  pinLinkText: { fontSize: 13, fontWeight: "500" },
  formHeader: { alignItems: "center", marginBottom: 28 },
  formIconBg: {
    width: 76, height: 76, borderRadius: 22,
    justifyContent: "center", alignItems: "center", marginBottom: 14,
  },
  formTitle: { fontSize: 22, fontWeight: "700", marginBottom: 6 },
  formSubtitle: { fontSize: 14, textAlign: "center", lineHeight: 20 },
  inputLabel: { fontSize: 13, fontWeight: "600", marginBottom: 6, marginTop: 14 },
  formInput: {
    height: 50, borderRadius: 14, paddingHorizontal: 16,
    fontSize: 15, borderWidth: 1.5,
  },
  primaryBtn: {
    flexDirection: "row", height: 52, borderRadius: 14,
    justifyContent: "center", alignItems: "center", gap: 8, marginTop: 20,
  },
  primaryBtnText: { fontSize: 15, fontWeight: "700", color: "#fff", letterSpacing: 0.2 },
  toggleLink: { alignItems: "center", paddingVertical: 14 },
  toggleText: { fontSize: 14, fontWeight: "500" },
  pinRow: { flexDirection: "row", justifyContent: "center", gap: 10, marginBottom: 18 },
  pinSlot: { position: "relative" },
  modalPinDot: {
    position: "absolute", width: 14, height: 14, borderRadius: 7, top: 28, left: 24,
  },
  modalOverlay: { flex: 1, justifyContent: "flex-end" },
  modalSheet: {
    borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingTop: 8, paddingHorizontal: 24,
    paddingBottom: Platform.OS === "ios" ? 40 : 24,
    borderTopWidth: 1, borderColor: "rgba(255,255,255,0.08)",
  },
  modalHandle: {
    width: 36, height: 4, backgroundColor: "rgba(148,163,184,0.35)",
    borderRadius: 2, alignSelf: "center", marginBottom: 22,
  },
  modalHeader: { alignItems: "center", marginBottom: 28 },
  modalIconBg: {
    width: 76, height: 76, borderRadius: 22,
    justifyContent: "center", alignItems: "center", marginBottom: 14,
  },
  modalTitle: { fontSize: 22, fontWeight: "700", marginBottom: 6 },
  modalSubtitle: { fontSize: 14, textAlign: "center", lineHeight: 20 },
  cancelBtn: { height: 44, justifyContent: "center", alignItems: "center", marginTop: 4 },
  cancelText: { fontSize: 15, fontWeight: "600" },
});
