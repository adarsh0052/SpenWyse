import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { COLORS } from '../constants/colors';
import { supabase } from '../services/supabase';
import { hasPendingPaymentReviews } from '../services/paymentCapture';

type Candidate = {
  id: string;
  merchant: string;
  description: string;
  category: string;
  amount: number | string;
  direction: 'expense' | 'income';
  occurred_on: string;
  created_at: string;
  source: 'notification' | 'sms';
  possible_duplicate: boolean;
};

const money = (amount: number | string) => `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export default function PaymentReviewScreen() {
  const [queue, setQueue] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pullRefresh = false) => {
    if (pullRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/login'); return; }
      const { data, error: queryError } = await supabase
        .from('transaction_candidates')
        .select('id,merchant,description,category,amount,direction,occurred_on,created_at,source,possible_duplicate')
        .eq('user_id', user.id)
        .in('source', ['notification', 'sms'])
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(50);
      if (queryError) throw queryError;
      if (!data?.length) { router.replace('/(tabs)'); return; }
      setQueue(data as Candidate[]);
    } catch (loadError: any) {
      setError(loadError?.message || 'Could not load the payment for review.');
    } finally {
      if (pullRefresh) setRefreshing(false); else setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const finishIfEmpty = async (nextQueue: Candidate[]) => {
    if (nextQueue.length) return;
    if (await hasPendingPaymentReviews()) await load();
    else router.replace('/(tabs)');
  };

  const decide = async (candidate: Candidate, approve: boolean) => {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      if (approve) {
        const { data, error: rpcError } = await supabase.rpc('approve_transaction_candidate', { p_candidate_id: candidate.id });
        if (rpcError) throw rpcError;
        if (data?.duplicate) {
          Alert.alert('Already recorded', 'This payment appears to have already been added.');
        }
      } else {
        const { error: rpcError } = await supabase.rpc('reject_transaction_candidate', { p_candidate_id: candidate.id });
        if (rpcError) throw rpcError;
      }
      const nextQueue = queue.filter(item => item.id !== candidate.id);
      setQueue(nextQueue);
      await finishIfEmpty(nextQueue);
    } catch (actionError: any) {
      setError(actionError?.message || 'Could not update this payment. Try again.');
    } finally {
      setWorking(false);
    }
  };

  const current = queue[0];

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={COLORS.primary} colors={[COLORS.primary]} />}>
        <View style={styles.topRow}>
          <View style={styles.iconWrap}><Ionicons name="notifications" size={21} color={COLORS.primary} /></View>
          <Text style={styles.eyebrow}>PAYMENT DETECTED{queue.length > 1 ? ` · ${queue.length} TO REVIEW` : ''}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Review later" onPress={() => router.replace('/(tabs)')} style={styles.closeButton}>
            <Ionicons name="close" size={22} color={COLORS.muted} />
          </Pressable>
        </View>

        {loading ? <ActivityIndicator size="large" color={COLORS.primary} style={{ marginTop: 60 }} /> : current ? (
          <>
            <Text style={styles.title}>Was this your payment?</Text>
            <Text style={styles.subtitle}>Check the details, then confirm it to update your budget.</Text>

            <View style={styles.paymentCard}>
              <View style={styles.amountIcon}><Ionicons name={current.direction === 'income' ? 'arrow-down' : 'arrow-up'} size={22} color={COLORS.primary} /></View>
              <Text style={styles.amount}>{money(current.amount)}</Text>
              <Text style={styles.merchant}>{current.merchant || 'UPI payment'}</Text>
              <Text style={styles.meta}>{current.direction === 'income' ? 'Money received' : 'Payment'} · {current.category} · {current.occurred_on}</Text>
              {current.description ? <Text numberOfLines={3} style={styles.receipt}>{current.description}</Text> : null}
              {current.possible_duplicate ? <Text style={styles.duplicateNote}>A transaction with this amount and date is already pending or logged. Check before confirming.</Text> : null}
              <View style={styles.sourceTag}><Ionicons name="checkmark-circle" size={14} color={COLORS.positive} /><Text style={styles.sourceText}>{current.source === 'sms' ? 'Detected from a bank SMS notification' : 'Detected from a payment app notification'}</Text></View>
            </View>

            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

            <Pressable accessibilityRole="button" disabled={working} onPress={() => void decide(current, true)} style={[styles.approveButton, working && styles.disabled]}>
              {working ? <ActivityIndicator color="#FFFFFF" /> : <><Text style={styles.approveText}>{current.direction === 'income' ? 'Confirm income' : 'Confirm expense'}</Text><Ionicons name="checkmark" size={20} color="#FFFFFF" /></>}
            </Pressable>
            <Pressable accessibilityRole="button" disabled={working} onPress={() => void decide(current, false)} style={styles.rejectButton}>
              <Text style={styles.rejectText}>This isn’t mine</Text>
            </Pressable>
          </>
        ) : error ? (
          <View style={styles.errorState}><Text style={styles.error}>{error}</Text><Pressable onPress={() => void load()}><Text style={styles.retry}>Try again</Text></Pressable></View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  content: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 28 },
  topRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 40, height: 40, borderRadius: 14, backgroundColor: '#E7F0EB', alignItems: 'center', justifyContent: 'center' },
  eyebrow: { flex: 1, color: COLORS.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.05 },
  closeButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { color: COLORS.text, fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.6, marginTop: 34 },
  subtitle: { color: COLORS.muted, fontSize: 14, lineHeight: 21, marginTop: 8 },
  paymentCard: { alignItems: 'center', backgroundColor: COLORS.surface, borderRadius: 24, borderWidth: 1, borderColor: COLORS.border, padding: 22, marginTop: 26 },
  amountIcon: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E7F0EB' },
  amount: { color: COLORS.text, fontSize: 36, fontWeight: '800', marginTop: 16 },
  merchant: { color: COLORS.text, fontSize: 18, fontWeight: '700', marginTop: 5, textAlign: 'center' },
  meta: { color: COLORS.muted, fontSize: 12, marginTop: 7, textAlign: 'center' },
  receipt: { alignSelf: 'stretch', color: COLORS.muted, fontSize: 12, lineHeight: 17, backgroundColor: COLORS.background, padding: 12, borderRadius: 12, marginTop: 18 },
  sourceTag: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 18 },
  sourceText: { color: COLORS.positive, fontSize: 11, fontWeight: '600' },
  duplicateNote: { alignSelf: 'stretch', color: '#805D16', backgroundColor: '#FBF0D5', fontSize: 12, lineHeight: 18, padding: 11, borderRadius: 12, marginTop: 15 },
  error: { color: COLORS.negative, fontSize: 13, lineHeight: 19, marginTop: 14 },
  approveButton: { minHeight: 56, paddingHorizontal: 18, borderRadius: 16, backgroundColor: COLORS.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24 },
  approveText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.65 },
  rejectButton: { minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  rejectText: { color: COLORS.muted, fontSize: 14, fontWeight: '600' },
  errorState: { marginTop: 54 },
  retry: { color: COLORS.primary, fontSize: 15, fontWeight: '700', marginTop: 12 },
});
