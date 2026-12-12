import { COLORS } from '../constants/colors';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { normalizeMoney } from '../services/finance';
import { calculateDailyLimit } from '../services/budgetEngine';
import { localDateKey, refreshBudgetOverview } from '../services/budgetRepository';
import { supabase } from '../services/supabase';
import { updateHomeWidget } from '../services/nativeFeatures';

const money = (value: number) => `₹${Math.round(value).toLocaleString('en-IN')}`;

export default function CheckInScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sliderWidth, setSliderWidth] = useState(1);
  const [savedAmount, setSavedAmount] = useState(0);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const load = useCallback(async (pullRefresh = false) => {
    if (pullRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const data = await refreshBudgetOverview();
      setOverview(data);
      updateHomeWidget(data.dailyLimit, normalizeMoney(data.today?.flexible_spent));
      setDone(data.checkin?.status === 'completed');
      setSavedAmount(normalizeMoney(data.checkin?.saved_amount));
    } catch (e) {
      console.warn('Check-in data could not be loaded', e);
      setError('Could not load today’s plan. Check your connection and try again.');
    } finally {
      if (pullRefresh) setRefreshing(false); else setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const dailyLimit = normalizeMoney(overview?.today?.daily_limit);
  const spent = normalizeMoney(overview?.today?.flexible_spent);
  const unspent = Math.max(dailyLimit - spent, 0);
  const safeSaved = Math.min(Math.max(savedAmount, 0), unspent);
  const rolled = unspent - safeSaved;
  const today = new Date();
  const daysAfterToday = Math.max(new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate(), 0);
  const poolAfterSpend = normalizeMoney(overview?.month?.pool_remaining) + normalizeMoney(overview?.checkin?.saved_amount);
  const nextLimitAfterRollover = calculateDailyLimit(poolAfterSpend, daysAfterToday);
  const nextLimitAfterSaving = calculateDailyLimit(Math.max(poolAfterSpend - unspent, 0), daysAfterToday);
  const selectedNextLimit = calculateDailyLimit(Math.max(poolAfterSpend - safeSaved, 0), daysAfterToday);

  const setFromTouch = (x: number) => {
    const ratio = Math.min(1, Math.max(0, x / Math.max(sliderWidth, 1)));
    setSavedAmount(Math.round(unspent * ratio));
  };

  const finishCheckIn = async () => {
    if (!overview || saving) return;
    setSaving(true);
    setError('');
    const choice = safeSaved <= 0 ? 'rollover' : safeSaved >= unspent ? 'save' : 'split';
    const { error: saveError } = await supabase.rpc('complete_daily_checkin', {
      p_checkin_date: localDateKey(),
      p_choice: choice,
      p_saved_amount: safeSaved,
    });
    setSaving(false);
    if (saveError) {
      console.warn('Check-in could not be saved', saveError);
      setError('Could not save your choice. Please try again.');
      return;
    }
    setDone(true);
    await load();
  };

  return (
    <SafeAreaView style={styles.safe} edges={['left', 'right']}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.primary} />
      <View style={styles.header}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={21} color={COLORS.primary} />
        </Pressable>
        <View pointerEvents="none" style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>Today’s spending</Text>
        </View>
      </View>
      <ScrollView style={styles.body} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={COLORS.primary} colors={[COLORS.primary]} />}>

        {loading ? <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 36 }} /> : overview ? <>
          <View style={styles.summaryCard}>
            <View style={styles.summaryLine}>
              <Text style={styles.summaryLabel}>Today’s limit</Text>
              <Text style={styles.summaryValue}>{money(dailyLimit)}</Text>
            </View>
            <View style={styles.separator} />
            <View style={styles.summaryLine}>
              <Text style={styles.summaryLabel}>Spent today</Text>
              <Text style={styles.summaryValue}>{money(spent)}</Text>
            </View>
            <View style={[styles.summaryLine, styles.availableLine]}>
              <Text style={styles.availableLabel}>Remaining today</Text>
              <Text style={styles.availableValue}>{money(unspent)}</Text>
            </View>
            <Pressable accessibilityRole="button" style={styles.logMore} onPress={() => router.push('/(tabs)/add')}>
              <Ionicons name="add-circle-outline" size={18} color={COLORS.primary} />
              <Text style={styles.logMoreText}>Log another expense</Text>
              <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
            </Pressable>
          </View>

          <Text style={styles.sectionTitle}>Choose what happens to {money(unspent)}</Text>
          <Text style={styles.sectionCopy}>Rollover increases the flexible pool for upcoming days. Saving moves money out of that pool.</Text>
          <View style={styles.choiceRow}>
            <Pressable disabled={unspent === 0} style={[styles.choiceButton, unspent === 0 && styles.choiceDisabled, safeSaved === 0 && unspent > 0 && styles.choiceSelected]} onPress={() => setSavedAmount(0)}>
              <Ionicons name="trending-up-outline" size={17} color={safeSaved === 0 ? '#FFFFFF' : COLORS.primary} />
              <Text style={[styles.choiceText, safeSaved === 0 && styles.choiceTextSelected]}>Roll over</Text>
            </Pressable>
            <Pressable disabled={unspent === 0} style={[styles.choiceButton, unspent === 0 && styles.choiceDisabled, unspent > 0 && safeSaved >= unspent && styles.choiceSelected]} onPress={() => setSavedAmount(unspent)}>
              <Ionicons name="lock-closed-outline" size={16} color={safeSaved >= unspent ? '#FFFFFF' : COLORS.primary} />
              <Text style={[styles.choiceText, safeSaved >= unspent && styles.choiceTextSelected]}>Save all</Text>
            </Pressable>
          </View>

          <View style={styles.sliderCard}>
            <View style={styles.sliderLabels}>
              <Text style={styles.sliderHeading}>Allocate the remainder</Text>
              <Text style={styles.sliderNumber}>{money(safeSaved)} saved</Text>
            </View>
            <View
              accessibilityRole="adjustable"
              accessibilityLabel="Amount to save"
              accessibilityValue={{ min: 0, max: unspent, now: safeSaved }}
              onLayout={(event) => setSliderWidth(event.nativeEvent.layout.width)}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={(event) => setFromTouch(event.nativeEvent.locationX)}
              onResponderMove={(event) => setFromTouch(event.nativeEvent.locationX)}
              style={styles.sliderTrack}
            >
              <View style={styles.sliderBase} />
              <View style={[styles.sliderFill, { width: `${unspent > 0 ? (safeSaved / unspent) * 100 : 0}%` }]} />
              <View style={[styles.sliderThumb, { left: `${unspent > 0 ? (safeSaved / unspent) * 100 : 0}%` }]} />
            </View>
            <View style={styles.sliderLabels}>
              <Text style={styles.muted}>₹0 saved</Text>
              <Text style={styles.muted}>{money(rolled)} rolls over</Text>
            </View>
          </View>

          <View style={styles.resultCard}>
            <View style={styles.resultIcon}><Ionicons name="calendar-outline" size={18} color={COLORS.primary} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.resultTitle}>Tomorrow’s plan</Text>
              {daysAfterToday > 0 ? <>
                <Text style={styles.resultCopy}>Roll over: {money(nextLimitAfterRollover)} / day · Save all: {money(nextLimitAfterSaving)} / day</Text>
                <Text style={styles.resultSelected}>Your choice: {money(selectedNextLimit)} / day</Text>
              </> : <Text style={styles.resultCopy}>A fresh monthly pool starts tomorrow. No money carries over.</Text>}
            </View>
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={saving} onPress={() => void finishCheckIn()} style={[styles.primaryButton, saving && { opacity: 0.65 }]}>
            {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>{done ? 'Update today’s choice' : 'Complete check-in'}</Text>}
          </Pressable>
        </> : <Text style={styles.error}>{error}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.primary },
  header: { height: 76, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', position: 'relative', backgroundColor: COLORS.primary },
  body: { backgroundColor: COLORS.background },
  backButton: { width: 44, height: 44, borderRadius: 15, backgroundColor: '#FFFFFF', justifyContent: 'center', alignItems: 'center' },
  headerTitleWrap: { position: 'absolute', top: 0, bottom: 0, left: 64, right: 64, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { textAlign: 'center', color: '#FFFFFF', fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2 },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 12 },
  date: { color: COLORS.primary, fontSize: 13, fontWeight: '700', marginBottom: 7 },
  title: { color: '#202C2A', fontSize: 29, lineHeight: 36, fontWeight: '800', letterSpacing: -0.65, marginBottom: 8 },
  subtitle: { color: '#6C7975', fontSize: 14, lineHeight: 21, marginTop: 8, marginBottom: 22 },
  summaryCard: { backgroundColor: '#FFFFFF', borderRadius: 22, padding: 18, borderWidth: 1, borderColor: '#E2E7E3' },
  summaryLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  summaryLabel: { color: '#6C7975', fontSize: 13, fontWeight: '500' },
  summaryValue: { color: '#202C2A', fontSize: 15, fontWeight: '800' },
  separator: { height: 1, backgroundColor: '#E2E7E3', marginVertical: 2 },
  availableLine: { marginTop: 4, paddingTop: 13, borderTopWidth: 1, borderTopColor: '#E2E7E3' },
  availableLabel: { color: '#202C2A', fontSize: 14, fontWeight: '700' },
  availableValue: { color: COLORS.primary, fontSize: 21, fontWeight: '900' },
  logMore: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 14, marginTop: 6, borderTopWidth: 1, borderTopColor: '#E2E7E3' },
  logMoreText: { color: COLORS.primary, fontSize: 13, fontWeight: '700', flex: 1 },
  sectionTitle: { color: '#202C2A', fontSize: 17, fontWeight: '800', marginTop: 25 },
  sectionCopy: { color: '#6C7975', fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 13 },
  choiceRow: { flexDirection: 'row', gap: 10 },
  choiceButton: { minHeight: 46, flex: 1, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E7E3', borderRadius: 14 },
  choiceSelected: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  choiceDisabled: { opacity: 0.45 },
  choiceText: { color: COLORS.primary, fontSize: 13, fontWeight: '700' },
  choiceTextSelected: { color: '#FFFFFF' },
  sliderCard: { backgroundColor: '#FFFFFF', borderRadius: 18, padding: 16, marginTop: 12, borderWidth: 1, borderColor: '#E2E7E3' },
  sliderLabels: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sliderHeading: { color: '#202C2A', fontSize: 13, fontWeight: '800' },
  sliderNumber: { color: COLORS.primary, fontSize: 13, fontWeight: '800' },
  sliderTrack: { height: 32, justifyContent: 'center', marginTop: 12, marginBottom: 7 },
  sliderBase: { position: 'absolute', left: 0, right: 0, height: 8, borderRadius: 5, backgroundColor: '#E2E7E3' },
  sliderFill: { position: 'absolute', height: 8, borderRadius: 5, backgroundColor: COLORS.primary, left: 0 },
  sliderThumb: { position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: '#FFFFFF', borderWidth: 5, borderColor: COLORS.primary, marginLeft: -11 },
  muted: { color: '#6C7975', fontSize: 11, fontWeight: '600' },
  resultCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#F6F5F0', padding: 14, borderRadius: 16, marginTop: 14 },
  resultIcon: { width: 36, height: 36, borderRadius: 13, backgroundColor: '#FFFFFF', justifyContent: 'center', alignItems: 'center' },
  resultTitle: { color: '#202C2A', fontWeight: '800', fontSize: 13 },
  resultCopy: { color: '#6C7975', fontSize: 11, lineHeight: 16, marginTop: 3 },
  resultSelected: { color: COLORS.primary, fontSize: 11, fontWeight: '800', lineHeight: 16, marginTop: 3 },
  error: { color: '#C94F4F', fontSize: 13, lineHeight: 18, marginTop: 12 },
  primaryButton: { minHeight: 54, borderRadius: 17, backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center', marginTop: 18 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});









