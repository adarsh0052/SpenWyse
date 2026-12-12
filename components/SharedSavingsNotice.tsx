import React, { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../services/supabase';

export default function SharedSavingsNotice() {
  const [invite, setInvite] = useState<any>(null); const [count, setCount] = useState(0); const router = useRouter();
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('list_shared_savings_invitations');
    if (error) { setInvite(null); return; }
    const rows = (data || []) as any[]; setInvite(rows[0] || null); setCount(rows.length);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!invite) return null;
  return <Pressable onPress={() => router.push((Platform.OS === 'web' ? '/web/shared-goals' : '/shared-goals') as any)} style={s.notice}>
    <View style={s.icon}><Ionicons name="people-circle-outline" size={20} color="#176B58"/></View>
    <View style={{flex:1}}><Text style={s.title}>{count===1?'Shared savings invitation':`${count} shared savings invitations`}</Text><Text style={s.copy}>{invite.goal_title} · {invite.owner_name} invited you to save together</Text></View><Text style={s.action}>Review →</Text>
  </Pressable>;
}
const s=StyleSheet.create({notice:{flexDirection:'row',alignItems:'center',gap:11,padding:14,marginBottom:12,backgroundColor:'#E8F3ED',borderWidth:1,borderColor:'#D4E8DC',borderRadius:16},icon:{width:38,height:38,borderRadius:13,backgroundColor:'white',alignItems:'center',justifyContent:'center'},title:{fontSize:12,fontWeight:'800',color:'#18302D'},copy:{fontSize:10,color:'#647870',marginTop:3},action:{fontSize:11,fontWeight:'800',color:'#176B58'}});
