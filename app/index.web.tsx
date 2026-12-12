import React,{useEffect} from 'react';
import {ActivityIndicator,View} from 'react-native';
import {router} from 'expo-router';
import {useAuth} from '../context/AuthContext';

export default function WebEntry(){
 const {session,loading}=useAuth();
 useEffect(()=>{if(loading)return;router.replace((session?'/web':'/login') as any)},[loading,session]);
 return <View style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:'#F4F7F4'}}><ActivityIndicator color="#176B58"/></View>;
}
