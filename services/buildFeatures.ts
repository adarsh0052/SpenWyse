// Preview builds expose temporary diagnostics for on-device payment capture troubleshooting.
export const paymentCaptureDebugEnabled = process.env.EXPO_PUBLIC_PAYMENT_CAPTURE_DEBUG === 'true';
