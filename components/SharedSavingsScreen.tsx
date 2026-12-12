import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { normalizeMoney } from '../services/finance';
import { cancelSharedGoalContributionReminder, scheduleSharedGoalContributionReminder } from '../services/notifications';
import { loadSharedSavingsData, sharedGoalGroupBalance, sharedGoalMemberBalance, sharedSavingsIdempotencyKey, sharedSavingsToday, suggestedSharedGoalWeeklyContribution, type SharedGoal, type SharedGoalEvent, type SharedGoalMember, type SharedGoalPlan } from '../services/sharedSavings';
import { Button, Card, Copy, ErrorText, Field, FinancePage, LoadingCard, Pill, colors, fmtMoney } from './FinanceUI';

type Friend = { user_id: string; display_name: string; email: string };
export default function SharedSavingsScreen() {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadSharedSavingsData>> | null>(null);
  const [friends, setFriends] = useState<Friend[]>([]); const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState(''); const [description, setDescription] = useState(''); const [target, setTarget] = useState(''); const [targetDate, setTargetDate] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({}); const [plans, setPlans] = useState<Record<string, string>>({}); const [cadences, setCadences] = useState<Record<string, 'weekly' | 'monthly'>>({}); const [purchases, setPurchases] = useState<Record<string, string>>({}); const [purchaseTitles, setPurchaseTitles] = useState<Record<string, string>>({});
  const [pendingKeys, setPendingKeys] = useState<Record<string, string>>({}); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(''); const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [result, friendList] = await Promise.all([loadSharedSavingsData(), supabase.rpc('list_spendwise_friends')]);
      if (friendList.error) throw friendList.error;
      setData(result); setFriends((friendList.data || []) as Friend[]);
      for (const plan of result.plans) if (plan.user_id === result.userId && plan.status === 'active') {
        void scheduleSharedGoalContributionReminder(plan.id, plan.goal_id, result.goals.find((goal) => goal.id === plan.goal_id)?.title || 'Shared savings', Number(plan.amount), plan.next_due_on);
      }
    } catch (e: any) { setError(e?.message || 'Could not load shared savings circles.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const perform = async (key: string, work: (idempotency: string) => PromiseLike<any>) => {
    if (!data) return;
    const scope = key.startsWith('one-') ? key.slice(4) : key.startsWith('due-') ? key.slice(4) : key.startsWith('withdraw-') ? key.slice(8) : key.startsWith('purchase-') ? key.slice(9) : key;
    const idempotency = pendingKeys[key] || sharedSavingsIdempotencyKey(key.split('-')[0], scope, data.userId);
    setPendingKeys((current) => ({ ...current, [key]: idempotency })); setSaving(key); setError('');
    try { const result = await work(idempotency); if (result?.status === 'insufficient_funds') { setError(`Only ${fmtMoney(normalizeMoney(result.available))} is available. Lower the amount or change the date before confirming.`); return; }
      setPendingKeys((current) => { const next = { ...current }; delete next[key]; return next; }); await load();
    } catch (e: any) { setError(e?.message || 'Could not update the shared goal.'); }
    finally { setSaving(''); }
  };
  const create = async () => {
    const goalTarget = Number(target); if (!title.trim() || !Number.isFinite(goalTarget) || goalTarget <= 0) { setError('Enter a goal name and a positive target.'); return; }
    setSaving('create'); setError('');
    try { const { error: issue } = await supabase.rpc('create_shared_savings_goal', { p_title: title.trim(), p_description: description.trim(), p_target_amount: goalTarget, p_target_date: targetDate || null, p_friend_ids: selected }); if (issue) throw issue; setTitle(''); setDescription(''); setTarget(''); setTargetDate(''); setSelected([]); await load(); }
    catch (e: any) { setError(e?.message || 'Could not create the savings circle.'); } finally { setSaving(''); }
  };
  const updatePlan = async (goalId: string) => {
    const amount = Number(plans[goalId]); if (!Number.isFinite(amount) || amount <= 0) { setError('Enter a positive planned contribution.'); return; }
    setSaving(`plan-${goalId}`); setError('');
    const cadence = cadences[goalId] || 'weekly'; const next = new Date(); next.setDate(next.getDate() + (cadence === 'weekly' ? 7 : 30));
    try { const { data: planId, error: issue } = await supabase.rpc('set_shared_savings_plan', { p_goal_id: goalId, p_amount: amount, p_cadence: cadence, p_next_due_on: next.toISOString().slice(0, 10) }); if (issue) throw issue; const goal = data?.goals.find((item) => item.id === goalId); if (planId && goal) void scheduleSharedGoalContributionReminder(planId, goalId, goal.title, amount, next.toISOString().slice(0, 10)); setPlans((current) => ({ ...current, [goalId]: '' })); await load(); }
    catch (e: any) { setError(e?.message || 'Could not save the contribution plan.'); } finally { setSaving(''); }
  };
  const answerInvite = async (goalId: string, accept: boolean) => { setSaving(`invite-${goalId}`); setError(''); try { const { error: issue } = await supabase.rpc('respond_shared_savings_invite', { p_goal_id: goalId, p_accept: accept }); if (issue) throw issue; await load(); } catch (e: any) { setError(e?.message || 'Could not respond to this invitation.'); } finally { setSaving(''); } };
  const today = sharedSavingsToday();
  const eventLabel = (event: SharedGoalEvent, members: SharedGoalMember[]) => {
    const name = members.find((member) => member.user_id === event.user_id)?.display_name || 'A member'; const amount = normalizeMoney(event.amount);
    if (event.event_type === 'goal_created') return 'Created this circle'; if (event.event_type === 'invite_sent') return `Invited ${event.details.friend_name || 'a friend'}`;
    if (event.event_type === 'member_joined') return `${event.details.member_name || name} joined`;
    if (event.event_type === 'invite_declined') return `${event.details.member_name || name} declined the invitation`;
    if (event.event_type === 'contribution') return `${name} set aside ${fmtMoney(amount)}`;
    if (event.event_type === 'withdrawal') return `${name} returned ${fmtMoney(amount)} to their budget`;
    if (event.event_type === 'purchase') return `${name} recorded ${event.details.title || 'a purchase'} · ${fmtMoney(amount)}`;
    if (event.event_type === 'milestone') return `Group reached ${event.details.percent}% of the target`;
    if (event.event_type === 'goal_completed') return 'Marked the circle complete';
    if (event.event_type === 'goal_reopened') return 'Reopened the circle after savings were returned';
    if (event.event_type === 'goal_archived') return 'Archived this circle';
    if (event.event_type === 'plan_created') return `${name} created a contribution plan`;
    if (event.event_type === 'plan_updated') return `${name} changed their contribution plan`;
    if (event.event_type === 'plan_paused') return `${name} paused their contribution plan`;
    if (event.event_type === 'plan_resumed') return `${name} resumed their contribution plan`;
    if (event.event_type.startsWith('plan_')) return `${name} ${event.event_type.replace('plan_', 'updated their contribution plan · ')}`;
    if (event.event_type === 'installment_skipped') return `${name} skipped a planned contribution`;
    return `${name} updated the goal`;
  };
  const pendingInvites = (data?.members || []).filter((member) => member.user_id === data?.userId && member.status === 'pending');
  const acceptedGoals = (data?.goals || []).filter((goal) => data?.members.some((member) => member.goal_id === goal.id && member.user_id === data?.userId && member.status === 'accepted'));
  return <FinancePage title="Shared savings" subtitle="Save toward something together. Contributions stay in each person’s own SpendWise budget." onRefresh={load}>
    <ErrorText>{error}</ErrorText>
    <Card><Text style={s.head}>Create a savings circle</Text><Copy>Pick a shared target and invite accepted SpendWise friends. Invited friends must join before they can contribute.</Copy>
      <Field label="What are you saving for?" value={title} onChangeText={setTitle} placeholder="A weekend trip, new laptop…"/><Field label="A short note (optional)" value={description} onChangeText={setDescription} placeholder="What makes this goal worth it?"/><Field label="Group target" value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="₹ amount"/><Field label="Target date (optional)" value={targetDate} onChangeText={setTargetDate} placeholder="YYYY-MM-DD"/>
      <Text style={s.label}>Invite friends</Text><View style={s.pills}>{friends.map((friend) => <Pressable key={friend.user_id} onPress={() => setSelected((items) => items.includes(friend.user_id) ? items.filter((id) => id !== friend.user_id) : [...items, friend.user_id])}><Pill tone={selected.includes(friend.user_id) ? 'green' : 'gold'}>{selected.includes(friend.user_id) ? '✓ ' : ''}{friend.display_name}</Pill></Pressable>)}</View>
      <Button title={selected.length ? `Create circle · invite ${selected.length}` : 'Create solo goal'} loading={saving === 'create'} onPress={() => void create()}/>
    </Card>
    {pendingInvites.length > 0 && <><Text style={s.section}>Invitations</Text>{pendingInvites.map((member) => { const goal = data!.goals.find((item) => item.id === member.goal_id)!; return <Card key={member.id}><Text style={s.name}>{goal.title}</Text><Copy>{fmtMoney(normalizeMoney(goal.target_amount))} target · invited by {data!.members.find((item) => item.goal_id === goal.id && item.role === 'owner')?.display_name || 'a SpendWise friend'}</Copy><View style={s.actions}><View style={{flex:1}}><Button title="Join circle" loading={saving === `invite-${goal.id}`} onPress={() => void answerInvite(goal.id, true)}/></View><View style={{flex:1}}><Button title="Decline" secondary onPress={() => void answerInvite(goal.id, false)}/></View></View></Card>; })}</>}
    <Text style={s.section}>Your circles</Text>
    {loading ? <LoadingCard/> : acceptedGoals.length === 0 ? <Card><Copy>No shared circles yet. Create one above or accept an invitation.</Copy></Card> : acceptedGoals.map((goal: SharedGoal) => {
      const members = data!.members.filter((member) => member.goal_id === goal.id); const events = data!.events.filter((event) => event.goal_id === goal.id); const plan = data!.plans.find((item) => item.goal_id === goal.id && item.user_id === data!.userId); const balance = sharedGoalGroupBalance(events, goal.id, members); const mine = sharedGoalMemberBalance(events, goal.id, data!.userId); const remaining = Math.max(0, normalizeMoney(goal.target_amount) - balance); const weeklyPace = suggestedSharedGoalWeeklyContribution(remaining, goal.target_date, members.filter((m) => m.status === 'accepted').length); const progress = goal.status === 'target_reached' || goal.status === 'completed' ? 1 : Math.min(1, balance / normalizeMoney(goal.target_amount)); const due = Boolean(plan && plan.status === 'active' && plan.next_due_on <= today);
      return <Card key={goal.id}>
        <View style={s.row}><View style={{flex:1}}><Text style={s.name}>{goal.title}</Text><Copy>{goal.description || 'Shared savings goal'}{goal.target_date ? ` · target ${goal.target_date}` : ''}</Copy></View><Pill tone={goal.status === 'target_reached' || goal.status === 'completed' ? 'green' : 'gold'}>{goal.status.replace('_',' ').toUpperCase()}</Pill></View>
        <View style={[s.row,{marginTop:14}]}><Text style={s.balance}>{fmtMoney(balance)}</Text><Text style={s.small}>of {fmtMoney(normalizeMoney(goal.target_amount))}</Text></View><View style={s.track}><View style={[s.fill,{width:`${Math.round(progress*100)}%`}]}/></View>
        {goal.status === 'active' && <Copy>Suggested group pace · about {fmtMoney(weeklyPace)} per week. This is a guide, not a required share.</Copy>}
        <Text style={s.subhead}>Members · contributions stay individual</Text>{members.filter((member) => member.status !== 'declined').map((member) => <View key={member.id} style={s.memberRow}><Text style={s.memberName}>{member.display_name}{member.user_id === data!.userId ? ' · You' : ''}</Text><View style={s.memberRight}><Text style={s.memberAmount}>{member.status === 'pending' ? 'Invitation pending' : member.status === 'left' ? 'Left circle' : fmtMoney(sharedGoalMemberBalance(events,goal.id,member.user_id))}</Text>{member.status === 'accepted' && plan?.user_id === member.user_id ? null : null}</View></View>)}
        {plan && <Card style={s.inner}><Text style={s.subhead}>Your plan · {fmtMoney(normalizeMoney(plan.amount))} {plan.cadence} · next {plan.next_due_on} · {plan.status}</Text>{due && plan.status==='active' && <><Copy>Confirming reserves money from your flexible pool. Nothing is deducted until you confirm.</Copy><View style={s.actions}><View style={{flex:1}}><Button title="Confirm this contribution" loading={saving===`due-${plan.id}`} onPress={()=>void perform(`due-${plan.id}`,key=>Promise.resolve(supabase.rpc('confirm_shared_savings_installment',{p_plan_id:plan.id,p_idempotency_key:key}).then(({data,error})=>{if(error)throw error;return data})))}/></View><View style={{flex:1}}><Button title="Skip this date" secondary loading={saving===`skip-${plan.id}`} onPress={async()=>{setSaving(`skip-${plan.id}`);try{const {data:next,error:issue}=await supabase.rpc('skip_shared_savings_installment',{p_plan_id:plan.id});if(issue)throw issue;await scheduleSharedGoalContributionReminder(plan.id,goal.id,goal.title,Number(plan.amount),next);await load()}catch(e:any){setError(e?.message||'Could not skip this contribution.')}finally{setSaving('')}}}/></View></View></>}
          <View style={s.actions}><View style={{flex:1}}><Button title="Pause plan" secondary onPress={async()=>{await cancelSharedGoalContributionReminder(plan.id);const {error:issue}=await supabase.rpc('pause_shared_savings_plan',{p_plan_id:plan.id,p_paused:true});if(issue)setError(issue.message);else void load()}}/></View>{plan.status==='paused'&&<View style={{flex:1}}><Button title="Resume plan" onPress={async()=>{const {error:issue}=await supabase.rpc('pause_shared_savings_plan',{p_plan_id:plan.id,p_paused:false});if(issue)setError(issue.message);else void load()}}/></View>}</View>
        </Card>}
        {goal.status==='active' && <Card style={s.inner}><Text style={s.subhead}>Set an optional contribution plan</Text><Copy>Each due amount waits for your confirmation. If your budget is tight, adjust or skip it.</Copy><Field label="Amount per contribution" value={plans[goal.id]||''} onChangeText={(value:string)=>setPlans(current=>({...current,[goal.id]:value}))} keyboardType="decimal-pad" placeholder="₹ amount"/><View style={s.pills}><Pressable onPress={()=>setCadences(current=>({...current,[goal.id]:'weekly'}))}><Pill tone={(cadences[goal.id]||'weekly')==='weekly'?'green':'gold'}>WEEKLY</Pill></Pressable><Pressable onPress={()=>setCadences(current=>({...current,[goal.id]:'monthly'}))}><Pill tone={cadences[goal.id]==='monthly'?'green':'gold'}>MONTHLY</Pill></Pressable></View><Button title="Save contribution plan" loading={saving===`plan-${goal.id}`} onPress={()=>void updatePlan(goal.id)}/></Card>}
        {goal.status==='active' && <Card style={s.inner}><Text style={s.subhead}>Add money to your share</Text><Copy>Available flexible pool · {fmtMoney(data!.available)}. This changes only your budget.</Copy><Field label="Your contribution" value={amounts[goal.id]||''} onChangeText={(value:string)=>setAmounts(current=>({...current,[goal.id]:value}))} keyboardType="decimal-pad" placeholder="₹ amount"/><Button title="Set aside contribution" loading={saving===`one-${goal.id}`} onPress={()=>void perform(`one-${goal.id}`,key=>Promise.resolve(supabase.rpc('contribute_to_shared_savings_goal',{p_goal_id:goal.id,p_amount:Number(amounts[goal.id]),p_idempotency_key:key}).then(({data,error})=>{if(error)throw error;return data})))}/><Field label="Amount to return" value={amounts[`withdraw-${goal.id}`]||''} onChangeText={(value:string)=>setAmounts(current=>({...current,[`withdraw-${goal.id}`]:value}))} keyboardType="decimal-pad" placeholder="Return saved contribution"/><Button title="Return to my budget" secondary loading={saving===`withdraw-${goal.id}`} onPress={()=>void perform(`withdraw-${goal.id}`,key=>Promise.resolve(supabase.rpc('withdraw_from_shared_savings_goal',{p_goal_id:goal.id,p_amount:Number(amounts[`withdraw-${goal.id}`]),p_idempotency_key:key}).then(({data,error})=>{if(error)throw error;return data})))}/></Card>}
        {(goal.status==='target_reached'||goal.status==='completed') && <Card style={s.inner}><Text style={s.subhead}>Record your share of the purchase</Text><Copy>Your reserved savings already reduced your flexible pool. Logging this purchase records it in your transactions without reducing that pool again. Any actual payment happens outside SpendWise.</Copy><Field label="What did you buy?" value={purchaseTitles[goal.id]||''} onChangeText={(value:string)=>setPurchaseTitles(current=>({...current,[goal.id]:value}))} placeholder={goal.title}/><Field label={`Amount from your savings · you have ${fmtMoney(mine)}`} value={purchases[goal.id]||''} onChangeText={(value:string)=>setPurchases(current=>({...current,[goal.id]:value}))} keyboardType="decimal-pad" placeholder="₹ amount"/><Button title="Record my purchase share" loading={saving===`purchase-${goal.id}`} onPress={()=>void perform(`purchase-${goal.id}`,key=>Promise.resolve(supabase.rpc('record_shared_savings_purchase',{p_goal_id:goal.id,p_title:purchaseTitles[goal.id]||goal.title,p_amount:Number(purchases[goal.id]),p_purchase_date:today,p_idempotency_key:key}).then(({data,error})=>{if(error)throw error;return data})))}/>{data!.userId===goal.owner_id && balance===0 && <Button title="Complete this circle" secondary onPress={async()=>{const {error:issue}=await supabase.rpc('complete_shared_savings_goal',{p_goal_id:goal.id});if(issue)setError(issue.message);else void load()}}/>}</Card>}
        {(goal.status==='target_reached'||goal.status==='completed') && mine>0 && <Card style={s.inner}><Text style={s.subhead}>Return your unused savings · {fmtMoney(mine)}</Text><Field label="Amount to return" value={amounts[`withdraw-${goal.id}`]||''} onChangeText={(value:string)=>setAmounts(current=>({...current,[`withdraw-${goal.id}`]:value}))} keyboardType="decimal-pad" placeholder="₹ amount"/><Button title="Return to my budget" secondary loading={saving===`withdraw-${goal.id}`} onPress={()=>void perform(`withdraw-${goal.id}`,key=>Promise.resolve(supabase.rpc('withdraw_from_shared_savings_goal',{p_goal_id:goal.id,p_amount:Number(amounts[`withdraw-${goal.id}`]),p_idempotency_key:key}).then(({data,error})=>{if(error)throw error;return data})))}/></Card>}
        <Text style={s.subhead}>Goal activity</Text>{events.slice(0,8).map((event)=> <View key={event.id} style={s.event}><Text style={s.eventText}>{eventLabel(event,members)}</Text><Text style={s.eventDate}>{new Date(event.created_at).toLocaleDateString()}</Text></View>)}
      </Card>;
    })}
  </FinancePage>;
}

