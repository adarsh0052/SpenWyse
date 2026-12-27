import { useEffect } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, Platform, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../services/supabase';
import { ensureProfileExists } from '../services/auth';
import { hasPaymentNotificationAccess, hasSmsCapturePermission } from '../services/nativeFeatures';
import { hasPendingPaymentReviews, PAYMENT_SETUP_SKIPPED_KEY, stageCapturedPaymentNotifications } from '../services/paymentCapture';
import { requestNotificationPermissions } from '../services/notifications';

const APP_NOTIFICATION_PROMPTED_KEY = 'spenwyse_app_notification_prompted_v1';

export default function Index() {
  const { session, loading } = useAuth();
  useEffect(() => {
    const checkUser = async () => {
      if (loading) return;
      if (!session) {
        router.replace('/onboarding');
        return;
      }

      await ensureProfileExists();
      const { data: profile } = await supabase
        .from('profiles')
        .select('onboarding_completed,reward_pending')
        .eq('id', session.user.id)
        .single();
      if (!profile?.onboarding_completed) {
        router.replace('/user-type');
        return;
      }
      if (profile.reward_pending) {
        router.replace('/reward');
        return;
      }

      if (Platform.OS === 'android') {
        try {
          await stageCapturedPaymentNotifications();
          if (await hasPendingPaymentReviews()) {
            router.replace('/payment-review' as any);
            return;
          }
        } catch (error) {
          console.warn('Payment notices could not be checked at launch:', error);
        }

        const hasAccess = await hasPaymentNotificationAccess().catch(() => false);
        const hasSmsPermission = await hasSmsCapturePermission().catch(() => false);
        const skippedSetup = await AsyncStorage.getItem(PAYMENT_SETUP_SKIPPED_KEY);
        if ((!hasAccess || !hasSmsPermission) && skippedSetup !== 'true') {
          router.replace('/payment-setup' as any);
          return;
        }

        const alreadyPrompted = await AsyncStorage.getItem(APP_NOTIFICATION_PROMPTED_KEY);
        if (alreadyPrompted !== 'true') {
          await requestNotificationPermissions();
          await AsyncStorage.setItem(APP_NOTIFICATION_PROMPTED_KEY, 'true');
        }
      }
      router.replace('/(tabs)');
    };

    checkUser();
  }, [session, loading]);

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#F6F5F0',
      }}
    >
      <ActivityIndicator size="large" color="#256D64" />
    </View>
  );
}
