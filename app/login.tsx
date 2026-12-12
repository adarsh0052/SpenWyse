import { COLORS } from '../constants/colors';
import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  Pressable,
  Platform,
  StatusBar,
  Alert
} from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { signInWithGoogle } from '../services/auth';
import { supabase } from '../services/supabase';
import { ensureProfileExists } from '../services/auth';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handlePasswordRecovery = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError('Enter your account email first, then choose Recover Password.');
      return;
    }
    setError(null);
    const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: Platform.OS === 'web' ? window.location.origin : 'spenwyse://reset-password',
    });
    if (recoveryError) setError(recoveryError.message);
    else Alert.alert('Check your email', `We sent a password reset link to ${normalizedEmail}.`);
  };

  const handleLogin = async () => {
    try {
      setError(null);
      if (!email || !password) {
        setError("Please fill in all fields to continue");
        return;
      }
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setError(error.message);
        return;
      }
      await ensureProfileExists();
      router.replace('/');
    } catch (err: any) {
      setError(err.message);
    }
  };


  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.primary} />
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerInner}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle}>Access Account</Text>
          <View style={styles.headerSide} />
        </View>
      </View>

      {error && (
        <View style={styles.errorContainer}>
          <Ionicons name="alert-circle" size={20} color="#C94F4F" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity onPress={() => setError(null)}>
            <Ionicons name="close-circle" size={20} color="#F6F5F0" />
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.introSection}>
          <Text style={styles.heading}>Welcome Back</Text>
          <Text style={styles.subHeading}>Sign in to resume your optimized spending journey.</Text>
        </View>

        <View style={styles.formSection}>
          <Text style={styles.label}>EMAIL ADDRESS</Text>
          <TextInput
            style={styles.input}
            placeholder="name@example.com"
            placeholderTextColor="#6C7975"
            keyboardType="email-address"
            autoCapitalize="none"
            value={email}
            onChangeText={setEmail}
          />

          <Text style={styles.label}>PASSWORD</Text>
          <View style={styles.passwordWrapper}>
            <TextInput
              style={styles.passwordInput}
              placeholder="••••••••"
              placeholderTextColor="#6C7975"
              secureTextEntry={!showPassword}
              value={password}
              onChangeText={setPassword}
            />
            <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeIcon}>
              <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={22} color="#6C7975" />
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            onPress={handlePasswordRecovery}
            style={styles.forgotPassword}
          >
            <Text style={styles.forgotPasswordText}>Recover Password?</Text>
          </TouchableOpacity>

          <Pressable
            style={({ pressed }) => [
              styles.loginButton,
              pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] }
            ]}
            onPress={handleLogin}
          >
            <Text style={styles.loginText}>Sign In</Text>
            <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
          </Pressable>
          <View style={styles.dividerContainer}>
            <View style={styles.line} />
            <Text style={styles.orText}>OR LOGIN WITH</Text>
            <View style={styles.line} />
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.googleButton,
              pressed && { backgroundColor: '#F6F5F0', transform: [{ scale: 0.98 }] }
            ]}
            onPress={async () => { const result = await signInWithGoogle(); if (result.error) setError(result.error); }}
          >
            <View style={styles.googleContent}>
              <Image
                source={require('../assets/images/google.png')}
                style={styles.googleIcon}
              />
              <Text style={styles.googleButtonText}>Continue with Google</Text>
            </View>
          </Pressable>
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>New to SpenWyse? </Text>
          <TouchableOpacity onPress={() => router.push("/auth")}>
            <Text style={styles.signUpLink}>Create Account</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFFFFF" },

  header: {
    backgroundColor: COLORS.primary,
    paddingBottom: 20,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20
  },
  headerSide: {
    width: 44,
    alignItems: 'flex-start'
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF'
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center'
  },

  scrollContent: {
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 40
  },

  introSection: { marginBottom: 36 },
  heading: {
    color: "#202C2A",
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -1
  },
  subHeading: {
    color: "#6C7975",
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 24,
    marginTop: 8
  },

  formSection: { marginBottom: 20 },
  label: {
    color: "#6C7975",
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginBottom: 10,
    marginLeft: 4
  },
  input: {
    backgroundColor: "#F6F5F0",
    borderWidth: 1,
    borderColor: "#E2E7E3",
    borderRadius: 20,
    padding: 20,
    color: "#202C2A",
    fontSize: 16,
    fontWeight: '500',
    marginBottom: 24,
  },
  passwordWrapper: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F6F5F0",
    borderWidth: 1,
    borderColor: "#E2E7E3",
    borderRadius: 20,
    marginBottom: 16,
  },
  passwordInput: {
    flex: 1,
    padding: 20,
    color: "#202C2A",
    fontSize: 16,
    fontWeight: '500',
  },
  eyeIcon: { paddingHorizontal: 18 },

  forgotPassword: {
    alignItems: 'flex-end',
    marginBottom: 36,
    marginRight: 4
  },
  forgotPasswordText: {
    color: COLORS.primary,
    fontSize: 14,
    fontWeight: '700',
  },

  loginButton: {
    backgroundColor: COLORS.primary,
    paddingVertical: 20,
    borderRadius: 20,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    elevation: 4,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
  },
  loginText: { color: "#FFFFFF", fontWeight: '700', fontSize: 17 },

  dividerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 36
  },
  line: { flex: 1, height: 1, backgroundColor: "#E2E7E3" },
  orText: {
    color: "#6C7975",
    fontSize: 12,
    fontWeight: '700',
    marginHorizontal: 16,
    letterSpacing: 1
  },

  googleButton: {
    backgroundColor: "#FFFFFF",
    paddingVertical: 18,
    paddingHorizontal: 20,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#E2E7E3",
    elevation: 2,
    shadowColor: '#6C7975',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  googleContent: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  googleIcon: { width: 24, height: 24, marginRight: 12, resizeMode: "contain" },
  googleButtonText: {
    color: "#202C2A",
    fontWeight: '700',
    fontSize: 16
  },

  footer: { flexDirection: "row", justifyContent: "center", marginTop: 24 },
  footerText: { color: "#6C7975", fontSize: 15, fontWeight: '500' },
  signUpLink: {
    color: COLORS.primary,
    fontWeight: '700',
    fontSize: 15
  },

  errorContainer: {
    marginHorizontal: 24,
    marginTop: 16,
    backgroundColor: "#F6F5F0",
    padding: 16,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: "#F6F5F0",
  },
  errorText: {
    color: "#C94F4F",
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    marginLeft: 12,
  },
});
