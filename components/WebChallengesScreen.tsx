import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { Button, Card, Copy, ErrorText, Field, FinancePage, LoadingCard, Pill, colors, fmtMoney } from './FinanceUI';

type Friend = { user_id: string; display_name: string; email: string };
export default function WebChallengesScreen() {
  const [items, setItems] = useState<any[]>([]); const [members, setMembers] = useState<Record<string, any[]>>({}); const [team, setTeam] = useState<Record<string, any>>({});
  const [friends, setFriends] = useState<Friend[]>([]); const [selected, setSelected] = useState<string[]>([]); const [userId, setUserId] = useState('');
  const [type, setType] = useState('under_budget'); const [title, setTitle] = useState('7 days on plan'); const [category, setCategory] = useState('Food'); const [target, setTarget] = useState('1000'); const [duration, setDuration] = useState('7');
  const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data: { user } } = await supabase.auth.getUser(); if (!user) return; setUserId(user.id);
      const [c, f] = await Promise.all([supabase.from('money_challenges').select('*').in('status', ['active', 'paused']).order('created_at', { ascending: false }), supabase.rpc('list_spendwise_friends')]);
      if (c.error) throw c.error; if (f.error) throw f.error;
      const rows = c.data || []; const ids = rows.map((row: any) => row.id);
      const m = ids.length ? await supabase.from('challenge_members').select('challenge_id,user_id,display_name,role').in('challenge_id', ids) : { data: [], error: null };
      if (m.error) throw m.error;
      const grouped: Record<string, any[]> = {}; for (const row of m.data || []) (grouped[row.challenge_id] ||= []).push(row);
      const metrics = await Promise.all(rows.map(async (row: any) => { const result = await supabase.rpc('challenge_team_progress', { p_challenge_id: row.id }); if (result.error) throw result.error; return [row.id, result.data] as const; }));
      const progress: Record<string, any> = {}; for (const [id, value] of metrics) progress[id] = value;
      setItems(rows); setMembers(grouped); setTeam(progress); setFriends((f.data || []) as Friend[]);
    } catch (e: any) { setError(e?.message || 'Could not load challenges.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const create = async () => {
    const days = Math.max(1, Math.min(90, Number(duration) || 7)); const amount = Number(target);
    if (type !== 'under_budget' && (!Number.isFinite(amount) || amount <= 0)) { setError('Enter a positive challenge target.'); return; }
    setSaving(true); setError('');
    try {
      const start = new Date(); const end = new Date(start); end.setDate(end.getDate() + days - 1);
      const { error: issue } = await supabase.rpc('create_collaborative_challenge', { p_title: title.trim(), p_type: type, p_category: type === 'category_cap' ? category : null, p_target: type === 'under_budget' ? 0 : amount, p_starts: start.toISOString().slice(0, 10), p_ends: end.toISOString().slice(0, 10), p_friend_ids: selected });
      if (issue) throw issue; setSelected([]); await load();
    } catch (e: any) { setError(e?.message || 'Could not start challenge.'); }
    finally { setSaving(false); }
  };
  const money = (value: unknown) => fmtMoney(Number(value) || 0);
  return <FinancePage title="Challenges" subtitle="Build a habit together. Invite friends and follow your shared progress without sharing transaction details.">
    <ErrorText>{error}</ErrorText>
    <View style={s.columns}>
      <View style={s.left}>
        <Card><Text style={s.head}>Create a challenge</Text><Text style={s.label}>Challenge type</Text>
          <View style={s.types}>{[['under_budget', 'Stay on plan'], ['category_cap', 'Category limit'], ['save_amount', 'Save a target']].map(([id, label]) => <Pressable key={id} onPress={() => { setType(id); setTitle(id === 'under_budget' ? '7 days on plan' : id === 'category_cap' ? 'Stay within my category limit' : 'Build my savings habit'); }}><Pill tone={type === id ? 'green' : 'gold'}>{label}</Pill></Pressable>)}</View>
          <Field label="Name" value={title} onChangeText={setTitle} placeholder="Challenge name" />{type === 'category_cap' ? <Field label="Category" value={category} onChangeText={setCategory} /> : null}{type !== 'under_budget' ? <Field label={type === 'save_amount' ? 'Savings target' : 'Spending cap'} value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="₹ amount" /> : null}<Field label="Duration (1–90 days)" value={duration} onChangeText={setDuration} keyboardType="number-pad" />
          <Text style={s.label}>Invite friends</Text>{friends.length === 0 ? <Copy>Add friends from the Friends page first.</Copy> : <View style={s.friendGrid}>{friends.map((friend) => <Pressable key={friend.user_id} onPress={() => toggle(friend.user_id)} style={[s.friend, selected.includes(friend.user_id) && s.friendSelected]}><Text style={s.friendName}>{friend.display_name}</Text><Text style={s.friendEmail}>{friend.email}</Text><Text style={s.friendPick}>{selected.includes(friend.user_id) ? 'Selected' : 'Add to challenge'}</Text></Pressable>)}</View>}
          <Button title={selected.length ? `Create group challenge · ${selected.length} selected` : 'Create solo challenge'} loading={saving} onPress={() => void create()} />
        </Card>
      </View>
      <View style={s.right}><Text style={s.section}>Active challenges</Text>{loading ? <LoadingCard /> : items.length === 0 ? <Card><Copy>No active challenges yet. Create one and invite friends.</Copy></Card> : items.map((item) => {
        const people = members[item.id] || []; const data = team[item.id] || { value: 0, goal: 0, unit: 'progress' }; const ratio = Math.min(100, Math.round((Number(data.value) / Math.max(1, Number(data.goal))) * 100)); const isOwner = item.user_id === userId;
        return <Card key={item.id} style={s.challengeCard}><View style={s.cardHead}><View style={{ flex: 1 }}><Text style={s.challengeTitle}>{item.title}</Text><Copy>{item.starts_on} to {item.ends_on}</Copy></View><Pill tone={item.status === 'active' ? 'green' : 'gold'}>{item.status.toUpperCase()}</Pill></View>
          <Text style={s.teamNames}>{people.length > 1 ? `Team · ${people.map((person) => person.display_name).join(' · ')}` : 'Solo challenge'}</Text>
          <View style={s.metricRow}><Text style={s.metricLabel}>Shared progress</Text><Text style={s.metricValue}>{data.unit === 'member-days on plan' ? `${Number(data.value)} / ${Number(data.goal)} ${data.unit}` : `${money(data.value)} / ${money(data.goal)} ${data.unit}`}</Text></View><View style={s.track}><View style={[s.fill, { width: `${ratio}%` }]} /></View>
          <Text style={s.privateNote}>Progress is aggregated for the team. Personal transaction records stay private.</Text>
          {isOwner ? <View style={s.actions}>{item.status === 'active' ? <Pressable onPress={async () => { await supabase.from('money_challenges').update({ status: 'paused' }).eq('id', item.id); void load(); }}><Text style={s.action}>Pause</Text></Pressable> : <Pressable onPress={async () => { await supabase.from('money_challenges').update({ status: 'active' }).eq('id', item.id); void load(); }}><Text style={s.action}>Resume</Text></Pressable>}<Pressable onPress={async () => { await supabase.from('money_challenges').update({ status: 'completed' }).eq('id', item.id); void load(); }}><Text style={s.action}>Finish</Text></Pressable></View> : <Text style={s.memberBadge}>You’re participating</Text>}
        </Card>;
      })}</View>
    </View>
  </FinancePage>;
}

