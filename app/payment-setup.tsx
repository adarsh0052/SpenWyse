import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { COLORS } from '../constants/colors';
import {
  hasPaymentNotificationAccess,
  hasSmsCapturePermission,
  openNotificationAccessSettings,
} from '../services/nativeFeatures';
import { PAYMENT_SETUP_SKIPPED_KEY } from '../services/paymentCapture';

export default function PaymentSetupScreen() {
  const [checking, setChecking] = useState(false);
  const [notificationEnabled, setNotificationEnabled] = useState(false);
  const [smsEnabled, setSmsEnabled] = useState(false);

  const refreshPermissions = useCallback(async () => {
    const hasNotifications = await hasPaymentNotificationAccess().catch(() => false);
    const hasSms = await hasSmsCapturePermission().catch(() => false);
    setNotificationEnabled(hasNotifications);
    setSmsEnabled(hasSms);
    if (hasNotifications && hasSms) {
      setChecking(true);
      await AsyncStorage.removeItem(PAYMENT_SETUP_SKIPPED_KEY);
      router.replace('/');
    }
  }, []);

  useEffect(() => {
    void refreshPermissions();
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      void refreshPermissions();
    });
    return () => subscription.remove();
  }, [refreshPermissions]);

  const continueWithout = async () => {
    await AsyncStorage.setItem(PAYMENT_SETUP_SKIPPED_KEY, 'true');
    router.replace('/');
  };

  const requestSmsPermission = async () => {
    if (Platform.OS !== 'android') return;
    try {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS, {
        title: 'Allow bank SMS capture',
        message: 'SpenWyse reads new incoming SMS on this device to detect bank transactions. It parses messages on-device and sends only parsed transaction details for your review.',
        buttonPositive: 'Allow',
        buttonNegative: 'Not now',
      });
      const granted = result === PermissionsAndroid.RESULTS.GRANTED;
      setSmsEnabled(granted);
      if (granted && notificationEnabled) {
        await AsyncStorage.removeItem(PAYMENT_SETUP_SKIPPED_KEY);
        router.replace('/');
      } else if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
        Alert.alert('SMS permission is off', 'Enable SMS permission for SpenWyse in Android app settings to capture incoming bank messages.');
      }
    } catch {
      Alert.alert('Permission unavailable', 'Android could not grant SMS capture permission. Check SpenWyse app permissions in Settings.');
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <View style={styles.iconWrap}>
          <Ionicons name="notifications-outline" size={34} color={COLORS.primary} />
        </View>
        <Text style={styles.title}>Bring payment alerts into SpenWyse</Text>
        <Text style={styles.copy}>
          Connect payment notifications and allow incoming SMS capture. SpenWyse parses alerts on this phone and adds detected transactions to review; nothing affects your budget until you confirm it.
        </Text>
        <View style={styles.permissionCard}>
          <View style={styles.permissionRow}>
            <View style={styles.permissionCopy}>
              <Text style={styles.permissionTitle}>Payment app alerts</Text>
              <Text style={styles.permissionHint}>{notificationEnabled ? 'Connected' : 'Google Pay and other supported UPI apps'}</Text>
            </View>
            {notificationEnabled ? <Ionicons name="checkmark-circle" size={22} color={COLORS.positive} /> : (
              <Pressable accessibilityRole="button" onPress={openNotificationAccessSettings} style={styles.permissionButton}>
                <Text style={styles.permissionButtonText}>Connect</Text>
              </Pressable>
            )}
          </View>
          <View style={styles.permissionDivider} />
          <View style={styles.permissionRow}>
            <View style={styles.permissionCopy}>
              <Text style={styles.permissionTitle}>Original bank SMS</Text>
              <Text style={styles.permissionHint}>{smsEnabled ? 'New SMS messages can be parsed on this device' : 'Needed when a messaging app hides the SMS body in its notification'}</Text>
            </View>
            {smsEnabled ? <Ionicons name="checkmark-circle" size={22} color={COLORS.positive} /> : (
              <Pressable accessibilityRole="button" onPress={() => void requestSmsPermission()} style={styles.permissionButton}>
                <Text style={styles.permissionButtonText}>Allow</Text>
              </Pressable>
            )}
          </View>
        </View>
        <View style={styles.privacyNote}>
          <Ionicons name="shield-checkmark-outline" size={19} color={COLORS.primary} />
          <Text style={styles.privacyText}>Only new incoming SMS messages are checked. SpenWyse parses them on this phone; it does not scan your SMS history or upload the full message.</Text>
        </View>
        {notificationEnabled && smsEnabled ? null : <Text style={styles.gpayNote}>You can continue without either permission, but automatic capture will be limited to the sources you enable.</Text>}
        <Pressable accessibilityRole="button" style={styles.secondaryButton} onPress={() => void continueWithout()}>
          <Text style={styles.secondaryText}>Continue with current settings</Text>
        </Pressable>
        {checking ? <ActivityIndicator color={COLORS.primary} style={{ marginTop: 8 }} /> : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', backgroundColor: COLORS.background, padding: 24 },
  content: { width: '100%', maxWidth: 440, alignSelf: 'center' },
  iconWrap: { width: 68, height: 68, borderRadius: 22, backgroundColor: '#E7F0EB', alignItems: 'center', justifyContent: 'center', marginBottom: 24 },
  title: { color: COLORS.text, fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5 },
  copy: { color: COLORS.muted, fontSize: 15, lineHeight: 23, marginTop: 12 },
  permissionCard: { marginTop: 22, paddingHorizontal: 15, borderRadius: 18, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  permissionRow: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 12 },
  permissionCopy: { flex: 1 },
  permissionTitle: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  permissionHint: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginTop: 3 },
  permissionButton: { minWidth: 70, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#E7F0EB', paddingHorizontal: 12 },
  permissionButtonText: { color: COLORS.primary, fontSize: 13, fontWeight: '700' },
  permissionDivider: { height: 1, backgroundColor: COLORS.border },
  privacyNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 14, borderRadius: 16, backgroundColor: '#E7F0EB', marginTop: 22 },
  privacyText: { flex: 1, color: COLORS.text, fontSize: 13, lineHeight: 19 },
  gpayNote: { color: COLORS.muted, fontSize: 12, lineHeight: 18, marginTop: 12 },
  secondaryButton: { minHeight: 48, marginTop: 8, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: COLORS.muted, fontSize: 14, fontWeight: '600' },
});
