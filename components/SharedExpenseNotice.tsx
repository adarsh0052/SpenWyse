import React, { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../services/supabase';

export default function SharedExpenseNotice() {
  const [invite, setInvite] = useState<any>(null);
  const [count, setCount] = useState(0);
  const router = useRouter();
  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data, count: total } = await supabase.from('shared_expense_invites')
      .select('id,payer_name,expense_title,share_amount', { count: 'exact' })
      .eq('invited_user_id', user.id).eq('status', 'pending')
      .order('created_at', { ascending: false }).limit(1);
    setInvite(data?.[0] || null);
    setCount(total || 0);
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!invite) return null;
  return <Pressable onPress={() => router.push((Platform.OS === 'web' ? '/web/splits' : '/splits') as any)} style={styles.notice}>
    <View style={styles.icon}><Ionicons name="people-outline" size={19} color="#176B58"/></View>
    <View style={{ flex: 1 }}>
      <Text style={styles.title}>{count === 1 ? 'Shared expense invitation' : `${count} shared expense invitations`}</Text>
      <Text style={styles.copy}>{invite.payer_name} · {invite.expense_title} · ₹{Number(invite.share_amount).toLocaleString('en-IN')}</Text>
    </View>
    <Text style={styles.action}>Review →</Text>
  </Pressable>;
}

const styles = StyleSheet.create({ notice: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 14, marginBottom: 14, backgroundColor: '#E8F3ED', borderWidth: 1, borderColor: '#D4E8DC', borderRadius: 16 }, icon: { width: 38, height: 38, borderRadius: 13, backgroundColor: 'white', alignItems: 'center', justifyContent: 'center' }, title: { fontSize: 12, fontWeight: '800', color: '#18302D' }, copy: { fontSize: 10, color: '#647870', marginTop: 3 }, action: { color: '#176B58', fontSize: 11, fontWeight: '800' } });