const s=StyleSheet.create({head:{fontSize:16,fontWeight:'800',color:colors.ink,marginBottom:6},label:{fontSize:12,fontWeight:'700',color:colors.ink,marginTop:8,marginBottom:7},pills:{flexDirection:'row',flexWrap:'wrap',gap:8,marginVertical:9},section:{fontSize:18,fontWeight:'800',color:colors.ink,marginTop:18,marginBottom:8},row:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:10},name:{fontSize:15,fontWeight:'800',color:colors.ink},balance:{fontSize:23,fontWeight:'800',color:colors.green},small:{fontSize:11,color:colors.muted},track:{height:9,backgroundColor:'#E8EFEB',borderRadius:6,overflow:'hidden',marginVertical:10},fill:{height:'100%',backgroundColor:colors.green},subhead:{fontSize:13,fontWeight:'800',color:colors.ink,marginTop:15,marginBottom:7},memberRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:7,borderBottomWidth:1,borderBottomColor:colors.line},memberName:{fontSize:12,fontWeight:'700',color:colors.ink},memberRight:{flexDirection:'row',alignItems:'center',gap:7},memberAmount:{fontSize:12,fontWeight:'800',color:colors.green},inner:{marginTop:12,backgroundColor:'#FAFCFA'},actions:{flexDirection:'row',gap:8,flexWrap:'wrap',alignItems:'center',marginTop:7},event:{flexDirection:'row',justifyContent:'space-between',gap:8,paddingVertical:7,borderTopWidth:1,borderTopColor:colors.line},eventText:{flex:1,fontSize:11,color:colors.ink},eventDate:{fontSize:10,color:colors.muted}});
