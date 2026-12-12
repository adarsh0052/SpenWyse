import React, { useCallback, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { normalizeMoney } from '../services/finance';
import { Button, Card, Copy, ErrorText, Field, FinancePage, LoadingCard, Pill, colors, fmtMoney } from './FinanceUI';

type Member = { user_id: string; display_name: string; email: string; share?: string };
type Invite = { id: string; split_participant_id: string; payer_user_id: string; invited_user_id: string; payer_name: string; expense_title: string; category: string; total_amount: number; share_amount: number; occurred_on: string; status: string };

export default function SplitExpensesScreen() {
  const [rows, setRows] = useState<any[]>([]);
  const [incoming, setIncoming] = useState<Invite[]>([]);
  const [outgoing, setOutgoing] = useState<Invite[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [friends, setFriends] = useState<Member[]>([]);
  const [title, setTitle] = useState('');
  const [total, setTotal] = useState('');
  const [group, setGroup] = useState('');
  const [category, setCategory] = useState('Food');
  const [mode, setMode] = useState<'equal' | 'custom'>('equal');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyInvite, setBusyInvite] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const [participants, expenses, incomingInvites, outgoingInvites, friendList] = await Promise.all([
        supabase.from('split_participants').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('split_expenses').select('id,title,total_amount,paid_by,group_id,occurred_on').eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('shared_expense_invites').select('*').eq('invited_user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('shared_expense_invites').select('*').eq('payer_user_id', user.id).order('created_at', { ascending: false }),
        supabase.rpc('list_spendwise_friends'),
      ]);
      const issue = participants.error || expenses.error || incomingInvites.error || outgoingInvites.error || friendList.error;
      if (issue) throw issue;
      const expenseById = new Map((expenses.data || []).map((item: any) => [item.id, item]));
      setRows((participants.data || []).map((item: any) => ({ ...item, expense: expenseById.get(item.split_expense_id) })).filter((item: any) => item.expense));
      setIncoming((incomingInvites.data || []) as Invite[]);
      setOutgoing((outgoingInvites.data || []) as Invite[]);
      setFriends((friendList.data || []) as Member[]);
    } catch (e: any) {
      setError(e?.message || 'Could not load shared expenses.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const toggleFriend = (friend: Member) => {
    setMembers((current) => current.some((item) => item.user_id === friend.user_id)
      ? current.filter((item) => item.user_id !== friend.user_id)
      : [...current, { ...friend, share: '' }]);
  };

  const createSplit = async () => {
    const amount = Math.round(Number(total) * 100) / 100;
    if (!title.trim() || !Number.isFinite(amount) || amount <= 0) { setError('Enter a description and a positive bill total.'); return; }
    if (!members.length) { setError('Choose at least one friend. Add friends from the Friends page first.'); return; }
    const shares = members.map((member) => mode === 'equal' ? Math.round((amount / (members.length + 1)) * 100) / 100 : Math.round(Number(member.share) * 100) / 100);
    if (shares.some((share) => !Number.isFinite(share) || share <= 0)) { setError('Each member needs a share greater than zero.'); return; }
    const ownerShare = Math.round((amount - shares.reduce((sum, share) => sum + share, 0)) * 100) / 100;
    if (ownerShare < 0) { setError('Member shares cannot add up to more than the bill total.'); return; }
    setSaving(true);
    setError('');
    try {
      const { error: issue } = await supabase.rpc('create_split_expense', {
        p_title: title.trim(), p_total: amount, p_category: category.trim() || 'Others', p_paid_by: 'Me',
        p_occurred_on: new Date().toISOString().slice(0, 10), p_group_name: group.trim() || null,
        p_owner_share: ownerShare,
        p_participants: members.map((member, index) => ({ user_id: member.user_id, name: member.display_name, amount: shares[index], direction: 'owed_to_me' })),
      });
      if (issue) throw issue;
      setTitle(''); setTotal(''); setGroup(''); setMembers([]);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not create the shared expense.');
    } finally {
      setSaving(false);
    }
  };

  const respond = async (invite: Invite, accept: boolean) => {
    setBusyInvite(invite.id); setError('');
    try {
      const { error: issue } = await supabase.rpc('respond_shared_expense_invite', { p_invite_id: invite.id, p_accept: accept });
      if (issue) throw issue;
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not update this invitation.');
    } finally {
      setBusyInvite('');
    }
  };

  const settle = async (row: any) => {
    const remaining = Math.round((normalizeMoney(row.amount_owed) - normalizeMoney(row.amount_paid)) * 100) / 100;
    if (remaining <= 0) return;
    setBusyInvite(row.id); setError('');
    const key = `split-${row.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const { error: issue } = await supabase.rpc('record_split_payment', { p_participant_id: row.id, p_amount: remaining, p_idempotency_key: key });
      if (issue) throw issue;
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not record this payment.');
    } finally {
      setBusyInvite('');
    }
  };

  const receivable = rows.filter((row) => row.direction === 'owed_to_me').reduce((sum, row) => sum + Math.max(0, normalizeMoney(row.amount_owed) - normalizeMoney(row.amount_paid)), 0);
  const payable = rows.filter((row) => row.direction === 'i_owe').reduce((sum, row) => sum + Math.max(0, normalizeMoney(row.amount_owed) - normalizeMoney(row.amount_paid)), 0);
  const outgoingByParticipant = new Map(outgoing.map((invite) => [invite.split_participant_id, invite]));

  return <FinancePage title="Split expenses" subtitle="Share a bill with people who have a SpendWise account." onRefresh={load}>
    <ErrorText>{error}</ErrorText>
    <View style={styles.summary}>
      <Card style={styles.summaryCard}><Text style={styles.over}>OWED TO YOU</Text><Text style={styles.total}>{fmtMoney(receivable)}</Text></Card>
      <Card style={styles.summaryCard}><Text style={styles.over}>YOUR SHARES</Text><Text style={[styles.total, { color: '#A94A40' }]}>{fmtMoney(payable)}</Text></Card>
    </View>

    <View style={styles.columns}>
      <Card style={styles.form}>
        <Text style={styles.head}>Create a shared bill</Text>
        <Copy>You can split only with people who have accepted your SpendWise friend request.</Copy>
        <Text style={styles.label}>Choose friends</Text>
        {friends.length === 0 ? <Copy>Add and accept friends on the Friends page before creating a shared bill.</Copy> : <View style={styles.friendList}>{friends.map((friend) => {
          const chosen = members.some((item) => item.user_id === friend.user_id);
          return <Pressable key={friend.user_id} onPress={() => toggleFriend(friend)} style={[styles.friendOption, chosen && styles.friendChosen]}><View style={{ flex: 1 }}><Text style={styles.memberName}>{friend.display_name}</Text><Copy>{friend.email}</Copy></View><Text style={styles.findText}>{chosen ? 'Added' : 'Add'}</Text></Pressable>;
        })}</View>}
        {members.length > 0 && <View style={styles.members}>{members.map((member) => <View key={member.user_id} style={styles.member}>
          <View style={{ flex: 1 }}><Text style={styles.memberName}>{member.display_name}</Text><Copy>SpendWise friend</Copy></View>
          {mode === 'custom' && <TextInput value={member.share} onChangeText={(share) => setMembers((current) => current.map((item) => item.user_id === member.user_id ? { ...item, share } : item))} keyboardType="decimal-pad" placeholder="Share ₹" style={styles.shareInput}/>}
          <Pressable accessibilityLabel={`Remove ${member.display_name}`} onPress={() => setMembers((current) => current.filter((item) => item.user_id !== member.user_id))}><Text style={styles.remove}>Remove</Text></Pressable>
        </View>)}</View>}
        <Field label="Bill description" value={title} onChangeText={setTitle} placeholder="Dinner, groceries, trip…"/>
        <Field label="Bill total" value={total} onChangeText={setTotal} keyboardType="decimal-pad" placeholder="₹ amount"/>
        <Field label="Category" value={category} onChangeText={setCategory} placeholder="Food"/>
        <Field label="Group or trip (optional)" value={group} onChangeText={setGroup} placeholder="Weekend trip"/>
        <Text style={styles.label}>How should it be split?</Text>
        <View style={styles.modeRow}>
          <Pressable onPress={() => setMode('equal')}><Pill tone={mode === 'equal' ? 'green' : 'gold'}>EQUAL</Pill></Pressable>
          <Pressable onPress={() => setMode('custom')}><Pill tone={mode === 'custom' ? 'green' : 'gold'}>CUSTOM SHARES</Pill></Pressable>
        </View>
        <Copy style={{ marginBottom: 10 }}>You paid the bill. Your share is the remainder; each selected member receives an in-app invitation.</Copy>
        <Button title="Split bill and notify members" loading={saving} onPress={() => void createSplit()}/>
      </Card>

      <View style={styles.activity}>
        <Text style={styles.section}>Shared expense notifications</Text>
        {loading ? <LoadingCard/> : incoming.length === 0 ? <Card><Copy>No shared bill invitations yet.</Copy></Card> : incoming.map((invite) => <Card key={invite.id}>
          <View style={styles.cardTop}><View style={{ flex: 1 }}><Text style={styles.name}>{invite.payer_name} shared a bill</Text><Copy>{invite.expense_title} · {new Date(`${invite.occurred_on}T12:00:00`).toLocaleDateString()}</Copy></View><Pill tone={invite.status === 'declined' ? 'red' : invite.status === 'pending' ? 'gold' : 'green'}>{invite.status.replace('_', ' ').toUpperCase()}</Pill></View>
          <Text style={styles.amount}>{fmtMoney(normalizeMoney(invite.share_amount))}<Text style={styles.muted}> of {fmtMoney(normalizeMoney(invite.total_amount))}</Text></Text>
          {invite.status === 'pending' ? <><Copy>Your share will be added to your expenses and budget if you accept.</Copy><View style={styles.actions}><Button title={busyInvite === invite.id ? 'Saving…' : 'Accept and add expense'} loading={busyInvite === invite.id} onPress={() => void respond(invite, true)}/><Button title="Decline" secondary onPress={() => void respond(invite, false)}/></View></> : invite.status === 'accepted' ? <Copy>This share is included in your spending and budget. Record payment below when you pay it.</Copy> : invite.status === 'payment_reported' ? <Copy>You marked this share paid. The bill payer will confirm receipt.</Copy> : invite.status === 'settled' ? <Copy>This shared expense is settled.</Copy> : <Copy>You declined this shared expense.</Copy>}
        </Card>)}
      </View>
    </View>

    <Text style={styles.section}>Your split balances</Text>
    {loading ? <LoadingCard/> : rows.length === 0 ? <Card><Copy>No shared expenses yet.</Copy></Card> : rows.map((row) => {
      const invite = row.shared_invitation_id ? incoming.find((item) => item.id === row.shared_invitation_id) : outgoingByParticipant.get(row.id);
      const remaining = Math.max(0, normalizeMoney(row.amount_owed) - normalizeMoney(row.amount_paid));
      const incomingRow = row.direction === 'owed_to_me';
      const reported = invite?.status === 'payment_reported';
      const pending = invite?.status === 'pending';
      const canSettle = remaining > 0 && (!pending && (!incomingRow || invite?.status === 'accepted' || !invite));
      return <Card key={row.id}>
        <View style={styles.cardTop}><View style={{ flex: 1 }}><Text style={styles.name}>{row.participant_name} · {row.expense?.title}</Text><Copy>{row.expense?.paid_by} paid · bill total {fmtMoney(normalizeMoney(row.expense?.total_amount))}</Copy></View><Pill tone={incomingRow ? 'green' : 'gold'}>{incomingRow ? 'OWED TO YOU' : 'YOU OWE'}</Pill></View>
        <View style={[styles.cardTop, { marginTop: 14 }]}><Text style={styles.amount}>{fmtMoney(remaining)} outstanding</Text>{reported ? <Pill tone="gold">PAYMENT REPORTED</Pill> : remaining <= 0 ? <Pill>SETTLED</Pill> : pending ? <Pill tone="gold">INVITATION PENDING</Pill> : invite?.status === 'declined' ? <Pill tone="red">DECLINED</Pill> : invite?.status === 'accepted' ? <Pill>ACCEPTED</Pill> : null}</View>
        {canSettle && <View style={styles.actions}><Button title={busyInvite === row.id ? 'Saving…' : incomingRow ? (reported ? 'Confirm payment received' : 'Record payment received') : 'Mark my share paid'} loading={busyInvite === row.id} onPress={() => void settle(row)}/>{remaining > 0 && <Pressable onPress={() => void Share.share({ message: `A reminder about ${row.expense?.title}: ${fmtMoney(remaining)} is outstanding.` })}><Text style={styles.remind}>Send reminder</Text></Pressable>}</View>}
        {invite?.status === 'payment_reported' && incomingRow && <Copy>The member marked this payment paid. Confirm it once the money arrives.</Copy>}
      </Card>;
    })}
    {outgoing.some((invite) => invite.status === 'pending' || invite.status === 'declined') && <><Text style={styles.section}>Invitations you sent</Text>{outgoing.filter((invite) => invite.status === 'pending' || invite.status === 'declined').map((invite) => <Card key={invite.id}><View style={styles.cardTop}><View style={{ flex: 1 }}><Text style={styles.name}>{invite.expense_title}</Text><Copy>{fmtMoney(normalizeMoney(invite.share_amount))} · sent to a registered member</Copy></View><Pill tone={invite.status === 'declined' ? 'red' : 'gold'}>{invite.status.toUpperCase()}</Pill></View></Card>)}</>}
  </FinancePage>;
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', gap: 12, marginBottom: 6 }, summaryCard: { flex: 1, minWidth: 0 }, over: { fontSize: 10, fontWeight: '800', letterSpacing: 1, color: colors.muted }, total: { fontSize: 24, fontWeight: '800', color: colors.green, marginTop: 8 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }, form: { flexGrow: 1, flexBasis: 360, minWidth: 300 }, activity: { flexGrow: 1.2, flexBasis: 380, minWidth: 300 }, head: { fontSize: 17, fontWeight: '800', color: colors.ink, marginBottom: 6 }, section: { fontSize: 19, fontWeight: '800', color: colors.ink, marginTop: 22, marginBottom: 10 }, label: { fontSize: 12, fontWeight: '700', color: colors.ink, marginTop: 12, marginBottom: 6 },
  friendList: { gap: 7, marginTop: 6, marginBottom: 10 }, friendOption: { minHeight: 54, borderWidth: 1, borderColor: colors.line, borderRadius: 11, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }, friendChosen: { borderColor: colors.green, backgroundColor: '#E8F2EC' }, findText: { color: colors.green, fontWeight: '800', fontSize: 12 }, members: { borderTopWidth: 1, borderTopColor: colors.line, marginBottom: 10 }, member: { minHeight: 58, borderBottomWidth: 1, borderBottomColor: colors.line, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }, memberName: { color: colors.ink, fontWeight: '800', fontSize: 13 }, shareInput: { width: 100, height: 40, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 10, color: colors.ink }, remove: { color: '#AD453B', fontSize: 11, fontWeight: '700' }, modeRow: { flexDirection: 'row', gap: 9, marginVertical: 8 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, name: { fontSize: 14, color: colors.ink, fontWeight: '800' }, amount: { fontSize: 18, color: colors.ink, fontWeight: '800', marginVertical: 10 }, muted: { fontSize: 12, color: colors.muted, fontWeight: '500' }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 9, marginTop: 8 }, remind: { color: colors.green, fontWeight: '800', fontSize: 12 },
});
