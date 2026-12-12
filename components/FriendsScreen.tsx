import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { Button, Card, Copy, ErrorText, FinancePage, LoadingCard, colors } from './FinanceUI';

type Friend = { user_id: string; display_name: string; email: string };
type Request = { id: string; other_user_id: string; display_name: string; email: string; direction: 'incoming' | 'outgoing' };

export default function FriendsScreen() {
  const [friends, setFriends] = useState<Friend[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [f, r] = await Promise.all([supabase.rpc('list_spendwise_friends'), supabase.rpc('list_friend_requests')]);
      if (f.error) throw f.error; if (r.error) throw r.error;
      setFriends((f.data || []) as Friend[]); setRequests((r.data || []) as Request[]);
    } catch (e: any) { setError(e?.message || 'Could not load friends.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const send = async () => {
    setBusy('send'); setError('');
    try { const { error: issue } = await supabase.rpc('send_friend_request_by_email', { p_email: email.trim() }); if (issue) throw issue; setEmail(''); await load(); }
    catch (e: any) { setError(e?.message || 'Could not send friend request.'); }
    finally { setBusy(''); }
  };
  const respond = async (request: Request, accept: boolean) => {
    setBusy(request.id); setError('');
    try { const { error: issue } = await supabase.rpc('respond_friend_request', { p_request_id: request.id, p_accept: accept }); if (issue) throw issue; await load(); }
    catch (e: any) { setError(e?.message || 'Could not update friend request.'); }
    finally { setBusy(''); }
  };
  return <FinancePage title="Friends" subtitle="Add SpendWise members by email. Only accepted friends can join your shared bills and challenges." onRefresh={load}>
    <ErrorText>{error}</ErrorText>
    <Card><Text style={s.heading}>Add a friend</Text><Copy>Enter the email address on their SpendWise account. They must accept before you can share expenses or challenges.</Copy>
      <View style={s.lookup}><TextInput value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="name@example.com" style={s.input}/><Button title={busy === 'send' ? 'Sending…' : 'Send request'} loading={busy === 'send'} onPress={() => void send()}/></View>
    </Card>
    <Text style={s.section}>Friend requests</Text>
    {loading ? <LoadingCard/> : requests.length === 0 ? <Card><Copy>No pending friend requests.</Copy></Card> : requests.map((request) => <Card key={request.id}><View style={s.row}><View style={{ flex: 1 }}><Text style={s.name}>{request.display_name}</Text><Copy>{request.email} · {request.direction === 'incoming' ? 'sent you a request' : 'request sent'}</Copy></View>{request.direction === 'incoming' ? <View style={s.actions}><Pressable disabled={!!busy} onPress={() => void respond(request, false)}><Text style={s.decline}>Decline</Text></Pressable><Pressable disabled={!!busy} onPress={() => void respond(request, true)}><Text style={s.accept}>Accept</Text></Pressable></View> : null}</View></Card>)}
    <Text style={s.section}>Your friends</Text>
    {loading ? <LoadingCard/> : friends.length === 0 ? <Card><Copy>Accepted friends will appear here. You can split bills and join challenges with them.</Copy></Card> : friends.map((friend) => <Card key={friend.user_id}><View style={s.row}><Text style={s.name}>{friend.display_name}</Text><Copy>{friend.email}</Copy></View></Card>)}
  </FinancePage>;
}

const s = StyleSheet.create({ heading: { fontSize: 16, fontWeight: '800', color: colors.ink, marginBottom: 6 }, lookup: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, flexWrap: 'wrap' }, input: { flex: 1, minWidth: 210, height: 44, borderWidth: 1, borderColor: colors.line, borderRadius: 11, paddingHorizontal: 12, color: colors.ink, backgroundColor: '#FBFCFA' }, section: { fontSize: 18, fontWeight: '800', color: colors.ink, marginTop: 22, marginBottom: 10 }, row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, name: { color: colors.ink, fontWeight: '800', fontSize: 14 }, actions: { flexDirection: 'row', alignItems: 'center', gap: 14 }, accept: { color: colors.green, fontWeight: '800' }, decline: { color: '#AD453B', fontWeight: '700' } });
