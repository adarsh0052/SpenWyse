import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { refreshBudgetOverview } from '../services/budgetRepository';
import { normalizeMoney } from '../services/finance';
import { Button, Card, Copy, ErrorText, Field, FinancePage, LoadingCard, Pill, colors, fmtMoney } from './FinanceUI';

type Friend = { user_id: string; display_name: string; email: string };
export default function ChallengesScreen() {
  const [items, setItems] = useState<any[]>([]); const [members, setMembers] = useState<Record<string, any[]>>({});
  const [teamProgress, setTeamProgress] = useState<Record<string, any>>({});
  const [currentUserId, setCurrentUserId] = useState('');
  const [days, setDays] = useState<any[]>([]); const [checkins, setCheckins] = useState<any[]>([]); const [expenses, setExpenses] = useState<any[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]); const [selected, setSelected] = useState<string[]>([]);
  const [type, setType] = useState('under_budget'); const [title, setTitle] = useState('7 days on plan'); const [category, setCategory] = useState('Food'); const [target, setTarget] = useState('1000'); const [duration, setDuration] = useState('7');
  const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const overview = await refreshBudgetOverview(); const { data: { user } } = await supabase.auth.getUser(); if (!user) return; setCurrentUserId(user.id);
      const [c, e, f] = await Promise.all([
        supabase.from('money_challenges').select('*').in('status', ['active', 'paused']).order('created_at', { ascending: false }),
        supabase.from('expenses').select('amount,category,expense_day,expense_date').eq('user_id', user.id),
        supabase.rpc('list_spendwise_friends'),
      ]);
      if (c.error) throw c.error; if (e.error) throw e.error; if (f.error) throw f.error;
      const rows = c.data || []; const ids = rows.map((row: any) => row.id);
      const m = ids.length ? await supabase.from('challenge_members').select('challenge_id,user_id,display_name,role').in('challenge_id', ids) : { data: [], error: null };
      if (m.error) throw m.error;
      const grouped: Record<string, any[]> = {}; for (const row of m.data || []) (grouped[row.challenge_id] ||= []).push(row);
      const teams = await Promise.all(rows.map(async (row: any) => {
        const result = await supabase.rpc('challenge_team_progress', { p_challenge_id: row.id });
        if (result.error) throw result.error;
        return [row.id, result.data] as const;
      }));
      const teamMap: Record<string, any> = {}; for (const [id, value] of teams) teamMap[id] = value;
      setItems(rows); setMembers(grouped); setExpenses(e.data || []); setFriends((f.data || []) as Friend[]); setDays(overview.days || []); setCheckins(overview.checkins || []);
      setTeamProgress(teamMap);
    } catch (e: any) { setError(e?.message || 'Could not load challenges.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  const create = async () => {
    const period = Math.max(1, Math.min(90, Number(duration) || 7)); const goal = Number(target);
    if (type !== 'under_budget' && (!Number.isFinite(goal) || goal <= 0)) { setError('Enter a positive category cap or savings target.'); return; }
    setSaving(true); setError('');
    try {
      const starts = new Date(); const end = new Date(starts); end.setDate(end.getDate() + period - 1);
      const { error: issue } = await supabase.rpc('create_collaborative_challenge', {
        p_title: title.trim() || `SpendWise ${type.replace('_', ' ')} challenge`, p_type: type, p_category: type === 'category_cap' ? category : null,
        p_target: type === 'under_budget' ? 0 : goal, p_starts: starts.toISOString().slice(0, 10), p_ends: end.toISOString().slice(0, 10), p_friend_ids: selected,
      });
      if (issue) throw issue; setSelected([]); await load();
    } catch (e: any) { setError(e?.message || 'Could not start challenge.'); }
    finally { setSaving(false); }
  };
  const progress = (item: any) => {
    const start = item.starts_on; const end = item.ends_on;
    const spent = expenses.filter((e) => e.category === item.category && (e.expense_day || e.expense_date || '').slice(0, 10) >= start && (e.expense_day || e.expense_date || '').slice(0, 10) <= end).reduce((n, e) => n + normalizeMoney(e.amount), 0);
    if (item.challenge_type === 'category_cap') return { ratio: Math.min(1, spent / Math.max(Number(item.target_amount), 1)), label: `${fmtMoney(spent)} of ${fmtMoney(Number(item.target_amount))}` };
    if (item.challenge_type === 'save_amount') { const saved = checkins.filter((c) => c.checkin_date >= start && c.checkin_date <= end).reduce((n, c) => n + normalizeMoney(c.saved_amount), 0); return { ratio: Math.min(1, saved / Math.max(Number(item.target_amount), 1)), label: `${fmtMoney(saved)} of ${fmtMoney(Number(item.target_amount))}` }; }
    const good = days.filter((d) => d.day_date >= start && d.day_date <= end && d.status === 'on_track').length; const totalDays = Math.max(1, Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 86400000) + 1);
    return { ratio: Math.min(1, good / totalDays), label: `${good} of ${totalDays} days on plan` };
  };
  return <FinancePage title="Challenges" subtitle="Set a goal and invite your SpendWise friends to work toward it together." onRefresh={load}>
    <ErrorText>{error}</ErrorText>
    <Card><Text style={s.head}>Start a challenge</Text><View style={s.options}>{[['under_budget', 'Stay on plan'], ['category_cap', 'Category limit'], ['save_amount', 'Save a target']].map(([id, label]) => <Pressable key={id} onPress={() => { setType(id); setTitle(id === 'under_budget' ? '7 days on plan' : id === 'category_cap' ? 'Stay within my category limit' : 'Build my savings habit'); }}><Pill tone={type === id ? 'green' : 'gold'}>{label}</Pill></Pressable>)}</View>
      <Field label="Challenge name" value={title} onChangeText={setTitle} placeholder="Give your challenge a name" />{type === 'category_cap' ? <Field label="Category" value={category} onChangeText={setCategory} /> : null}{type !== 'under_budget' ? <Field label={type === 'save_amount' ? 'Savings target' : 'Spending cap'} value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="₹ amount" /> : null}<Field label="Duration in days (1–90)" value={duration} onChangeText={setDuration} keyboardType="number-pad" />
      <Text style={s.label}>Invite friends (optional)</Text>{friends.length === 0 ? <Copy>Add friends first to make this a group challenge.</Copy> : <View style={s.options}>{friends.map((friend) => <Pressable key={friend.user_id} onPress={() => toggle(friend.user_id)}><Pill tone={selected.includes(friend.user_id) ? 'green' : 'gold'}>{selected.includes(friend.user_id) ? '✓ ' : ''}{friend.display_name}</Pill></Pressable>)}</View>}
      <Button title={selected.length ? `Start with ${selected.length} friend${selected.length === 1 ? '' : 's'}` : 'Start solo challenge'} loading={saving} onPress={() => void create()} />
    </Card>
    <Text style={s.section}>Your challenges</Text>
    {loading ? <LoadingCard /> : items.length === 0 ? <Card><Copy>No active challenges yet. Start one and invite friends to join.</Copy></Card> : items.map((item) => { const p = progress(item); const team = members[item.id] || []; const isOwner = item.user_id === currentUserId; const shared = teamProgress[item.id];
      return <Card key={item.id}><View style={s.row}><Text style={s.name}>{item.title}</Text><Pill tone={item.status === 'active' ? 'green' : 'gold'}>{item.status.toUpperCase()}</Pill></View><Copy style={{ marginTop: 6 }}>{item.starts_on} to {item.ends_on}</Copy>
        {team.length > 1 ? <Copy style={{ marginTop: 7 }}>Together with {team.filter((m) => m.role !== 'owner').map((m) => m.display_name).join(', ')}</Copy> : <Copy style={{ marginTop: 7 }}>Solo challenge</Copy>}
        {team.length > 1 && shared ? <><Text style={s.progressLabel}>Team progress · {shared.unit === 'member-days on plan' ? `${Number(shared.value)} of ${Number(shared.goal)} ${shared.unit}` : `${fmtMoney(Number(shared.value))} of ${fmtMoney(Number(shared.goal))} ${shared.unit}`}</Text><View style={s.track}><View style={[s.fill, { width: `${Math.min(100, Math.round(Number(shared.value) / Math.max(1, Number(shared.goal)) * 100))}%` }]} /></View></> : null}
        <Text style={s.progressLabel}>Your progress · {p.label}</Text><View style={s.track}><View style={[s.fill, { width: `${Math.round(p.ratio * 100)}%` }]} /></View>
        {isOwner ? <View style={s.actions}>{item.status === 'active' ? <Pressable onPress={async () => { await supabase.from('money_challenges').update({ status: 'paused' }).eq('id', item.id); void load(); }}><Text style={s.action}>Pause</Text></Pressable> : <Pressable onPress={async () => { await supabase.from('money_challenges').update({ status: 'active' }).eq('id', item.id); void load(); }}><Text style={s.action}>Resume</Text></Pressable>}<Pressable onPress={async () => { await supabase.from('money_challenges').update({ status: 'completed' }).eq('id', item.id); void load(); }}><Text style={s.action}>Finish</Text></Pressable></View> : null}
      </Card>;
    })}
  </FinancePage>;
}

const s = StyleSheet.create({ head: { fontSize: 15, fontWeight: '800', color: colors.ink, marginBottom: 11 }, options: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 12 }, label: { fontSize: 12, fontWeight: '700', color: colors.ink, marginTop: 12, marginBottom: 7 }, section: { fontSize: 18, fontWeight: '800', color: colors.ink, marginVertical: 12 }, row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, name: { fontSize: 14, fontWeight: '800', color: colors.ink, flex: 1 }, progressLabel: { fontSize: 12, fontWeight: '700', color: colors.ink, marginTop: 16 }, track: { height: 8, backgroundColor: '#E9EFEB', borderRadius: 5, overflow: 'hidden', marginTop: 8 }, fill: { height: '100%', backgroundColor: '#2C8066' }, actions: { flexDirection: 'row', gap: 18, justifyContent: 'flex-end', marginTop: 12 }, action: { fontSize: 12, fontWeight: '800', color: colors.green } });
