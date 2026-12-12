import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, Slot, usePathname, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';

const nav = [
  ['/web', 'grid-outline', 'Overview'],
  ['/web/activity', 'list-outline', 'Activity'],
  ['/web/goals', 'flag-outline', 'Savings goals'],
  ['/web/shared-goals', 'people-circle-outline', 'Shared savings'],
  ['/web/analytics', 'stats-chart-outline', 'Insights'],
  ['/web/splits', 'people-outline', 'Split expenses'],
  ['/web/friends', 'person-add-outline', 'Friends'],
  ['/web/forecast', 'trending-up-outline', 'Forecast'],
  ['/web/tools', 'apps-outline', 'All tools'],
] as const;

export default function WebLayout() {
  const { session, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  if (loading) return <View style={s.center}><ActivityIndicator color="#176B58" /></View>;
  if (!session) return <Redirect href="/login" />;
  return <View style={s.root}>
    <View style={s.sidebar}>
      <Pressable style={s.brand} onPress={() => router.push('/web' as any)}>
        <View style={s.mark}><Ionicons name="leaf" size={20} color="white" /></View>
        <View><Text style={s.brandName}>SpendWise</Text><Text style={s.brandSub}>MONEY WORKSPACE</Text></View>
      </Pressable>
      <ScrollView contentContainerStyle={s.nav}>
        {nav.map(([path, icon, label]) => {
          const active = pathname === path || (path !== '/web' && pathname.startsWith(path));
          return <Pressable key={path} onPress={() => router.push(path as any)} style={[s.navItem, active && s.active]}>
            <Ionicons name={icon as any} size={18} color={active ? '#176B58' : '#73827D'} />
            <Text style={[s.navText, active && s.activeText]}>{label}</Text>
          </Pressable>;
        })}
      </ScrollView>
      <Pressable style={s.profile} onPress={() => router.push('/web/profile' as any)}>
        <View style={s.avatar}><Ionicons name="person-outline" size={17} color="#176B58" /></View>
        <View style={{ flex: 1 }}><Text style={s.profileName}>Your account</Text><Text style={s.profileSub}>Settings & preferences</Text></View>
        <Ionicons name="chevron-forward" size={15} color="#73827D" />
      </Pressable>
    </View>
    <View style={s.main}>
      <View style={s.topbar}>
        <Pressable style={s.sectionHome} onPress={() => router.push('/web' as any)}>
          <Ionicons name="leaf-outline" size={17} color="#176B58" /><Text style={s.sectionHomeText}>Money workspace</Text>
        </Pressable>
        {pathname !== '/web/add' ? <Pressable style={s.topAction} onPress={() => router.push('/web/add' as any)}>
          <Ionicons name="add" size={18} color="white" /><Text style={s.topActionText}>Add transaction</Text>
        </Pressable> : <View style={{ width: 1 }} />}
      </View>
      <View style={s.body}><Slot /></View>
    </View>
  </View>;
}

const s = StyleSheet.create({
  root: { flex: 1, minHeight: '100vh' as any, flexDirection: 'row', backgroundColor: '#F4F7F4' },
  sidebar: { width: 244, backgroundColor: '#fff', borderRightWidth: 1, borderRightColor: '#E2EAE4', paddingHorizontal: 16, paddingTop: 22, paddingBottom: 14 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 7, paddingBottom: 24 },
  mark: { width: 37, height: 37, borderRadius: 13, backgroundColor: '#176B58', alignItems: 'center', justifyContent: 'center' },
  brandName: { fontSize: 16, fontWeight: '800', color: '#18302D' }, brandSub: { fontSize: 8, fontWeight: '800', letterSpacing: 1.3, color: '#71817B', marginTop: 3 },
  nav: { gap: 4, flexGrow: 1 }, navItem: { height: 43, borderRadius: 11, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 11 },
  active: { backgroundColor: '#E8F2EC' }, navText: { fontSize: 12, fontWeight: '600', color: '#667770' }, activeText: { color: '#176B58', fontWeight: '800' },
  profile: { borderTopWidth: 1, borderTopColor: '#E2EAE4', paddingTop: 14, flexDirection: 'row', alignItems: 'center', gap: 9 },
  avatar: { width: 34, height: 34, borderRadius: 12, backgroundColor: '#E8F2EC', alignItems: 'center', justifyContent: 'center' }, profileName: { fontSize: 11, fontWeight: '800', color: '#18302D' }, profileSub: { fontSize: 9, color: '#71817B', marginTop: 2 },
  main: { flex: 1, minWidth: 0 }, topbar: { height: 62, borderBottomWidth: 1, borderBottomColor: '#E2EAE4', backgroundColor: '#fff', paddingHorizontal: 28, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionHome: { flexDirection: 'row', alignItems: 'center', gap: 8 }, sectionHomeText: { fontSize: 11, fontWeight: '700', color: '#52665E' },
  topAction: { height: 36, backgroundColor: '#176B58', borderRadius: 10, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 5 }, topActionText: { fontSize: 11, fontWeight: '800', color: 'white' },
  body: { flex: 1, width: '100%' }, center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
});
