import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../../services/supabase';
import { normalizeMoney } from '../../services/finance';
import { refreshBudgetOverview } from '../../services/budgetRepository';
import { updateHomeWidget } from '../../services/nativeFeatures';
import { cancelCommitmentReminder, scheduleCommitmentReminder } from '../../services/notifications';
import SharedExpenseNotice from '../../components/SharedExpenseNotice';
import SharedSavingsNotice from '../../components/SharedSavingsNotice';

const ink = '#172C2B';
const muted = '#71817B';
const green = '#176B58';
const bg = '#F5F7F4';
const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export default function Home() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<any>(null);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [commitments, setCommitments] = useState<any[]>([]);
  const [billModal, setBillModal] = useState(false);
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billDueDate, setBillDueDate] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); });
  const [billRecurrence, setBillRecurrence] = useState<'once'|'weekly'|'monthly'|'yearly'>('once');
  const [isSubscription, setIsSubscription] = useState(false);
  const [billSaving, setBillSaving] = useState(false);
  const [payingId, setPayingId] = useState('');

  const load = useCallback(async (pullRefresh = false) => {
    setError('');
    if (pullRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const overview = await refreshBudgetOverview();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Sign in to view your plan.');
      const [tx, bills] = await Promise.all([
        supabase.from('expenses').select('id,expense,category,amount,expense_day,created_at').eq('user_id', user.id).order('expense_day', { ascending: false }).order('created_at', { ascending: false }).limit(5),
        supabase.from('financial_commitments').select('id,title,amount,due_date,category,recurrence').eq('user_id', user.id).eq('status', 'active').order('due_date').limit(3),
      ]);
      if (tx.error) throw tx.error;
      if (bills.error && bills.error.code !== '42P01') throw bills.error;
      const data = { ...overview, bills: bills.data || [] };
      setSnapshot(data); setTransactions(tx.data || []); setCommitments(data.bills);
      updateHomeWidget(overview.dailyLimit, normalizeMoney(overview.today.flexible_spent));
    } catch (e: any) { setError(e?.message || 'Could not load your money overview.'); }
    finally { if (pullRefresh) setRefreshing(false); else setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const profile = snapshot?.profile;
  const dailyLimit = snapshot?.dailyLimit || 0;
  const spent = normalizeMoney(snapshot?.today?.flexible_spent);
  const leftToday = Math.max(dailyLimit - spent, 0);
  const due = commitments.reduce((n, x) => n + normalizeMoney(x.amount), 0);
  const monthlyIncome = normalizeMoney(profile?.monthly_income);
  const monthSpend = normalizeMoney(profile?.current_month_spent);
  const projected = Math.max(normalizeMoney(snapshot?.poolRemaining), 0);
  const saveBill = async () => {
    const amount = Number(billAmount.replace(/,/g, '').trim());
    if (!billTitle.trim() || !Number.isFinite(amount) || amount <= 0) { setError('Enter a bill name and an amount greater than zero.'); return; }
    setBillSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Sign in to save a commitment.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(billDueDate) || Number.isNaN(Date.parse(`${billDueDate}T12:00:00`))) throw new Error('Enter a due date in YYYY-MM-DD format.');
      const { data: commitment, error: insertError } = await supabase.from('financial_commitments').insert({ user_id:user.id, title:billTitle.trim(), amount, due_date:billDueDate, category:'Bills', recurrence:billRecurrence, is_subscription:isSubscription }).select('id').single();
      if (insertError) throw insertError;
      if (commitment?.id) void scheduleCommitmentReminder(commitment.id, billTitle.trim(), amount, billDueDate);
      setBillModal(false); setBillTitle(''); setBillAmount(''); await load();
    } catch (e:any) { setError(e?.message || 'Could not save that commitment. Apply the latest database migration first.'); }
    finally { setBillSaving(false); }
  };
  const markPaid = async (id:string) => { setPayingId(id); setError(''); try { const {error:e}=await supabase.rpc('pay_financial_commitment',{p_commitment_id:id,p_paid_on:new Date().toISOString().slice(0,10)}); if(e) throw e; await cancelCommitmentReminder(id); await load(); } catch(e:any) { setError(e?.message||'Could not mark this bill paid.'); } finally { setPayingId(''); } };

  return <View style={s.page}>
    <StatusBar barStyle="dark-content" backgroundColor={bg} />
    <ScrollView contentContainerStyle={[s.content, { paddingTop: insets.top + 14, paddingBottom: 120 }]} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={green} colors={[green]} />}>
      <View style={s.top}><View><Text style={s.title}>Your money, in view.</Text><Text style={s.greeting}>A clear view of today and what’s ahead.</Text></View><Pressable onPress={() => router.push('/(tabs)/profile')} style={s.avatar}><Ionicons name="person-outline" size={20} color={green}/></Pressable></View>
      {error ? <Pressable style={s.error} onPress={() => void load()}><Text style={s.errorText}>{error}  Tap to retry</Text></Pressable> : null}
      <SharedExpenseNotice />
      <SharedSavingsNotice />
      <View style={s.hero}>
        <View style={s.heroTop}><Text style={s.heroLabel}>SAFE TO SPEND TODAY</Text><View style={s.live}><View style={s.dot}/><Text style={s.liveText}>LIVE PLAN</Text></View></View>
        {loading ? <ActivityIndicator color="white" style={{ alignSelf:'flex-start', marginVertical:16 }} /> : <Text style={s.heroAmount}>{money(leftToday)}</Text>}
        <Text style={s.heroSub}>After today’s spending and planned commitments</Text>
        <View style={s.bar}><View style={[s.barFill,{width:`${dailyLimit ? Math.min(spent/dailyLimit*100,100):0}%`}]} /></View>
        <View style={s.heroFoot}><Text style={s.heroTiny}>{money(spent)} spent</Text><Text style={s.heroTiny}>{money(dailyLimit)} daily allocation</Text></View>
      </View>
      <View style={s.metrics}>
        <View style={s.metric}><Text style={s.metricLabel}>MONTH SPEND</Text><Text style={s.metricValue}>{money(monthSpend)}</Text><Text style={s.metricNote}>of {money(monthlyIncome)} income</Text></View>
        <View style={[s.metric,{marginRight:0}]}><Text style={s.metricLabel}>PROJECTED FLEXIBLE</Text><Text style={s.metricValue}>{money(projected)}</Text><Text style={s.metricNote}>after goals & upcoming bills</Text></View>
      </View>
      <View style={s.sectionHead}><Text style={s.sectionTitle}>Cash flow ahead</Text><Pressable onPress={() => router.push('/(tabs)/analytics')}><Text style={s.link}>Forecast ↗</Text></Pressable></View>
      <View style={s.card}><View style={s.forecastIcon}><Ionicons name="trending-up-outline" size={20} color={green}/></View><View style={{flex:1}}><Text style={s.cardTitle}>Month-end estimate</Text><Text style={s.cardSub}>Based on your current plan and recorded commitments</Text></View><Text style={s.forecastAmount}>{money(projected)}</Text></View>
      <View style={s.sectionHead}><Text style={s.sectionTitle}>Coming up</Text><Pressable onPress={() => setBillModal(true)}><Text style={s.link}>+ Add bill</Text></Pressable></View>
      {commitments.length ? commitments.map((item) => <View key={item.id} style={s.rowCard}><View style={s.smallIcon}><Ionicons name="calendar-outline" size={18} color={green}/></View><View style={{flex:1}}><Text style={s.cardTitle}>{item.title}</Text><Text style={s.cardSub}>{new Date(`${item.due_date}T12:00:00`).toLocaleDateString('en-IN',{day:'numeric',month:'short'})} · {item.category || 'Commitment'}{item.recurrence && item.recurrence!=='once'?` · ${item.recurrence}`:''}</Text></View><Text style={s.txAmount}>{money(normalizeMoney(item.amount))}</Text><Pressable disabled={payingId===item.id} onPress={()=>void markPaid(item.id)} style={s.paidBtn}><Text style={s.paidText}>{payingId===item.id?'…':'Paid'}</Text></Pressable></View>) : <View style={s.card}><View style={s.smallIcon}><Ionicons name="calendar-outline" size={18} color={green}/></View><View style={{flex:1}}><Text style={s.cardTitle}>No upcoming bills added</Text><Text style={s.cardSub}>Add rent or a bill to make your forecast more useful.</Text></View></View>}
      <View style={s.sectionHead}><Text style={s.sectionTitle}>Recent activity</Text><Pressable onPress={() => router.push('/activity')}><Text style={s.link}>See all ↗</Text></Pressable></View>
      {transactions.length ? transactions.slice(0,3).map((tx) => <View key={tx.id} style={s.rowCard}><View style={s.smallIcon}><Ionicons name="arrow-down-outline" size={18} color={green}/></View><View style={{flex:1}}><Text style={s.cardTitle}>{tx.expense || tx.category}</Text><Text style={s.cardSub}>{tx.category} · {tx.expense_day || ''}</Text></View><Text style={s.txAmount}>−{money(normalizeMoney(tx.amount))}</Text></View>) : <View style={s.card}><Text style={s.cardSub}>Your transactions will appear here.</Text></View>}
      <Pressable style={s.toolsButton} onPress={() => router.push('/tools')}><View style={s.toolsButtonIcon}><Ionicons name="grid-outline" size={18} color={green}/></View><View style={{flex:1}}><Text style={s.cardTitle}>Explore all tools</Text><Text style={s.cardSub}>Imports, goals, splits, scenarios and more</Text></View><Ionicons name="chevron-forward" size={17} color={muted}/></Pressable>
    </ScrollView>
    <Modal visible={billModal} transparent animationType="slide" onRequestClose={() => setBillModal(false)}>
      <View style={s.modalBackdrop}><View style={s.modalCard}><Text style={s.modalTitle}>Add a commitment</Text><Text style={s.modalHint}>This planned bill affects your forecast, not your transaction history.</Text>
        <TextInput value={billTitle} onChangeText={setBillTitle} placeholder="e.g. Rent" placeholderTextColor="#87938E" style={s.input} />
        <View style={s.amountInput}><Text style={s.rupee}>₹</Text><TextInput value={billAmount} onChangeText={setBillAmount} keyboardType="decimal-pad" placeholder="Amount" placeholderTextColor="#87938E" style={[s.input,{flex:1,marginBottom:0,borderWidth:0}]} /></View>
        <TextInput value={billDueDate} onChangeText={setBillDueDate} placeholder="Due date (YYYY-MM-DD)" placeholderTextColor="#87938E" style={s.input} />
        <View style={s.recurrences}>{(['once','weekly','monthly','yearly'] as const).map((item)=><Pressable key={item} onPress={()=>setBillRecurrence(item)} style={[s.recurrencePill,billRecurrence===item&&s.recurrenceActive]}><Text style={[s.recurrenceText,billRecurrence===item&&s.recurrenceTextActive]}>{item}</Text></Pressable>)}</View>
        <Pressable onPress={()=>setIsSubscription(v=>!v)} style={s.subscriptionToggle}><Ionicons name={isSubscription?'checkbox':'square-outline'} size={18} color={green}/><Text style={s.modalHint}>Subscription renewal</Text></Pressable>
        <View style={s.modalActions}><Pressable onPress={() => setBillModal(false)} style={s.cancel}><Text style={s.cancelText}>Cancel</Text></Pressable><Pressable onPress={() => void saveBill()} style={s.save}>{billSaving ? <ActivityIndicator color="white"/> : <Text style={s.saveText}>Save bill</Text>}</Pressable></View>
      </View></View>
    </Modal>
  </View>;
}