const s = StyleSheet.create({ columns: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 18 }, left: { flexGrow: 1, flexBasis: 370, minWidth: 320 }, right: { flexGrow: 1.4, flexBasis: 480, minWidth: 340 }, head: { fontSize: 17, fontWeight: '800', color: colors.ink, marginBottom: 12 }, label: { fontSize: 12, fontWeight: '700', color: colors.ink, marginTop: 12, marginBottom: 8 }, types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, friendGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }, friend: { minWidth: 150, flexGrow: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 11, backgroundColor: '#FAFCFA' }, friendSelected: { borderColor: colors.green, backgroundColor: '#E8F2EC' }, friendName: { fontSize: 13, fontWeight: '800', color: colors.ink }, friendEmail: { fontSize: 10, color: colors.muted, marginTop: 4 }, friendPick: { fontSize: 10, color: colors.green, fontWeight: '800', marginTop: 9 }, section: { fontSize: 19, fontWeight: '800', color: colors.ink, marginBottom: 10, marginTop: 4 }, challengeCard: { marginBottom: 12 }, cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, challengeTitle: { fontSize: 16, fontWeight: '800', color: colors.ink, marginBottom: 4 }, teamNames: { fontSize: 12, color: colors.green, fontWeight: '700', marginTop: 13 }, metricRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 17 }, metricLabel: { fontSize: 11, fontWeight: '800', color: colors.muted }, metricValue: { fontSize: 12, fontWeight: '800', color: colors.ink, textAlign: 'right' }, track: { height: 9, borderRadius: 5, overflow: 'hidden', backgroundColor: '#E8EFEB', marginTop: 8 }, fill: { height: '100%', backgroundColor: colors.green }, privateNote: { fontSize: 10, color: colors.muted, marginTop: 10 }, actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 18, marginTop: 14 }, action: { fontSize: 12, color: colors.green, fontWeight: '800' }, memberBadge: { alignSelf: 'flex-start', marginTop: 14, fontSize: 11, color: colors.green, fontWeight: '800' } });
