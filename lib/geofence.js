import * as Location from "expo-location";
import { Platform } from "react-native";

/**
 * Calculate distance between two GPS coordinates using the Haversine formula.
 * Returns distance in meters.
 */
export function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Check if a position is within the geofence radius.
 */
export function isWithinGeofence(studentLat, studentLon, sessionLat, sessionLon, radiusMeters = 200) {
  const distance = haversineDistance(studentLat, studentLon, sessionLat, sessionLon);
  return {
    withinFence: distance <= radiusMeters,
    distance: Math.round(distance),
    radiusMeters,
  };
}

/**
 * Get current GPS location with mock detection.
 */
export async function getLocationWithMockCheck() {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== "granted") {
    return { success: false, msg: "Location permission denied" };
  }

  const location = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
  });

  // Mock location detection
  let isMocked = false;
  if (Platform.OS === "android") {
    isMocked = location.mocked === true;
  }

  return {
    success: true,
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy: location.coords.accuracy,
    isMocked,
    timestamp: location.timestamp,
  };
}