const s: any = StyleSheet.create({page:{flex:1,backgroundColor:bg},content:{paddingHorizontal:20,width:'100%',maxWidth:860,alignSelf:'center'},top:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:20},title:{fontSize:25,fontWeight:'800',color:ink,letterSpacing:-.6,marginTop:5},greeting:{fontSize:12,color:muted,marginTop:5},avatar:{width:42,height:42,borderRadius:15,backgroundColor:'#E6EFE9',alignItems:'center',justifyContent:'center'},hero:{backgroundColor:'#155F50',borderRadius:26,padding:22,marginBottom:14,overflow:'hidden'},heroTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},heroLabel:{fontSize:10,fontWeight:'800',letterSpacing:1.4,color:'#C9E3D8'},live:{flexDirection:'row',alignItems:'center',gap:6},dot:{width:7,height:7,borderRadius:4,backgroundColor:'#91D3A7'},liveText:{fontSize:9,fontWeight:'800',letterSpacing:1,color:'#D7EAE1'},heroAmount:{fontSize:48,fontWeight:'800',letterSpacing:-1.6,color:'white',marginTop:14},heroSub:{fontSize:12,color:'#D0E4DC',marginTop:2},bar:{height:7,borderRadius:5,backgroundColor:'#FFFFFF30',marginTop:23,overflow:'hidden'},barFill:{height:'100%',borderRadius:5,backgroundColor:'#C9E59A'},heroFoot:{flexDirection:'row',justifyContent:'space-between',marginTop:11},heroTiny:{fontSize:11,color:'#D0E4DC',fontWeight:'600'},metrics:{flexDirection:'row',marginBottom:24},metric:{flex:1,backgroundColor:'white',padding:16,borderRadius:19,marginRight:10,borderWidth:1,borderColor:'#E7ECE8'},metricLabel:{fontSize:9,fontWeight:'800',letterSpacing:1,color:muted},metricValue:{fontSize:21,fontWeight:'800',color:ink,marginTop:9},metricNote:{fontSize:10,color:muted,marginTop:4},sectionHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:11,marginTop:4},sectionTitle:{fontSize:17,fontWeight:'800',color:ink},link:{fontSize:12,fontWeight:'700',color:green},card:{flexDirection:'row',alignItems:'center',gap:12,backgroundColor:'white',padding:15,borderRadius:18,borderWidth:1,borderColor:'#E7ECE8',marginBottom:18},forecastIcon:{width:40,height:40,borderRadius:14,backgroundColor:'#E9F2EC',alignItems:'center',justifyContent:'center'},cardTitle:{fontSize:13,fontWeight:'700',color:ink},cardSub:{fontSize:10,color:muted,marginTop:4,lineHeight:15},forecastAmount:{fontSize:15,fontWeight:'800',color:green},rowCard:{flexDirection:'row',alignItems:'center',gap:11,backgroundColor:'white',padding:13,borderRadius:16,marginBottom:8,borderWidth:1,borderColor:'#E7ECE8'},smallIcon:{width:36,height:36,borderRadius:12,backgroundColor:'#EAF2ED',alignItems:'center',justifyContent:'center'},txAmount:{fontSize:13,fontWeight:'800',color:ink},paidBtn:{backgroundColor:'#EAF2EC',paddingVertical:6,paddingHorizontal:9,borderRadius:9},paidText:{fontSize:10,fontWeight:'800',color:green},toolsButton:{flexDirection:'row',alignItems:'center',gap:12,padding:15,backgroundColor:'white',borderRadius:17,borderWidth:1,borderColor:'#E7ECE8',marginTop:12,marginBottom:18},toolsButtonIcon:{width:38,height:38,borderRadius:13,backgroundColor:'#EAF2ED',alignItems:'center',justifyContent:'center'},error:{padding:12,borderRadius:12,backgroundColor:'#FCE9E5',marginBottom:12},errorText:{fontSize:12,color:'#9A3B30'},modalBackdrop:{flex:1,justifyContent:'flex-end',backgroundColor:'#10201D90'},modalCard:{backgroundColor:'white',padding:24,paddingBottom:38,borderTopLeftRadius:26,borderTopRightRadius:26},modalTitle:{fontSize:22,fontWeight:'800',color:ink},modalHint:{fontSize:12,color:muted,marginTop:7,marginBottom:15,lineHeight:17},input:{height:52,borderRadius:14,borderWidth:1,borderColor:'#E1E9E3',paddingHorizontal:15,marginBottom:11,color:ink,fontSize:15,backgroundColor:'#FBFCFA'},amountInput:{height:52,borderRadius:14,borderWidth:1,borderColor:'#E1E9E3',paddingHorizontal:15,marginBottom:8,color:ink,fontSize:15,backgroundColor:'#FBFCFA',flexDirection:'row',alignItems:'center'},rupee:{fontSize:17,fontWeight:'700',color:green,marginRight:9},modalActions:{flexDirection:'row',gap:10,marginTop:8},cancel:{flex:1,backgroundColor:'#EDF2EE',borderRadius:14,alignItems:'center',justifyContent:'center',height:50},cancelText:{fontWeight:'700',color:ink},save:{flex:1,backgroundColor:green,borderRadius:14,alignItems:'center',justifyContent:'center',height:50},saveText:{fontWeight:'700',color:'white'},recurrences:{flexDirection:'row',gap:6,flexWrap:'wrap',marginBottom:10},recurrencePill:{paddingHorizontal:10,paddingVertical:6,backgroundColor:'#EDF2EE',borderRadius:10},recurrenceActive:{backgroundColor:'#176B58'},recurrenceText:{fontSize:10,fontWeight:'700',color:ink,textTransform:'capitalize'},recurrenceTextActive:{color:'white'},subscriptionToggle:{flexDirection:'row',alignItems:'center',gap:8,marginBottom:7}});
