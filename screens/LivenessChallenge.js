// Liveness challenge screen — captures a 3-second selfie video while the user
// performs a random instruction (blink / turn / smile). Server runs face match
// against the enrollment photo + verifies the challenge action was performed.
//
// Off by default. Enable via EXPO_PUBLIC_REQUIRE_LIVENESS=true and gate the
// punch flow on `LIVENESS_REQUIRED` from lib/liveness.js.
//
// Usage:
//   navigation.navigate('LivenessChallenge', {
//     onComplete: ({ video_uri, challenge_id }) => { ... },
//     onCancel: () => { ... },
//   });

import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    Pressable,
    StyleSheet,
    Text,
    View,
} from "react-native";

import { packageVideoForUpload, pickChallenge } from "../lib/liveness";

const RECORD_SECONDS = 3;

export default function LivenessChallenge({ route, navigation }) {
    const { onComplete, onCancel } = route.params || {};
    const cameraRef = useRef(null);
    const [permission, requestPermission] = useCameraPermissions();
    const [challenge] = useState(() => pickChallenge());
    const [recording, setRecording] = useState(false);
    const [countdown, setCountdown] = useState(RECORD_SECONDS);

    useEffect(() => {
        if (!permission) return;
        if (!permission.granted) requestPermission();
    }, [permission]);

    const startCapture = async () => {
        if (!cameraRef.current || recording) return;
        setRecording(true);
        setCountdown(RECORD_SECONDS);

        const tickInterval = setInterval(() => {
            setCountdown((c) => Math.max(0, c - 1));
        }, 1000);

        try {
            const recordPromise = cameraRef.current.recordAsync({
                maxDuration: RECORD_SECONDS,
                quality: "480p",
                mute: true,
            });

            const result = await recordPromise;
            clearInterval(tickInterval);
            setRecording(false);

            const packaged = await packageVideoForUpload(result.uri, challenge.id);
            if (!packaged.ok) {
                Alert.alert("Capture Failed", packaged.message);
                return;
            }

            onComplete?.(packaged);
            navigation.goBack();
        } catch (err) {
            clearInterval(tickInterval);
            setRecording(false);
            Alert.alert("Recording Error", err.message);
        }
    };

    const handleCancel = () => {
        onCancel?.();
        navigation.goBack();
    };

    if (!permission) {
        return (
            <View style={styles.center}>
                <ActivityIndicator color="#fff" />
            </View>
        );
    }
    if (!permission.granted) {
        return (
            <View style={styles.center}>
                <Text style={styles.title}>Camera Permission Required</Text>
                <Text style={styles.body}>Liveness check needs the front camera.</Text>
                <Pressable style={styles.btn} onPress={requestPermission}>
                    <Text style={styles.btnText}>Grant Permission</Text>
                </Pressable>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <CameraView
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing="front"
                mode="video"
            />
            <View style={styles.overlay}>
                <Text style={styles.instruction}>{challenge.instruction}</Text>
                {recording ? (
                    <Text style={styles.countdown}>{countdown}</Text>
                ) : (
                    <Pressable style={styles.btn} onPress={startCapture}>
                        <Text style={styles.btnText}>Start ({RECORD_SECONDS}s)</Text>
                    </Pressable>
                )}
                <Pressable style={styles.cancel} onPress={handleCancel}>
                    <Text style={styles.cancelText}>Cancel</Text>
                </Pressable>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: "#000" },
    center: {
        flex: 1, backgroundColor: "#0b0f1a",
        justifyContent: "center", alignItems: "center", padding: 24,
    },
    overlay: {
        position: "absolute", left: 0, right: 0, bottom: 0,
        padding: 24, alignItems: "center",
        backgroundColor: "rgba(0,0,0,0.55)",
    },
    title: { color: "#f87171", fontSize: 20, fontWeight: "700", marginBottom: 12 },
    instruction: {
        color: "#fff", fontSize: 22, fontWeight: "700",
        textAlign: "center", marginBottom: 16,
    },
    body: { color: "#cbd5e1", textAlign: "center", marginBottom: 16 },
    countdown: { color: "#fbbf24", fontSize: 48, fontWeight: "800", marginBottom: 12 },
    btn: {
        backgroundColor: "#16a34a", paddingHorizontal: 28, paddingVertical: 14,
        borderRadius: 12, marginTop: 8,
    },
    btnText: { color: "#fff", fontWeight: "700", fontSize: 16 },
    cancel: { marginTop: 16, padding: 8 },
    cancelText: { color: "#94a3b8", fontSize: 14 },
});
