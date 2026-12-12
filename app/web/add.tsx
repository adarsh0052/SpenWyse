import { COLORS } from '../../constants/colors';
import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  TextInput
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect, useNavigation, Tabs } from 'expo-router';
import Animated, { FadeInUp, FadeIn } from 'react-native-reanimated';
import { supabase } from '../../services/supabase';
import { calculateFinanceSnapshot, normalizeMoney, sumMoney } from '../../services/finance';
import { triggerDailyLimitExceeded, triggerBudgetWarning } from '../../services/notifications';
import { refreshBudgetOverview } from '../../services/budgetRepository';
import { updateHomeWidget } from '../../services/nativeFeatures';

const CATEGORIES = [
  { id: '1', name: 'Food', icon: 'fast-food', color: '#256D64' },
  { id: '2', name: 'Shopping', icon: 'bag-handle', color: '#D6A344' },
  { id: '3', name: 'Transport', icon: 'car', color: '#256D64' },
  { id: '4', name: 'Bills', icon: 'receipt', color: '#C94F4F' },
  { id: '5', name: 'Health', icon: 'fitness', color: '#256D64' },
  { id: '6', name: 'Others', icon: 'ellipsis-horizontal', color: '#6C7975' },
];

export default function AddExpenseScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();

  const [screenState, setScreenState] = useState<'typing' | 'success'>('typing');
  const [amount, setAmount] = useState('0');
  const [description, setDescription] = useState('');
  const [selectedCat, setSelectedCat] = useState('1');
  const [isRecurring, setIsRecurring] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const [profile, setProfile] = useState<any>(null);
  const [allocations, setAllocations] = useState<any[]>([]);
  const [loadingPool, setLoadingPool] = useState(true);
  const [ledgerDailyLimit, setLedgerDailyLimit] = useState<number | null>(null);
  const [ledgerPool, setLedgerPool] = useState<number | null>(null);
  const [todaySpent, setTodaySpent] = useState(0);

  const totalAllocated = sumMoney(allocations.map((item) => item.amount));
  const finance = calculateFinanceSnapshot({
    income: profile?.monthly_income || 0,
    spent: profile?.current_month_spent || 0,
    commitments: totalAllocated,
  });

  const flexiblePool = ledgerPool ?? finance.availablePool;
  const dailyLimit = ledgerDailyLimit ?? finance.dailySpendLimit;

  const fetchPoolData = useCallback(async () => {
    try {
      const overview = await refreshBudgetOverview();
      setProfile(overview.profile);
      setAllocations(overview.allocations);
      setLedgerDailyLimit(overview.dailyLimit);
      setLedgerPool(overview.poolRemaining);
      setTodaySpent(normalizeMoney(overview.today.flexible_spent));
    } catch (err) {
      console.error('Error fetching pool data in add.tsx:', err);
    } finally {
      setLoadingPool(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setScreenState('typing');
      setAmount('0');
      setDescription('');
      setSaveError('');
      fetchPoolData();

      const parent = navigation.getParent();
      parent?.setOptions({
        tabBarStyle: { display: 'none' },
      });

      return () => {
        parent?.setOptions({
          tabBarStyle: { display: 'flex' },
        });
      };
    }, [navigation, fetchPoolData])
  );

  const numericAmount = Number(amount) || 0;
  const isOverBudget = profile ? numericAmount > flexiblePool : false;

  const getCategoryName = (id: string) => {
    return CATEGORIES.find(cat => cat.id === id)?.name || 'Other';
  };

  const handlePressNumber = (num: string) => {
    if (num === '.') {
      if (!amount.includes('.')) setAmount(amount + '.');
      return;
    }
    if (amount.includes('.') && amount.split('.')[1].length >= 2) return;
    if (amount === '0') setAmount(num);
    else if (amount.replace('.', '').length < 9) setAmount(amount + num);
  };

  const handleAddExpense = async () => {
    try {
      if (numericAmount <= 0 || isOverBudget || loadingPool || !profile) return;
      setSaving(true);
      setSaveError('');

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const today = new Date();
      const year = today.getFullYear();
      const month = String(today.getMonth() + 1).padStart(2, '0');
      const day = String(today.getDate()).padStart(2, '0');
      const todayDate = `${year}-${month}-${day}`;

      const { error: expenseError } = await supabase.rpc('log_budget_expense', {
        p_expense: description.trim() || getCategoryName(selectedCat),
        p_category: getCategoryName(selectedCat),
        p_amount: numericAmount,
        p_expense_date: todayDate,
        p_is_recurring: isRecurring,
      });

      if (expenseError) {
        console.log(expenseError);
        setSaveError('Could not save this expense. Check your connection and try again.');
        return;
      }

      const { data: currentProfileData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
      const updatedSpent = normalizeMoney(currentProfileData?.current_month_spent);
      try {
        const updatedBudget = await refreshBudgetOverview();
        updateHomeWidget(
          updatedBudget.dailyLimit,
          normalizeMoney(updatedBudget.today.flexible_spent)
        );
      } catch (refreshError) {
        // The database RPC already saved and reconciled the expense. A widget
        // refresh failure must not invite the user to submit it a second time.
        console.log('Saved expense; budget view will refresh on next open:', refreshError);
      }

      // Trigger push notifications in the background
      (async () => {
        try {
          // Monthly reminder: notify only when this expense crosses 85% of income.
          const monthlyIncome = normalizeMoney(currentProfileData?.monthly_income);
          const threshold = monthlyIncome * 0.85;
          const previousMonthSpend = normalizeMoney(profile?.current_month_spent);
          if (monthlyIncome > 0 && previousMonthSpend < threshold && updatedSpent >= threshold) {
            await triggerBudgetWarning(updatedSpent, monthlyIncome);
          }

          const { data: todayBudget } = await supabase
            .from('daily_budget_days')
            .select('daily_limit, flexible_spent')
            .eq('user_id', user.id)
            .eq('day_date', todayDate)
            .maybeSingle();
          if (todayBudget && todayBudget.flexible_spent > todayBudget.daily_limit) {
            await triggerDailyLimitExceeded(
              normalizeMoney(todayBudget.flexible_spent),
              normalizeMoney(todayBudget.daily_limit),
              currentProfileData?.full_name
            );
          }
        } catch (notifErr) {
          console.log('Error triggering push notifications:', notifErr);
        }
      })();

      setScreenState('success');
    } catch (err) {
      console.log(err);
      setSaveError('Something went wrong while saving. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const webRemainingToday = Math.max(0, dailyLimit - todaySpent);
  if (Platform.OS === 'web' && screenState === 'success') {
    return <ScrollView style={webStyles.page} contentContainerStyle={webStyles.content}>
      <Text style={webStyles.pageTitle}>Transaction saved</Text>
      <View style={webStyles.successCard}>
        <View style={webStyles.successIcon}><Ionicons name="checkmark" size={30} color="#176B58" /></View>
        <Text style={webStyles.successTitle}>{description.trim() || getCategoryName(selectedCat)}</Text>
        <Text style={webStyles.successAmount}>₹{Number(amount).toLocaleString('en-IN')}</Text>
        <Text style={webStyles.help}>Added to today’s activity and your monthly budget.</Text>
        <Pressable style={webStyles.primary} onPress={() => router.replace('/web' as any)}><Text style={webStyles.primaryText}>Back to overview</Text></Pressable>
        <Pressable style={webStyles.textAction} onPress={() => { setScreenState('typing'); setAmount('0'); setDescription(''); setSaveError(''); }}><Text style={webStyles.textActionLabel}>Add another transaction</Text></Pressable>
      </View>
    </ScrollView>;
  }

  if (Platform.OS === 'web') {
    return <ScrollView style={webStyles.page} contentContainerStyle={webStyles.content} keyboardShouldPersistTaps="handled">
      <View style={webStyles.headingRow}><Text style={webStyles.pageTitle}>Add transaction</Text><Pressable onPress={() => router.replace('/web' as any)} style={webStyles.cancel}><Text style={webStyles.cancelText}>Cancel</Text></Pressable></View>
      {saveError ? <Text style={webStyles.error}>{saveError}</Text> : null}
      <View style={webStyles.columns}>
        <View style={webStyles.formCard}>
          <Text style={webStyles.sectionTitle}>Transaction details</Text>
          <Text style={webStyles.label}>Amount</Text>
          <View style={webStyles.amountField}><Text style={webStyles.rupee}>₹</Text><TextInput value={amount === '0' ? '' : amount} onChangeText={value => { if (/^\d{0,9}(\.\d{0,2})?$/.test(value)) setAmount(value || '0'); }} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#95A29D" style={webStyles.amountInput} /></View>
          {isOverBudget ? <Text style={webStyles.warning}>That amount is higher than your remaining monthly flexible pool.</Text> : null}
          <Text style={webStyles.label}>Merchant or note</Text>
          <TextInput value={description} onChangeText={setDescription} placeholder="e.g. Groceries, cab fare" placeholderTextColor="#95A29D" maxLength={48} style={webStyles.input} />
          <Text style={webStyles.label}>Category</Text>
          <View style={webStyles.categories}>{CATEGORIES.map(cat => <Pressable key={cat.id} onPress={() => setSelectedCat(cat.id)} style={[webStyles.category, selectedCat === cat.id && webStyles.categorySelected]}><Ionicons name={cat.icon as any} size={18} color={selectedCat === cat.id ? '#176B58' : '#71817B'} /><Text style={[webStyles.categoryText, selectedCat === cat.id && webStyles.categoryTextSelected]}>{cat.name}</Text></Pressable>)}</View>
          <Pressable onPress={() => setIsRecurring(value => !value)} style={webStyles.recurring}><View style={[webStyles.checkbox, isRecurring && webStyles.checkboxSelected]}>{isRecurring ? <Ionicons name="checkmark" size={14} color="white" /> : null}</View><View><Text style={webStyles.recurringTitle}>Recurring expense</Text><Text style={webStyles.help}>Mark this if it repeats regularly.</Text></View></Pressable>
          <Pressable style={[webStyles.primary, (numericAmount <= 0 || isOverBudget || saving || loadingPool || !profile) && webStyles.disabled]} onPress={handleAddExpense} disabled={numericAmount <= 0 || isOverBudget || saving || loadingPool || !profile}><Text style={webStyles.primaryText}>{saving ? 'Saving…' : loadingPool ? 'Loading budget…' : 'Save transaction'}</Text></Pressable>
        </View>
        <View style={webStyles.summaryColumn}>
          <View style={webStyles.budgetCard}><Text style={webStyles.budgetLabel}>AVAILABLE THIS MONTH</Text><Text style={webStyles.budgetAmount}>{loadingPool ? '…' : `₹${Math.round(flexiblePool).toLocaleString('en-IN')}`}</Text><Text style={webStyles.budgetNote}>Flexible pool remaining after planned commitments.</Text></View>
          <View style={webStyles.summaryCard}><Text style={webStyles.sectionTitle}>Today</Text><View style={webStyles.summaryRow}><Text style={webStyles.summaryLabel}>Remaining daily plan</Text><Text style={webStyles.summaryValue}>₹{Math.round(webRemainingToday).toLocaleString('en-IN')}</Text></View><View style={webStyles.summaryRow}><Text style={webStyles.summaryLabel}>Spent today</Text><Text style={webStyles.summaryValue}>₹{Math.round(todaySpent).toLocaleString('en-IN')}</Text></View><View style={webStyles.summaryRow}><Text style={webStyles.summaryLabel}>Monthly income</Text><Text style={webStyles.summaryValue}>₹{Math.round(normalizeMoney(profile?.monthly_income)).toLocaleString('en-IN')}</Text></View></View>
        </View>
      </View>
    </ScrollView>;
  }

  if (screenState === 'success') {
    return (
      <Animated.View entering={FadeIn.duration(500)} style={styles.container}>
        <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

        <Tabs.Screen options={{ tabBarStyle: { display: 'none' } }} />

        <View style={styles.successContent}>
          <View style={styles.checkCircle}>
            <Ionicons name="checkmark-sharp" size={48} color="#FFFFFF" />
          </View>
          <Text style={styles.successTitle}>Transaction Logged</Text>
          <Text style={styles.successSub}>₹{amount} successfully recorded.</Text>
        </View>

        <View style={[styles.bottomCtaContainer, { paddingBottom: insets.bottom + 20 }]}>
          <Pressable style={styles.primaryBtn} onPress={() => router.replace('/web' as any)}>
            <Text style={styles.primaryBtnText}>View Dashboard</Text>
          </Pressable>
        </View>
      </Animated.View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="light-content" backgroundColor={COLORS.primary} />

      <Tabs.Screen options={{ tabBarStyle: { display: 'none' } }} />

      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerInner}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle}>Entry Log</Text>
          <View style={styles.headerSide}>
            <Pressable onPress={() => router.back()} style={styles.headerIconBtn}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </View>

      <Animated.View entering={FadeInUp.springify()} style={styles.body}>
        <View style={styles.topSection}>

          <View style={styles.amountDisplay}>
            <Text style={styles.currencyPrefix}>₹</Text>
            <Text style={[styles.amountTextLarge, isOverBudget && { color: '#C94F4F' }]}>
              {amount}
            </Text>
          </View>

          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Merchant or note (optional)"
            placeholderTextColor="#6C7975"
            maxLength={48}
            returnKeyType="done"
            style={styles.descriptionInput}
            accessibilityLabel="Merchant or expense note"
          />

          {isOverBudget && (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={14} color="#C94F4F" />
              <Text style={styles.errorText}>Exceeds this month’s available budget</Text>
            </View>
          )}

          <View style={styles.catGrid}>
            {CATEGORIES.map((cat) => (
              <Pressable
                key={cat.id}
                onPress={() => setSelectedCat(cat.id)}
                style={[
                  styles.catItem,
                  selectedCat === cat.id && { backgroundColor: `${cat.color}15`, borderColor: cat.color }
                ]}
              >
                <Ionicons
                  name={cat.icon as any}
                  size={24}
                  color={selectedCat === cat.id ? cat.color : '#6C7975'}
                />
                <Text style={[styles.catText, selectedCat === cat.id && { color: cat.color, fontWeight: '700' }]}>
                  {cat.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={[styles.bottomSection, { paddingBottom: insets.bottom > 0 ? insets.bottom + 10 : 30 }]}>

          <Pressable
            style={styles.recurringRow}
            onPress={() => setIsRecurring(!isRecurring)}
          >
            <View
              style={[
                styles.checkbox,
                isRecurring && { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
              ]}
            >
              {isRecurring && <Ionicons name="checkmark" size={16} color="#FFFFFF" />}
            </View>
            <Text style={styles.recurringText}>Mark as recurring</Text>
          </Pressable>

          <View style={styles.numpadGrid}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map((num) => (
              <Pressable
                key={num}
                style={styles.key}
                onPress={() => num === '⌫' ? setAmount(prev => prev.length > 1 ? prev.slice(0,-1) : '0') : handlePressNumber(num)}
              >
                {num === '⌫' ? (
                  <Ionicons name="backspace-outline" size={24} color="#202C2A" />
                ) : (
                  <Text style={styles.keyText}>{num}</Text>
                )}
              </Pressable>
            ))}
          </View>

          <Pressable
            style={[styles.primaryBtn, (amount === '0' || isOverBudget || saving || loadingPool || !profile) && { opacity: 0.5 }]}
            onPress={handleAddExpense}
            disabled={amount === '0' || isOverBudget || saving || loadingPool || !profile}
          >
            <Text style={styles.primaryBtnText}>
              {saving ? 'Saving…' : loadingPool ? 'Checking your monthly limit…' : 'Confirm Transaction'}
            </Text>
          </Pressable>
          {saveError ? (
            <Text accessibilityRole="alert" style={styles.saveErrorText}>{saveError}</Text>
          ) : null}
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },

  // Header
  header: {
    backgroundColor: COLORS.primary,
    paddingBottom: 20,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20
  },
  headerSide: {
    width: 44, // Match icon button width for perfect centering
    alignItems: 'center'
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF'
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center'
  },

  body: { flex: 1, paddingHorizontal: 24, justifyContent: 'space-between', paddingTop: 5 },
  webBody: { flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center', justifyContent: 'flex-start', paddingTop: 24, paddingBottom: 32, gap: 20 },
  topSection: { justifyContent: 'center', paddingVertical: 10 },
  bottomSection: { },

  // Amount
  amountDisplay: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginBottom: 12 },
  currencyPrefix: { fontSize: 28, fontWeight: '800', color: '#6C7975', marginRight: 6, marginTop: 8 },
  amountTextLarge: { fontSize: 54, fontWeight: '800', color: '#202C2A', letterSpacing: -2 },
  descriptionInput: { backgroundColor: '#F6F5F0', borderWidth: 1, borderColor: '#E2E7E3', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, fontSize: 14, color: '#202C2A', marginBottom: 14 },
  saveErrorText: { color: '#C94F4F', fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 8 },
  errorBox: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, backgroundColor: '#F6F5F0', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, alignSelf: 'center', marginBottom: 8 },
  errorText: { color: '#C94F4F', fontWeight: '700', fontSize: 12 },

  // Categories
  catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  catItem: { width: '31%', paddingVertical: 10, borderRadius: 16, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#E2E7E3', backgroundColor: '#F6F5F0' },
  catText: { fontSize: 11, fontWeight: '500', color: '#6C7975', marginTop: 4 },

  // Recurring (Moved to sit directly above Numpad)
  recurringRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 12, backgroundColor: '#F6F5F0', paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: '#E2E7E3' },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: '#E2E7E3', justifyContent: 'center', alignItems: 'center' },
  recurringText: { marginLeft: 10, fontSize: 14, fontWeight: '600', color: '#202C2A' },

  // Numpad
  numpadGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, marginBottom: 12 },
  key: { width: '31%', height: 52, justifyContent: 'center', alignItems: 'center', borderRadius: 14, backgroundColor: '#F6F5F0' },
  keyText: { fontSize: 22, fontWeight: '800', color: '#202C2A' },

  // Buttons
  primaryBtn: { backgroundColor: COLORS.primary, paddingVertical: 16, borderRadius: 16, alignItems: 'center', shadowColor: COLORS.primary, shadowOpacity: 0.3, shadowRadius: 10, elevation: 5 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },

  // Success State
  successContent: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  checkCircle: { width: 90, height: 90, borderRadius: 45, backgroundColor: '#256D64', justifyContent: 'center', alignItems: 'center', marginBottom: 24, shadowColor: '#256D64', shadowOpacity: 0.4, shadowRadius: 15, elevation: 8 },
  successTitle: { fontSize: 28, fontWeight: '800', color: '#202C2A' },
  successSub: { fontSize: 16, fontWeight: '500', color: '#6C7975', marginTop: 12 },
  bottomCtaContainer: { paddingHorizontal: 25 },
});

const webStyles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F4F7F4' },
  content: { width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: 32, paddingTop: 28, paddingBottom: 48 },
  headingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22 },
  pageTitle: { fontSize: 27, fontWeight: '800', color: '#18302D' },
  help: { fontSize: 12, color: '#71817B', marginTop: 5, lineHeight: 18 },
  cancel: { paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: '#E2EAE4', backgroundColor: 'white', borderRadius: 10 },
  cancelText: { fontSize: 11, color: '#52665E', fontWeight: '700' },
  error: { backgroundColor: '#FCECE9', color: '#9D3F35', fontSize: 12, padding: 12, borderRadius: 11, marginBottom: 14 },
  columns: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16 },
  formCard: { flex: 1, minWidth: 420, backgroundColor: 'white', borderWidth: 1, borderColor: '#E2EAE4', borderRadius: 18, padding: 24 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#18302D', marginBottom: 18 },
  label: { fontSize: 11, fontWeight: '700', color: '#344740', marginBottom: 7, marginTop: 9 },
  amountField: { height: 62, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#DCE6DF', borderRadius: 12, backgroundColor: '#FBFCFA', paddingHorizontal: 16, marginBottom: 14 },
  rupee: { fontSize: 24, fontWeight: '700', color: '#176B58', marginRight: 8 },
  amountInput: { flex: 1, height: '100%', color: '#18302D', fontSize: 26, fontWeight: '800' },
  input: { height: 46, borderWidth: 1, borderColor: '#DCE6DF', borderRadius: 11, backgroundColor: '#FBFCFA', paddingHorizontal: 13, color: '#18302D', fontSize: 13, marginBottom: 14 },
  warning: { fontSize: 11, color: '#A5453D', marginBottom: 12 },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 },
  category: { minWidth: 118, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderColor: '#E2EAE4', backgroundColor: 'white', borderRadius: 10 },
  categorySelected: { borderColor: '#176B58', backgroundColor: '#EAF3EE' },
  categoryText: { fontSize: 11, color: '#62736C', fontWeight: '600' },
  categoryTextSelected: { color: '#176B58', fontWeight: '800' },
  recurring: { flexDirection: 'row', alignItems: 'center', gap: 11, borderTopWidth: 1, borderTopColor: '#EDF1EE', paddingTop: 16, marginBottom: 18 },
  checkbox: { width: 20, height: 20, borderWidth: 1.5, borderColor: '#B8C8BE', borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  checkboxSelected: { backgroundColor: '#176B58', borderColor: '#176B58' },
  recurringTitle: { fontSize: 11, fontWeight: '700', color: '#344740' },
  primary: { minHeight: 48, backgroundColor: '#176B58', borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  primaryText: { fontSize: 12, fontWeight: '800', color: 'white' },
  disabled: { opacity: 0.5 },
  summaryColumn: { width: 330, maxWidth: '100%', gap: 14 },
  budgetCard: { backgroundColor: '#155F50', borderRadius: 17, padding: 20 },
  budgetLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 1.1, color: '#C9E3D8' },
  budgetAmount: { fontSize: 28, fontWeight: '800', color: 'white', marginTop: 10 },
  budgetNote: { fontSize: 10, lineHeight: 15, color: '#D4E7DF', marginTop: 6 },
  summaryCard: { backgroundColor: 'white', borderWidth: 1, borderColor: '#E2EAE4', borderRadius: 17, padding: 19 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#EFF2EF' },
  summaryLabel: { flex: 1, fontSize: 10, color: '#71817B' },
  summaryValue: { fontSize: 10, fontWeight: '800', color: '#18302D' },
  successCard: { alignSelf: 'center', width: '100%', maxWidth: 560, alignItems: 'center', backgroundColor: 'white', borderWidth: 1, borderColor: '#E2EAE4', borderRadius: 18, padding: 32 },
  successIcon: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8F2EC', borderRadius: 18, marginBottom: 15 },
  successTitle: { fontSize: 18, fontWeight: '800', color: '#18302D' },
  successAmount: { fontSize: 30, fontWeight: '800', color: '#176B58', marginTop: 7 },
  textAction: { padding: 12, marginTop: 6 },
  textActionLabel: { fontSize: 11, color: '#176B58', fontWeight: '700' },
});
