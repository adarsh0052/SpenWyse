import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { FinancePage, colors } from '../../components/FinanceUI';

const groups = [
  { title: 'Track money', items: [
    ['cash-outline', 'Record income', 'Log salary and other money received', '/web/income-entry'],
    ['people-outline', 'Split expenses', 'Track shared costs and settlements', '/web/splits'],
    ['person-add-outline', 'Friends', 'Add SpendWise friends for bills and challenges', '/web/friends'],
  ] },
  { title: 'Plan ahead', items: [
    ['flag-outline', 'Savings goals', 'Build toward a target over time', '/web/goals'],
    ['pie-chart-outline', 'Category budgets', 'Set monthly limits by category', '/web/category-budgets'],
    ['sparkles-outline', 'Salary plan', 'Preview how to allocate expected income', '/web/salary-plan'],
    ['calendar-outline', 'Cash flow forecast', 'Estimate what remains through month end', '/web/forecast'],
  ] },
  { title: 'Make decisions', items: [
    ['calculator-outline', 'Purchase simulator', 'Preview how a purchase affects your plan', '/web/simulator'],
    ['chatbubble-ellipses-outline', 'Money copilot', 'Ask questions about your recorded finances', '/web/assistant'],
  ] },
  { title: 'Build habits', items: [
    ['people-circle-outline', 'Shared savings', 'Save together for a bigger goal', '/web/shared-goals'],
    ['trophy-outline', 'Challenges', 'Create a realistic spending or savings challenge', '/web/challenges'],
  ] },
] as const;

export default function Tools() {
  const router = useRouter();
  return <FinancePage title="Explore" subtitle="Open a tool when you need it. Your home screen stays focused on the essentials.">
    {groups.map(group => <View key={group.title}>
      <Text style={s.heading}>{group.title}</Text>
      <View style={s.group}>{group.items.map(([icon, title, note, path]) => <Pressable key={path} onPress={() => router.push(path as any)} style={s.item}>
        <View style={s.icon}><Ionicons name={icon as any} size={19} color={colors.green}/></View>
        <View style={{flex:1}}><Text style={s.title}>{title}</Text><Text style={s.note}>{note}</Text></View>
        <Ionicons name="chevron-forward" size={17} color={colors.muted}/>
      </Pressable>)}</View>
    </View>)}
  </FinancePage>;
}

const s=StyleSheet.create({heading:{fontSize:15,fontWeight:'800',color:colors.ink,marginTop:14,marginBottom:8},group:{backgroundColor:'white',borderRadius:17,borderWidth:1,borderColor:colors.line,overflow:'hidden'},item:{minHeight:68,flexDirection:'row',alignItems:'center',gap:12,paddingHorizontal:13,paddingVertical:10,borderBottomWidth:1,borderBottomColor:colors.line},icon:{width:38,height:38,borderRadius:12,backgroundColor:'#EAF2ED',alignItems:'center',justifyContent:'center'},title:{fontSize:13,fontWeight:'800',color:colors.ink},note:{fontSize:10,color:colors.muted,marginTop:3}});
