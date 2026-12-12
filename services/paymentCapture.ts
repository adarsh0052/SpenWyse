import { AppState, Platform } from 'react-native';
import { supabase } from './supabase';
import { clearPaymentNotification, getPaymentNotifications } from './nativeFeatures';
import { classifyTransaction, dateKey } from './productEngine';

export const PAYMENT_SETUP_SKIPPED_KEY = 'payment_capture_setup_skipped_v2';

let staging: Promise<number> | null = null;

export async function stageCapturedPaymentNotifications() {
  if (Platform.OS !== 'android') return 0;
  if (staging) return staging;
  staging = (async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return 0;
    let notices: Awaited<ReturnType<typeof getPaymentNotifications>> = [];
    try { notices = await getPaymentNotifications(); }
    catch (error) { console.warn('Could not read payment app notifications:', error); }
    let staged = 0;
    for (const notice of notices) {
      const content = `${notice.title} ${notice.text}`;
      const match = content.match(/(?:₹\s*|rs\.?\s*|inr\s*)([\d,]+(?:\.\d{1,2})?)/i);
      const amount = Number(notice.amount) || (match ? Number(match[1].replace(/,/g, '')) : 0);
      if (!amount || !Number.isFinite(amount)) continue;
      const received = new Date(notice.receivedAt);
      const merchant = (notice.merchant || content.match(/(?:to|at|from)\s+([^₹\n,]+)/i)?.[1] || notice.title || 'UPI payment').trim();
      const direction = notice.direction || (/received|credited/i.test(content) ? 'income' : 'expense');
      const isSms = notice.source === 'sms';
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
      if (error) continue;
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
  let wasBackgrounded = false;
  return AppState.addEventListener('change', state => {
    if (state !== 'active') {
      wasBackgrounded = true;
      return;
    }
    if (!wasBackgrounded) return;
    wasBackgrounded = false;
    void stageCapturedPaymentNotifications().then(async staged => {
      if (staged > 0 && await hasPendingPaymentReviews()) onPendingReview();
    }).catch(error => console.warn('Could not stage payment notifications:', error));
  });
}
