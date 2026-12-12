import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../services/supabase';
import { normalizeMoney } from '../../services/finance';
import { refreshBudgetOverview } from '../../services/budgetRepository';

const money=(value:number)=>`₹${Math.round(value).toLocaleString('en-IN')}`;
export default function WebProfile(){
 const [profile,setProfile]=useState<any>(null);const [user,setUser]=useState<any>(null);const [error,setError]=useState('');const [loading,setLoading]=useState(true);const [signingOut,setSigningOut]=useState(false);const router=useRouter();
 const load=useCallback(async()=>{setLoading(true);setError('');try{const overview=await refreshBudgetOverview();const {data:{user:authUser},error:authError}=await supabase.auth.getUser();if(authError)throw authError;setUser(authUser);setProfile(overview.profile)}catch(e:any){setError(e?.message||'Could not load account details')}finally{setLoading(false)}},[]);
 useFocusEffect(useCallback(()=>{void load()},[load]));
 const signOut=async()=>{setSigningOut(true);const {error:e}=await supabase.auth.signOut();if(e){setError(e.message);setSigningOut(false);return}router.replace('/login' as any)};
 const name=profile?.full_name||user?.user_metadata?.full_name||'SpendWise user';const initials=name.split(/\s+/).map((part:string)=>part[0]).join('').slice(0,2).toUpperCase();
 return <ScrollView style={s.scroll} contentContainerStyle={s.content}>
   <Text style={s.title}>Account</Text>
   {error?<Pressable onPress={()=>void load()} style={s.error}><Text style={s.errorText}>{error} · Retry</Text></Pressable>:null}
   {loading?<ActivityIndicator color="#176B58" style={{margin:48}}/>:<>
    <View style={s.identity}><View style={s.avatar}><Text style={s.initials}>{initials}</Text></View><View style={{flex:1}}><Text style={s.name}>{name}</Text><Text style={s.email}>{profile?.email||user?.email||''}</Text></View><View style={s.signedIn}><View style={s.dot}/><Text style={s.signedInText}>Signed in</Text></View></View>
    <Text style={s.section}>Financial overview</Text>
    <View style={s.stats}><View style={s.stat}><Text style={s.label}>MONTHLY INCOME</Text><Text style={s.value}>{money(normalizeMoney(profile?.monthly_income))}</Text></View><View style={s.stat}><Text style={s.label}>SPENT THIS MONTH</Text><Text style={s.value}>{money(normalizeMoney(profile?.current_month_spent))}</Text></View></View>
    <Text style={s.section}>Account & privacy</Text>
    <View style={s.panel}><View style={s.row}><View style={s.icon}><Ionicons name="mail-outline" size={18} color="#176B58"/></View><View style={{flex:1}}><Text style={s.rowTitle}>Email address</Text><Text style={s.rowNote}>Used to sign in to your account</Text></View><Text style={s.rowValue}>{profile?.email||user?.email||'—'}</Text></View><View style={s.row}><View style={s.icon}><Ionicons name="lock-closed-outline" size={18} color="#176B58"/></View><View style={{flex:1}}><Text style={s.rowTitle}>Financial data</Text><Text style={s.rowNote}>Stored in your private SpendWise account</Text></View><Ionicons name="shield-checkmark-outline" size={18} color="#176B58"/></View></View>
    <Pressable disabled={signingOut} onPress={()=>void signOut()} style={s.signOut}><Ionicons name="log-out-outline" size={18} color="#A5453D"/><Text style={s.signOutText}>{signingOut?'Signing out…':'Sign out'}</Text></Pressable>
   </>}
 </ScrollView>
}
const s=StyleSheet.create({scroll:{flex:1,backgroundColor:'#F4F7F4'},content:{padding:32,maxWidth:1120,width:'100%',alignSelf:'center'},title:{fontSize:27,fontWeight:'800',color:'#18302D',marginBottom:20},error:{backgroundColor:'#FCECE9',padding:12,borderRadius:12},errorText:{fontSize:12,color:'#9D3F35'},identity:{flexDirection:'row',alignItems:'center',gap:16,padding:24,backgroundColor:'white',borderWidth:1,borderColor:'#E2EAE4',borderRadius:18},avatar:{width:64,height:64,borderRadius:20,backgroundColor:'#E8F2EC',alignItems:'center',justifyContent:'center'},initials:{fontSize:21,fontWeight:'800',color:'#176B58'},name:{fontSize:19,fontWeight:'800',color:'#18302D'},email:{fontSize:12,color:'#71817B',marginTop:5},signedIn:{flexDirection:'row',alignItems:'center',gap:7,backgroundColor:'#E8F2EC',paddingHorizontal:11,paddingVertical:8,borderRadius:18},dot:{width:7,height:7,borderRadius:4,backgroundColor:'#27815F'},signedInText:{fontSize:10,fontWeight:'700',color:'#176B58'},section:{fontSize:15,fontWeight:'800',color:'#18302D',marginTop:26,marginBottom:11},stats:{flexDirection:'row',gap:14},stat:{flex:1,padding:20,borderWidth:1,borderColor:'#E2EAE4',backgroundColor:'white',borderRadius:16},label:{fontSize:9,fontWeight:'800',letterSpacing:1,color:'#71817B'},value:{fontSize:23,fontWeight:'800',color:'#18302D',marginTop:10},panel:{backgroundColor:'white',borderWidth:1,borderColor:'#E2EAE4',borderRadius:16,paddingHorizontal:18},row:{minHeight:70,flexDirection:'row',alignItems:'center',gap:12,borderBottomWidth:1,borderBottomColor:'#EFF2EF'},icon:{width:38,height:38,borderRadius:13,backgroundColor:'#E8F2EC',alignItems:'center',justifyContent:'center'},rowTitle:{fontSize:12,fontWeight:'800',color:'#18302D'},rowNote:{fontSize:10,color:'#71817B',marginTop:3},rowValue:{fontSize:11,color:'#51635C',maxWidth:'40%'},signOut:{marginTop:22,alignSelf:'flex-start',flexDirection:'row',alignItems:'center',gap:8,borderWidth:1,borderColor:'#F0D5D1',backgroundColor:'white',paddingHorizontal:15,paddingVertical:12,borderRadius:12},signOutText:{fontSize:12,fontWeight:'800',color:'#A5453D'}});
