import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as SplashScreenExpo from "expo-splash-screen";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { checkDeviceIntegrity } from "./lib/integrity";

// Screens
import AdminScreen from "./screens/AdminScreen";
import LoginScreen from "./screens/LoginScreen";
import MainTabs from "./screens/MainTabs";
import AnimatedSplash from "./screens/SplashScreen";

// Role-based screens
import StaffTabs from "./screens/staff/StaffTabs";
import StudentTabs from "./screens/student/StudentTabs";

// Theme
import { ThemeProvider, useTheme } from "./screens/ThemeContext";

SplashScreenExpo.preventAutoHideAsync();

const Stack = createNativeStackNavigator();

function AppNavigator() {
  const { isDark } = useTheme();

  return (
    <NavigationContainer theme={isDark ? DarkTheme : DefaultTheme}>
      <Stack.Navigator initialRouteName="Login" screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="MainTabs" component={MainTabs} />
        <Stack.Screen name="Admin" component={AdminScreen} />
        <Stack.Screen name="StaffTabs" component={StaffTabs} />
        <Stack.Screen name="StudentTabs" component={StudentTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  const [appReady, setAppReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [integrityFailure, setIntegrityFailure] = useState(null);

  useEffect(() => {
    prepareApp();
  }, []);

  const prepareApp = async () => {
    try {
      const integrity = await checkDeviceIntegrity();
      if (!integrity.ok) {
        setIntegrityFailure(integrity);
      }
    } catch (e) {
      // Fail closed: if the integrity module itself crashed (e.g. stripped APK,
      // tampered build), block the app rather than letting the user proceed.
      console.warn("App prepare error:", e);
      setIntegrityFailure({
        ok: false,
        reason: "integrity_check_error",
        message:
          "Device integrity check could not complete. Reinstall Attendify from the official store and retry.",
      });
    } finally {
      setAppReady(true);
      await SplashScreenExpo.hideAsync();
    }
  };

  if (!appReady) return null;

  if (integrityFailure) {
    return <BlockedScreen failure={integrityFailure} />;
  }

  if (!splashDone) {
    return <AnimatedSplash onFinish={() => setSplashDone(true)} />;
  }

  return (
    <ThemeProvider>
      <AppNavigator />
    </ThemeProvider>
  );
}

function BlockedScreen({ failure }) {
  return (
    <View style={blockedStyles.container}>
      <Text style={blockedStyles.title}>Attendify Cannot Run Here</Text>
      <Text style={blockedStyles.message}>{failure.message}</Text>
      <Text style={blockedStyles.code}>code: {failure.reason}</Text>
    </View>
  );
}

const blockedStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0b0f1a",
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  title: {
    color: "#f87171",
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 16,
    textAlign: "center",
  },
  message: {
    color: "#e2e8f0",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 24,
  },
  code: {
    color: "#64748b",
    fontSize: 12,
    fontFamily: "monospace",
  },
});