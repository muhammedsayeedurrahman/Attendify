import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as SplashScreenExpo from "expo-splash-screen";
import { useEffect, useState } from "react";

// Screens
import AdminScreen from "./screens/AdminScreen";
import LoginScreen from "./screens/LoginScreen";
import MainTabs from "./screens/MainTabs";
import AnimatedSplash from "./screens/SplashScreen";

// New role-based screens
import StaffTabs from "./screens/staff/StaffTabs";
import StudentTabs from "./screens/student/StudentTabs";

// Theme Context
import { ThemeProvider, useTheme } from "./screens/ThemeContext";

// Keep native splash visible until we manually hide it
SplashScreenExpo.preventAutoHideAsync();

const Stack = createNativeStackNavigator();

// Navigation with all routes
function AppNavigator() {
  const { isDark } = useTheme();

  return (
    <NavigationContainer theme={isDark ? DarkTheme : DefaultTheme}>
      <Stack.Navigator initialRouteName="Login" screenOptions={{ headerShown: false }}>
        {/* Auth */}
        <Stack.Screen name="Login" component={LoginScreen} />

        {/* Legacy routes (kept for backward compatibility) */}
        <Stack.Screen name="MainTabs" component={MainTabs} />
        <Stack.Screen name="Admin" component={AdminScreen} />

        {/* New role-based routes */}
        <Stack.Screen name="StaffTabs" component={StaffTabs} />
        <Stack.Screen name="StudentTabs" component={StudentTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

// Root Component
export default function App() {
  const [appReady, setAppReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    prepareApp();
  }, []);

  const prepareApp = async () => {
    try {
      await new Promise(resolve => setTimeout(resolve, 100));
    } catch (e) {
      console.warn('App prepare error:', e);
    } finally {
      setAppReady(true);
      await SplashScreenExpo.hideAsync();
    }
  };

  if (!appReady) return null;

  if (!splashDone) {
    return <AnimatedSplash onFinish={() => setSplashDone(true)} />;
  }

  return (
    <ThemeProvider>
      <AppNavigator />
    </ThemeProvider>
  );
}
