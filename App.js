import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as SplashScreenExpo from "expo-splash-screen";
import { useEffect, useState } from "react";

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

  useEffect(() => {
    prepareApp();
  }, []);

  const prepareApp = async () => {
    try {
      await new Promise(resolve => setTimeout(resolve, 100));
    } catch (e) {
      console.warn("App prepare error:", e);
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