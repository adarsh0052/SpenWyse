import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../services/supabase';
import { refreshBudgetOverview } from '../../services/budgetRepository';
import { normalizeMoney } from '../../services/finance';
import SharedExpenseNotice from '../../components/SharedExpenseNotice';
import SharedSavingsNotice from '../../components/SharedSavingsNotice';

const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export default function WebDashboard() {
  const [data, setData] = useState<any>({ profile: {}, today: { flexible_spent: 0 }, dailyLimit: 0, poolRemaining: 0, goals: [], bills: [] });
  const [transactions, setTransactions] = useState<any[]>([]);
  const [goalsReady, setGoalsReady] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const overview = await refreshBudgetOverview();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Sign in to view your plan.');
      const [tx, goals, bills] = await Promise.all([
        supabase.from('expenses').select('id,expense,category,amount,expense_day').eq('user_id', user.id).order('expense_day', { ascending: false }).limit(7),
        supabase.from('savings_goals').select('id,title,balance,target_amount').eq('user_id', user.id).neq('status', 'archived').order('created_at', { ascending: false }).limit(3),
        supabase.from('financial_commitments').select('id,title,amount,due_date').eq('user_id', user.id).eq('status', 'active').order('due_date').limit(4),
      ]);
      if (tx.error) throw tx.error;
      if (bills.error && bills.error.code !== '42P01') throw bills.error;
      const missingGoalsTable = goals.error?.code === '42P01' || goals.error?.code === 'PGRST205';
      if (goals.error && !missingGoalsTable) throw goals.error;
      setGoalsReady(!missingGoalsTable);
      setData({ ...overview, goals: goals.data || [], bills: bills.data || [] });
      setTransactions(tx.data || []);
    } catch (e: any) {
      setError(e?.message || 'Could not load your overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const spent = normalizeMoney(data.profile?.current_month_spent);
  const income = normalizeMoney(data.profile?.monthly_income);
  const leftToday = Math.max(0, normalizeMoney(data.dailyLimit) - normalizeMoney(data.today?.flexible_spent));

  return <ScrollView style={s.scroll} contentContainerStyle={s.content}>
    {error ? <Pressable style={s.error} onPress={() => void load()}><Text style={s.errorText}>{error} · Retry</Text></Pressable> : null}
    <SharedExpenseNotice />
    <SharedSavingsNotice />
    {loading ? <ActivityIndicator color="#176B58" style={{ margin: 60 }} /> : <>
      <View style={s.grid}>
        <View style={s.hero}>
          <Text style={s.heroLabel}>SAFE TO SPEND TODAY</Text>
          <Text style={s.heroAmount}>{money(leftToday)}</Text>
          <Text style={s.heroSub}>After recorded spending · {money(normalizeMoney(data.dailyLimit))} daily plan</Text>
          <View style={s.progress}><View style={[s.progressFill, { width: `${data.dailyLimit ? Math.min(normalizeMoney(data.today?.flexible_spent) / data.dailyLimit * 100, 100) : 0}%` }]} /></View>
        </View>
        <View style={s.metric}><Text style={s.metricLabel}>MONTH SPEND</Text><Text style={s.metricValue}>{money(spent)}</Text><Text style={s.metricNote}>of {money(income)} monthly income</Text></View>
        <View style={s.metric}><Text style={s.metricLabel}>FLEXIBLE POOL</Text><Text style={s.metricValue}>{money(normalizeMoney(data.poolRemaining))}</Text><Text style={s.metricNote}>after goals and recorded activity</Text></View>
      </View>

      <View style={s.columns}>
        <View style={[s.panel, s.activityPanel]}>
          <View style={s.panelHead}><Text style={s.panelTitle}>Recent activity</Text><Pressable onPress={() => router.push('/web/activity' as any)}><Text style={s.link}>View all →</Text></Pressable></View>
          {transactions.map(tx => <View key={tx.id} style={s.row}>
            <View style={s.transactionIcon}><Ionicons name="arrow-down-outline" size={17} color="#176B58" /></View>
            <View style={{ flex: 1 }}><Text style={s.rowTitle}>{tx.expense || tx.category}</Text><Text style={s.rowSub}>{tx.category} · {tx.expense_day || ''}</Text></View>
            <Text style={s.amount}>−{money(normalizeMoney(tx.amount))}</Text>
          </View>)}
          {!transactions.length ? <Text style={s.empty}>No transactions recorded yet.</Text> : null}
        </View>

        <View style={s.rightCol}>
          <View style={s.panel}>
            <View style={s.panelHead}><Text style={s.panelTitle}>Savings goals</Text><Pressable onPress={() => router.push('/web/goals' as any)}><Text style={s.link}>Manage →</Text></Pressable></View>
            {data.goals.map((g: any) => <View key={g.id} style={s.goal}>
              <View style={s.row}><Text style={s.rowTitle}>{g.title}</Text><Text style={s.goalAmount}>{money(normalizeMoney(g.balance))}</Text></View>
              <View style={s.goalTrack}><View style={[s.goalFill, { width: `${Math.min(100, normalizeMoney(g.balance) / Math.max(1, normalizeMoney(g.target_amount)) * 100)}%` }]} /></View>
              <Text style={s.rowSub}>of {money(normalizeMoney(g.target_amount))}</Text>
            </View>)}
            {!data.goals.length ? <Text style={s.empty}>{goalsReady ? 'No savings goals yet.' : 'Apply the latest database migration to enable savings goals.'}</Text> : null}
          </View>

          <View style={s.panel}>
            <View style={s.panelHead}><Text style={s.panelTitle}>Coming up</Text><Pressable onPress={() => router.push('/web/forecast' as any)}><Text style={s.link}>Forecast →</Text></Pressable></View>
            {data.bills.map((bill: any) => <View key={bill.id} style={s.row}><View style={{ flex: 1 }}><Text style={s.rowTitle}>{bill.title}</Text><Text style={s.rowSub}>{bill.due_date}</Text></View><Text style={s.amount}>{money(normalizeMoney(bill.amount))}</Text></View>)}
            {!data.bills.length ? <Text style={s.empty}>No upcoming bills listed.</Text> : null}
          </View>
        </View>
      </View>
    </>}
  </ScrollView>;
}

const s = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#F4F7F4' }, content: { padding: 28, maxWidth: 1360, width: '100%', alignSelf: 'center' },
  error: { padding: 12, color: '#9D3F35', backgroundColor: '#FCECE9', borderRadius: 12, marginBottom: 12 }, errorText: { fontSize: 12 },
  grid: { flexDirection: 'row', gap: 13, marginBottom: 16 }, hero: { flex: 1.5, backgroundColor: '#155F50', padding: 20, borderRadius: 20, minHeight: 150, justifyContent: 'center' }, heroLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 1.2, color: '#CAE2D8' }, heroAmount: { fontSize: 38, fontWeight: '800', color: 'white', marginTop: 8 }, heroSub: { fontSize: 10, color: '#D4E7DF' }, progress: { height: 6, backgroundColor: '#FFFFFF35', borderRadius: 5, marginTop: 18, overflow: 'hidden' }, progressFill: { height: '100%', backgroundColor: '#CBE59A' },
  metric: { flex: 1, backgroundColor: 'white', borderWidth: 1, borderColor: '#E2EAE4', borderRadius: 20, padding: 18, justifyContent: 'center', minHeight: 145 }, metricLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 1, color: '#71817B' }, metricValue: { fontSize: 24, fontWeight: '800', color: '#18302D', marginTop: 12 }, metricNote: { fontSize: 10, color: '#71817B', marginTop: 5 },
  columns: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' }, panel: { backgroundColor: 'white', borderRadius: 17, padding: 17, borderWidth: 1, borderColor: '#E2EAE4', marginBottom: 13 }, activityPanel: { flex: 1, minWidth: 0 }, rightCol: { width: 380, maxWidth: '40%' }, panelHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }, panelTitle: { fontSize: 14, fontWeight: '800', color: '#18302D' }, link: { fontSize: 10, fontWeight: '800', color: '#176B58' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#EFF2EF' }, transactionIcon: { width: 32, height: 32, borderRadius: 11, backgroundColor: '#E8F2EC', alignItems: 'center', justifyContent: 'center' }, rowTitle: { fontSize: 11, fontWeight: '700', color: '#18302D' }, rowSub: { fontSize: 9, color: '#71817B', marginTop: 3 }, amount: { fontSize: 11, fontWeight: '800', color: '#18302D' }, goal: { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#EFF2EF' }, goalAmount: { fontSize: 10, fontWeight: '800', color: '#176B58' }, goalTrack: { height: 6, borderRadius: 5, overflow: 'hidden', backgroundColor: '#E9EFEB', marginTop: 8 }, goalFill: { height: '100%', backgroundColor: '#2C8066' }, empty: { fontSize: 10, lineHeight: 16, color: '#71817B', paddingVertical: 9 },
});
