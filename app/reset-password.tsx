import { COLORS } from '../constants/colors';
import React, { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { supabase } from '../services/supabase';

function readSessionTokens(url: string) {
  const fragment = url.includes('#') ? url.split('#')[1] : url.split('?')[1] || '';
  const params = new URLSearchParams(fragment);
  return {
    accessToken: params.get('access_token'),
    refreshToken: params.get('refresh_token'),
  };
}

export default function ResetPasswordScreen() {
  const [sessionReady, setSessionReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    const consumeLink = async (url: string | null) => {
      if (!url) return;
      const { accessToken, refreshToken } = readSessionTokens(url);
      if (!accessToken || !refreshToken) {
        if (mounted) setError('This reset link is incomplete or expired. Request a new one from the sign-in screen.');
        return;
      }
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (!mounted) return;
      if (sessionError) setError('This reset link has expired. Request a new one from the sign-in screen.');
      else setSessionReady(true);
    };

    Linking.getInitialURL().then(consumeLink);
    const subscription = Linking.addEventListener('url', ({ url }) => { void consumeLink(url); });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const savePassword = async () => {
    setError('');
    if (password.length < 8) {
      setError('Use a password with at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    Alert.alert('Password updated', 'Your password has been changed.', [
      { text: 'Continue', onPress: () => router.replace('/(tabs)') },
    ]);
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.primary} />
      <View style={styles.topBand} />
      <SafeAreaView style={styles.safe}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>ACCOUNT SECURITY</Text>
          <Text style={styles.title}>Choose a new password</Text>
          <Text style={styles.subtitle}>
            {sessionReady ? 'Use at least 8 characters and keep it unique to your account.' : 'Open this screen from the password reset link sent to your email.'}
          </Text>
          {sessionReady ? (
            <>
              <TextInput style={styles.input} placeholder="New password" placeholderTextColor="#6C7975" secureTextEntry value={password} onChangeText={setPassword} autoCapitalize="none" />
              <TextInput style={styles.input} placeholder="Confirm new password" placeholderTextColor="#6C7975" secureTextEntry value={confirmPassword} onChangeText={setConfirmPassword} autoCapitalize="none" />
              <Pressable accessibilityRole="button" disabled={saving} onPress={savePassword} style={[styles.button, saving && styles.disabled]}>
                <Text style={styles.buttonText}>{saving ? 'Updating…' : 'Update password'}</Text>
              </Pressable>
            </>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => router.replace('/login')} style={styles.button}>
              <Text style={styles.buttonText}>Back to sign in</Text>
            </Pressable>
          )}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F5F0' },
  topBand: { position: 'absolute', top: 0, left: 0, right: 0, height: '35%', backgroundColor: COLORS.primary },
  safe: { flex: 1, justifyContent: 'center', padding: 22 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 24, padding: 24, borderWidth: 1, borderColor: '#E2E7E3', shadowColor: '#202C2A', shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 5 },
  eyebrow: { color: COLORS.primary, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: '#202C2A', fontSize: 26, fontWeight: '800', marginTop: 10 },
  subtitle: { color: '#6C7975', fontSize: 14, lineHeight: 21, marginTop: 8, marginBottom: 22 },
  input: { borderWidth: 1, borderColor: '#E2E7E3', backgroundColor: '#F6F5F0', borderRadius: 14, paddingHorizontal: 15, paddingVertical: 14, color: '#202C2A', fontSize: 15, marginBottom: 12 },
  button: { backgroundColor: COLORS.primary, paddingVertical: 16, borderRadius: 14, alignItems: 'center', marginTop: 8 },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  disabled: { opacity: 0.6 },
  error: { color: '#C94F4F', fontSize: 13, lineHeight: 19, marginTop: 14 },
});

