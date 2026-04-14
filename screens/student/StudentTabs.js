import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRef, useState, useEffect } from "react";
import {
  Animated,
  Dimensions,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import PagerView from "react-native-pager-view";
import { useTheme } from "../ThemeContext";

import StudentHomeScreen from "./StudentHomeScreen";
import HistoryScreen from "../HistoryScreen";
import CalendarScreen from "../CalendarScreen";
import ODRequestScreen from "./ODRequestScreen";
import ProfileScreen from "../ProfileScreen";

const { width } = Dimensions.get("window");
const TAB_COUNT = 5;
const TAB_WIDTH = width / TAB_COUNT;

const TABS = [
  { name: "Punch", icon: "scan-outline", iconFilled: "scan", label: "Punch" },
  { name: "History", icon: "time-outline", iconFilled: "time", label: "History" },
  { name: "Calendar", icon: "calendar-outline", iconFilled: "calendar", label: "Calendar" },
  { name: "OD", icon: "document-text-outline", iconFilled: "document-text", label: "OD/Leave" },
  { name: "Profile", icon: "person-outline", iconFilled: "person", label: "Profile" },
];

const TabButton = ({ tab, isFocused, onPress }) => {
  const scaleAnim = useRef(new Animated.Value(1)).current;

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() =>
        Animated.spring(scaleAnim, { toValue: 0.92, tension: 300, friction: 3, useNativeDriver: true }).start()
      }
      onPressOut={() =>
        Animated.spring(scaleAnim, { toValue: 1, tension: 300, friction: 3, useNativeDriver: true }).start()
      }
      style={styles.tabButton}
    >
      <Animated.View style={[styles.tabContent, { transform: [{ scale: scaleAnim }] }]}>
        <Ionicons
          name={isFocused ? tab.iconFilled : tab.icon}
          size={isFocused ? 22 : 20}
          color={isFocused ? "#007AFF" : "#8E8E93"}
        />
        <Text style={[styles.tabLabel, { color: isFocused ? "#007AFF" : "#8E8E93", fontWeight: isFocused ? "600" : "500" }]}>
          {tab.label}
        </Text>
      </Animated.View>
    </Pressable>
  );
};

const StudentTabBar = ({ currentPage, onTabPress }) => {
  const { isDark } = useTheme();
  const indicatorPos = useRef(new Animated.Value(currentPage * TAB_WIDTH)).current;

  useEffect(() => {
    Animated.spring(indicatorPos, {
      toValue: currentPage * TAB_WIDTH,
      tension: 250, friction: 20, useNativeDriver: true,
    }).start();
  }, [currentPage]);

  return (
    <View style={[styles.tabBarContainer, { backgroundColor: isDark ? "rgba(28,28,30,0.95)" : "rgba(249,249,249,0.94)" }]}>
      <Animated.View style={[styles.indicator, { transform: [{ translateX: indicatorPos }] }]}>
        <View style={styles.indicatorLine} />
      </Animated.View>
      {TABS.map((tab, index) => (
        <TabButton
          key={tab.name}
          tab={tab}
          isFocused={currentPage === index}
          onPress={() => {
            if (Platform.OS === "ios") Haptics.impactAsync(Haptics.ImpactFeedbackType.Light);
            onTabPress(index);
          }}
        />
      ))}
    </View>
  );
};

export default function StudentTabs({ route, navigation }) {
  const profile = route?.params?.profile || {};
  const [currentPage, setCurrentPage] = useState(0);
  const pagerRef = useRef(null);

  const handleTabPress = (index) => {
    pagerRef.current?.setPage(index);
    if (index === currentPage) {
      setCurrentPage(-1);
      requestAnimationFrame(() => setCurrentPage(index));
    }
  };

  // Build a user object compatible with existing HistoryScreen/CalendarScreen/ProfileScreen
  const userCompat = {
    id: profile.id,
    name: profile.name,
    emp_code: profile.roll_number || profile.id,
    ...profile,
  };

  return (
    <View style={styles.container}>
      <PagerView
        ref={pagerRef}
        style={styles.pager}
        initialPage={0}
        onPageSelected={(e) => setCurrentPage(e.nativeEvent.position)}
        overdrag={Platform.OS === "android"}
      >
        <View key="0" style={styles.page}>
          <StudentHomeScreen navigation={navigation} profile={profile} isActive={currentPage === 0} />
        </View>
        <View key="1" style={styles.page}>
          <HistoryScreen navigation={navigation} route={{ params: { user: userCompat } }} isActive={currentPage === 1} />
        </View>
        <View key="2" style={styles.page}>
          <CalendarScreen navigation={navigation} route={{ params: { user: userCompat } }} />
        </View>
        <View key="3" style={styles.page}>
          <ODRequestScreen navigation={navigation} profile={profile} isActive={currentPage === 3} />
        </View>
        <View key="4" style={styles.page}>
          <ProfileScreen navigation={navigation} route={{ params: { user: userCompat } }} />
        </View>
      </PagerView>
      <StudentTabBar currentPage={currentPage} onTabPress={handleTabPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  pager: { flex: 1 },
  page: { flex: 1 },
  tabBarContainer: {
    position: "absolute", bottom: 0, left: 0, right: 0,
    height: Platform.OS === "ios" ? 50 : 55,
    flexDirection: "row",
    borderTopWidth: 0.33,
    borderTopColor: "rgba(60,60,67,0.29)",
  },
  tabButton: { flex: 1, alignItems: "center", justifyContent: "center" },
  tabContent: {
    alignItems: "center", justifyContent: "center",
    paddingTop: Platform.OS === "ios" ? 6 : 8,
  },
  tabLabel: { fontSize: 10, letterSpacing: 0.1, marginTop: 2 },
  indicator: {
    position: "absolute", top: 0, width: TAB_WIDTH,
    alignItems: "center", height: 2,
  },
  indicatorLine: {
    width: 24, height: 2, borderRadius: 1,
    backgroundColor: "#007AFF",
  },
});
