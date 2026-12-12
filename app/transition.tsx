import { COLORS } from '../constants/colors';
import React, { useEffect, useRef } from "react";
import { View, Text, StyleSheet, Animated, ActivityIndicator } from "react-native";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

export default function TransitionScreen() {
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 1000,
      useNativeDriver: true,
    }).start();

    const timer = setTimeout(() => {
      router.replace("/(tabs)");
    }, 5500);

    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.content}>
        <Animated.View style={[styles.inner, { opacity: fadeAnim }]}>

          <Text style={styles.label}>ANALYSING FLOW</Text>
          <Text style={styles.heading}>Structuring your{'\n'}financial blueprint...</Text>

          <View style={styles.loader}><ActivityIndicator size="large" color={COLORS.primary}/><Text style={styles.loaderText}>Preparing your secure money plan</Text></View>

          <Text style={styles.subtext}>
            Syncing data for your dashboard...
          </Text>
        </Animated.View>
      </SafeAreaView>
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFFFFF" },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  inner: { alignItems: 'center', width: '100%' },
  label: {
    color: COLORS.primary,
    fontSize: 12,
    fontFamily: 'Jakarta-Bold',
    letterSpacing: 2,
    marginBottom: 12
  },
  heading: {
    color: "#202C2A",
    fontSize: 24,
    fontFamily: 'Jakarta-ExtraBold',
    textAlign: 'center',
    lineHeight: 32
  },
  loader: { width: 280, height: 180, marginVertical: 20, justifyContent:'center', alignItems:'center', gap:18 },
  loaderText: { color:'#6C7975', fontSize:13, fontFamily:'Inter-Medium', textAlign:'center' },
  subtext: {
    color: "#6C7975",
    fontSize: 15,
    fontFamily: 'Inter-Medium',
    textAlign: 'center',
    marginTop: 10
  }
});
