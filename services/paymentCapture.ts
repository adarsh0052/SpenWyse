import { AppState, Platform } from 'react-native';
import { supabase } from './supabase';
import { clearPaymentNotification, getPaymentNotifications, reportPaymentNotificationUpload } from './nativeFeatures';
import { classifyTransaction, dateKey } from './productEngine';

export const PAYMENT_SETUP_SKIPPED_KEY = 'payment_capture_setup_skipped_v3';

let staging: Promise<number> | null = null;

export async function stageCapturedPaymentNotifications() {
  if (Platform.OS !== 'android') return 0;
  if (staging) return staging;
  staging = (async () => {
    let notices: Awaited<ReturnType<typeof getPaymentNotifications>> = [];
    try { notices = await getPaymentNotifications(); }
    catch (error) {
      console.warn('Could not read payment app notifications:', error);
      const message = error instanceof Error ? error.message : 'Could not read local payment alerts';
      reportPaymentNotificationUpload('', '', 'Upload failed', message);
    }
    if (notices.length === 0) return 0;
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError) {
      const last = notices[notices.length - 1];
      reportPaymentNotificationUpload(last?.key ?? '', last?.packageName ?? '', 'Upload failed', authError.message);
      return 0;
    }
    if (!user) {
      const last = notices[notices.length - 1];
      if (last) reportPaymentNotificationUpload(last.key, last.packageName, 'Waiting for sign-in');
      return 0;
    }
    let staged = 0;
    for (const notice of notices) {
      const content = `${notice.title} ${notice.text}`;
      const match = content.match(/(?:₹\s*|rs\.?\s*|inr\s*)([\d,]+(?:\.\d{1,2})?)/i);
      const amount = Number(notice.amount) || (match ? Number(match[1].replace(/,/g, '')) : 0);
      if (!amount || !Number.isFinite(amount)) {
        reportPaymentNotificationUpload(notice.key, notice.packageName, 'Upload failed', 'Parsed amount is missing or invalid');
        continue;
      }
      const received = new Date(notice.receivedAt);
      const merchant = (notice.merchant || content.match(/(?:to|at|from)\s+([^₹\n,]+)/i)?.[1] || notice.title || 'UPI payment').trim();
      const direction = notice.direction || (/received|credited/i.test(content) ? 'income' : 'expense');
      const isSms = notice.source === 'sms';
      try {
        const { error } = isSms
          ? await supabase.rpc('stage_sms_transaction', {
            p_key: notice.key,
            p_merchant: merchant,
            p_amount: amount,
            p_direction: direction,
            p_occurred_on: dateKey(received),
            p_category: classifyTransaction(merchant),
          })
          : await supabase.rpc('stage_payment_notification', {
            p_key: notice.key,
            p_title: 'Payment app transaction',
            p_description: 'Parsed on device from a payment app notification',
            p_merchant: merchant,
            p_amount: amount,
            p_direction: direction,
            p_occurred_on: dateKey(received),
            p_category: classifyTransaction(merchant),
          });
        if (error) {
          reportPaymentNotificationUpload(notice.key, notice.packageName, 'Upload failed', error.message);
          continue;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Network or upload error';
        reportPaymentNotificationUpload(notice.key, notice.packageName, 'Upload failed', message);
        continue;
      }
      reportPaymentNotificationUpload(notice.key, notice.packageName, 'Uploaded for review');
      clearPaymentNotification(notice.key);
      staged++;
    }
    return staged;
  })().finally(() => { staging = null; });
  return staging;
}

export async function hasPendingPaymentReviews() {
  if (Platform.OS !== 'android') return false;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data, error } = await supabase
    .from('transaction_candidates')
    .select('id')
    .eq('user_id', user.id)
    .in('source', ['notification', 'sms'])
    .eq('status', 'pending')
    .limit(1);
  return !error && Boolean(data?.length);
}

export function subscribeToPaymentCapture(onPendingReview: () => void) {
  if (Platform.OS !== 'android') return { remove() {} };
  const syncCapturedPayments = async () => {
    if (AppState.currentState !== 'active') return;
    try {
      const staged = await stageCapturedPaymentNotifications();
      if (staged > 0 && await hasPendingPaymentReviews()) onPendingReview();
    } catch (error) {
      console.warn('Could not stage payment notifications:', error);
    }
  };
  const interval = setInterval(() => { void syncCapturedPayments(); }, 5000);
  const subscription = AppState.addEventListener('change', state => {
    if (state === 'active') void syncCapturedPayments();
  });
  if (AppState.currentState === 'active') void syncCapturedPayments();
  return {
    remove() {
      clearInterval(interval);
      subscription.remove();
    },
  };
}
