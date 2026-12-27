import { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { COLORS } from '../constants/colors';
import { paymentCaptureDebugEnabled } from '../services/buildFeatures';
import {
  clearPaymentCaptureDebugText,
  getPaymentCaptureDiagnostics,
  hasNativePaymentCaptureModule,
  type PaymentCaptureDiagnostics,
} from '../services/nativeFeatures';

const formatTime = (value: number) => value > 0
  ? new Date(value).toLocaleString()
  : 'None yet';

export default function PaymentCaptureDebugScreen() {
  const [diagnostics, setDiagnostics] = useState<PaymentCaptureDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const nativeAvailable = hasNativePaymentCaptureModule();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setDiagnostics(await getPaymentCaptureDiagnostics());
    } catch {
      setDiagnostics(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    if (!paymentCaptureDebugEnabled) {
      router.replace('/');
      return;
    }
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2500);
    return () => clearInterval(timer);
  }, [refresh]));

  const status = (label: string, value: string, detail?: string, good?: boolean) => (
    <View style={styles.row} key={label}>
      <View style={styles.rowCopy}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value}>{value}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      {good === undefined ? null : (
        <Ionicons
          name={good ? 'checkmark-circle' : 'alert-circle'}
          size={21}
          color={good ? COLORS.primary : '#B7473E'}
        />
      )}
    </View>
  );

  if (!paymentCaptureDebugEnabled) return null;

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={21} color={COLORS.text} />
        </Pressable>
        <View style={styles.titleWrap}>
          <Text style={styles.title}>Payment capture debug</Text>
          <Text style={styles.subtitle}>Preview diagnostics · captured text stays on this device</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => void refresh()} style={styles.refreshButton}>
          {loading ? <ActivityIndicator size="small" color={COLORS.primary} /> : <Ionicons name="refresh" size={20} color={COLORS.primary} />}
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {Platform.OS !== 'android' ? (
          <View style={styles.notice}><Text style={styles.noticeText}>Notification capture diagnostics are available on Android only.</Text></View>
        ) : null}
        <View style={styles.card}>
          {status('Native module', nativeAvailable ? 'Available' : 'Not available', nativeAvailable ? 'This build includes the SpenWyse Android module.' : 'Install a native Android development build; Expo Go does not include it.', nativeAvailable)}
          {status('Notification access', diagnostics?.notificationAccessEnabled ? 'Enabled' : 'Disabled', undefined, diagnostics?.notificationAccessEnabled ?? false)}
          {status('Listener connection', diagnostics?.listenerConnected ? 'Connected' : 'Not connected', 'Connection state reported by Android’s listener service.', diagnostics?.listenerConnected ?? false)}
        </View>

        <Text style={styles.sectionTitle}>Most recent notification</Text>
        <View style={styles.card}>
          {status('Package', diagnostics?.lastReceivedPackage || 'None received')}
          {status('Received at', formatTime(diagnostics?.lastReceivedAt ?? 0))}
          {status('Package allowed', diagnostics?.lastReceivedPackage ? (diagnostics.lastPackageAllowed ? 'Yes' : 'No') : 'Not checked', undefined, diagnostics?.lastReceivedPackage ? diagnostics.lastPackageAllowed : undefined)}
          {status('Parse result', diagnostics?.lastParseResult || 'No notification received')}
        </View>

        <View style={styles.capturedHeader}>
          <Text style={styles.sectionTitle}>Captured notification text</Text>
          <Pressable
            accessibilityRole="button"
            disabled={!diagnostics?.lastCapturedText}
            onPress={() => {
              clearPaymentCaptureDebugText();
              setDiagnostics(current => current ? { ...current, lastCapturedText: '' } : current);
            }}
          >
            <Text style={[styles.clearTextButton, !diagnostics?.lastCapturedText && styles.clearTextDisabled]}>Clear</Text>
          </Pressable>
        </View>
        <View style={styles.capturedTextCard}>
          <Text selectable style={styles.capturedText}>
            {diagnostics?.lastCapturedText || 'No text captured from the latest supported payment or SMS notification.'}
          </Text>
        </View>

        <Text style={styles.sectionTitle}>Last upload attempt</Text>
        <View style={styles.card}>
          {status('Status', diagnostics?.lastUploadStatus || 'No upload attempted')}
          {status('Package', diagnostics?.lastUploadPackage || 'None')}
          {status('Attempted at', formatTime(diagnostics?.lastUploadAt ?? 0))}
          {diagnostics?.lastUploadError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorLabel}>Error</Text>
              <Text style={styles.errorText}>{diagnostics.lastUploadError}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.footer}>Captured text is kept only in this app’s local Android storage for preview debugging. It is not sent to Supabase. Clear it here when you are done.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: COLORS.surface, borderBottomWidth: 1, borderBottomColor: COLORS.border, gap: 12 },
  backButton: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.background },
  titleWrap: { flex: 1 },
  title: { color: COLORS.text, fontSize: 18, fontWeight: '800' },
  subtitle: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  refreshButton: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E7F0EB' },
  content: { padding: 18, paddingBottom: 36 },
  sectionTitle: { color: COLORS.text, fontSize: 14, fontWeight: '800', marginTop: 21, marginBottom: 9 },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, paddingHorizontal: 15 },
  row: { minHeight: 66, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: COLORS.background },
  rowCopy: { flex: 1 },
  label: { color: COLORS.muted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  value: { color: COLORS.text, fontSize: 14, fontWeight: '700', marginTop: 3 },
  detail: { color: COLORS.muted, fontSize: 11, lineHeight: 16, marginTop: 3 },
  errorBox: { paddingVertical: 13 },
  errorLabel: { color: '#B7473E', fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  errorText: { color: '#8D3933', fontSize: 13, lineHeight: 18, marginTop: 4 },
  notice: { padding: 14, borderRadius: 14, backgroundColor: '#FFF0ED', marginBottom: 12 },
  noticeText: { color: '#8D3933', fontSize: 13, lineHeight: 18 },
  footer: { color: COLORS.muted, fontSize: 11, lineHeight: 16, marginTop: 14, paddingHorizontal: 3 },
  capturedHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 21, marginBottom: 9 },
  clearTextButton: { color: COLORS.primary, fontSize: 13, fontWeight: '700', padding: 7 },
  clearTextDisabled: { color: COLORS.muted, opacity: 0.5 },
  capturedTextCard: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, padding: 15 },
  capturedText: { color: COLORS.text, fontSize: 13, lineHeight: 19 },
});
