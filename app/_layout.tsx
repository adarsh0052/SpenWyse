import { Stack, router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { OnboardingProvider } from '../context/OnboardingContext';
import { AuthProvider } from '../context/AuthContext';
import { getLastNotificationData, subscribeToNotificationResponses } from '../services/notifications';
import { subscribeToPaymentCapture } from '../services/paymentCapture';


export default function RootLayout() {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  useEffect(() => { pathnameRef.current = pathname; }, [pathname]);

  useEffect(() => {
    void getLastNotificationData().then((data) => {
      if (data?.kind === 'daily-checkin') router.push('/checkin' as any);
      if (data?.kind === 'shared-goal-contribution') router.push('/shared-goals' as any);
    });
    const listener = subscribeToNotificationResponses((data) => {
      if (data.kind === 'daily-checkin') router.push('/checkin' as any);
      if (data.kind === 'shared-goal-contribution') router.push('/shared-goals' as any);
    });
    const paymentListener = subscribeToPaymentCapture(() => {
      if (!['/', '/payment-setup', '/payment-review'].includes(pathnameRef.current)) {
        router.push('/payment-review' as any);
      }
    });
    return () => { listener.remove(); paymentListener.remove(); };
  }, []);

  return (
    <AuthProvider>
      <OnboardingProvider>
        <View style={{ flex: 1, backgroundColor: '#F6F5F0' }}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: '#F6F5F0' },
              animation: 'slide_from_right',
              fullScreenGestureEnabled: true,
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="onboarding" />
            <Stack.Screen name="auth" />
            <Stack.Screen name="login" />
            <Stack.Screen name="reset-password" />
            <Stack.Screen name="user-type" />
            <Stack.Screen name="income" />
            <Stack.Screen name="currmonthspent" />
            <Stack.Screen name="transition" />
            <Stack.Screen name="reward" />
            <Stack.Screen name="payment-setup" />
            <Stack.Screen name="payment-capture-debug" />
            <Stack.Screen name="payment-review" options={{ animation: 'slide_from_bottom' }} />
            <Stack.Screen
              name="checkin"
              options={{
                presentation: 'formSheet',
                animation: 'slide_from_bottom',
                sheetAllowedDetents: [0.9, 1],
                sheetInitialDetentIndex: 0,
                sheetLargestUndimmedDetentIndex: 'none',
                sheetCornerRadius: 28,
                sheetElevation: 12,
                sheetGrabberVisible: true,
              }}
            />
            <Stack.Screen name="simulator" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          </Stack>
        </View>
      </OnboardingProvider>
    </AuthProvider>
  );
}
