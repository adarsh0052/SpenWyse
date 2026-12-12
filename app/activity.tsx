import { COLORS } from '../constants/colors';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { refreshBudgetOverview } from '../services/budgetRepository';
import { updateHomeWidget } from '../services/nativeFeatures';

const CATEGORIES = ['All', 'Food', 'Shopping', 'Transport', 'Bills', 'Health', 'Others'];
type Expense = { id: string; expense: string; category: string; amount: number; expense_date?: string; expense_day?: string; created_at: string; is_recurring?: boolean };

function expenseDateKey(expense: Expense) {
  return (expense.expense_day || expense.expense_date || expense.created_at || '').slice(0, 10);
}

function isCurrentMonth(expense: Expense) {
  const date = expenseDateKey(expense);
  const now = new Date();
  return date.startsWith(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
}

function readableDate(expense: Expense) {
  const [year, month, day] = expenseDateKey(expense).split('-').map(Number);
  if (!year || !month || !day) return 'Date unavailable';
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ActivityScreen() {
  const insets = useSafeAreaInsets();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [category, setCategory] = useState('All');
  const [period, setPeriod] = useState<'month' | 'all'>('month');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Expense | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchExpenses = useCallback(async (pullRefresh = false) => {
    if (pullRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError('');
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setLoadError('Sign in to view your transactions.');
      if (pullRefresh) setRefreshing(false); else setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from('expenses')
      .select('id, expense, category, amount, expense_date, expense_day, created_at, is_recurring')
      .eq('user_id', user.id)
      .order('expense_day', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) setLoadError('Could not load transactions. Check your connection and try again.');
    else setExpenses((data || []) as Expense[]);
    if (pullRefresh) setRefreshing(false); else setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { void fetchExpenses(); }, [fetchExpenses]));

  const filteredExpenses = useMemo(() => expenses.filter((item) => {
    const matchesPeriod = period === 'all' || isCurrentMonth(item);
    const matchesCategory = category === 'All' || item.category === category;
    const search = query.trim().toLowerCase();
    const matchesSearch = !search || `${item.expense} ${item.category}`.toLowerCase().includes(search);
    return matchesPeriod && matchesCategory && matchesSearch;
  }), [expenses, period, category, query]);

  const openEdit = (item: Expense) => {
    if (!isCurrentMonth(item)) {
      Alert.alert('Past month is read-only', 'Completed months stay unchanged so each month remains its own performance record.');
      return;
    }
    setEditing(item);
    setEditTitle(item.expense || item.category);
    setEditAmount(String(item.amount));
    setEditCategory(item.category);
  };

  const saveEdit = async () => {
    if (!editing) return;
    const amount = Number(editAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Check the amount', 'Enter an amount greater than zero.');
      return;
    }
    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSaving(false); return; }

    const original = editing;
    const next = { ...editing, expense: editTitle.trim() || editCategory, category: editCategory, amount };
    const { error: expenseError } = await supabase.rpc('update_budget_expense', {
      p_expense_id: editing.id,
      p_expense: next.expense,
      p_category: next.category,
      p_amount: next.amount,
    });
    if (expenseError) {
      setSaving(false);
      Alert.alert('Could not update', 'The transaction was not changed. Try again.');
      return;
    }

    setExpenses((items) => items.map((item) => item.id === original.id ? next : item));
    try {
      const overview = await refreshBudgetOverview();
      updateHomeWidget(overview.dailyLimit, Number(overview.today.flexible_spent) || 0);
    } catch (refreshError) { console.warn('Updated transaction; dashboard will refresh on next open', refreshError); }
    setEditing(null);
    setSaving(false);
  };

  const removeExpense = (item: Expense) => {
    if (!isCurrentMonth(item)) {
      Alert.alert('Past month is read-only', 'Completed months stay unchanged so each month remains its own performance record.');
      return;
    }
    Alert.alert('Delete this transaction?', `${item.expense} · ₹${Number(item.amount).toLocaleString()}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void confirmDelete(item); } },
    ]);
  };

  const confirmDelete = async (item: Expense) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.rpc('delete_budget_expense', { p_expense_id: item.id });
    if (error) {
      Alert.alert('Could not delete', 'The transaction was left unchanged. Try again.');
      return;
    }
    setExpenses((items) => items.filter((expense) => expense.id !== item.id));
    try {
      const overview = await refreshBudgetOverview();
      updateHomeWidget(overview.dailyLimit, Number(overview.today.flexible_spent) || 0);
    } catch (refreshError) { console.warn('Deleted transaction; dashboard will refresh on next open', refreshError); }
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.primary} />
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to dashboard" onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Activity</Text>
          <Text style={styles.subtitle}>Your monthly money trail</Text>
        </View>
        <View style={styles.backButton} />
      </View>

      <View style={styles.content}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={19} color="#6C7975" />
          <TextInput value={query} onChangeText={setQuery} placeholder="Search merchant or category" placeholderTextColor="#6C7975" style={styles.searchInput} returnKeyType="search" />
          {query ? <Pressable accessibilityLabel="Clear search" onPress={() => setQuery('')}><Ionicons name="close-circle" size={19} color="#6C7975" /></Pressable> : null}
        </View>

        <View style={styles.periodRow}>
          <Pressable accessibilityRole="button" onPress={() => setPeriod('month')} style={[styles.periodChip, period === 'month' && styles.periodChipActive]}><Text style={[styles.periodText, period === 'month' && styles.periodTextActive]}>This month</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => setPeriod('all')} style={[styles.periodChip, period === 'all' && styles.periodChipActive]}><Text style={[styles.periodText, period === 'all' && styles.periodTextActive]}>All activity</Text></Pressable>
        </View>

        <ScrollView horizontal style={styles.categoryScroller} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRow}>
          {CATEGORIES.map((item) => (
            <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: category === item }} onPress={() => setCategory(item)} style={[styles.categoryChip, category === item && styles.categoryChipActive]}>
              <Text style={[styles.categoryText, category === item && styles.categoryTextActive]}>{item}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {loading ? <View style={styles.centerState}><ActivityIndicator color={COLORS.primary} /><Text style={styles.stateText}>Loading transactions…</Text></View> : loadError ? (
          <View style={styles.centerState}><Ionicons name="cloud-offline-outline" size={30} color="#6C7975" /><Text style={styles.stateTitle}>Couldn’t load activity</Text><Text style={styles.stateText}>{loadError}</Text><Pressable onPress={() => void fetchExpenses()} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable></View>
        ) : filteredExpenses.length === 0 ? (
          <View style={styles.centerState}><View style={styles.emptyIcon}><Ionicons name="receipt-outline" size={25} color={COLORS.primary} /></View><Text style={styles.stateTitle}>Nothing to show yet</Text><Text style={styles.stateText}>Try another filter or log an expense to start your monthly record.</Text><Pressable onPress={() => router.push('/(tabs)/add')} style={styles.retryButton}><Text style={styles.retryText}>Add expense</Text></Pressable></View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.listContent} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void fetchExpenses(true)} tintColor={COLORS.primary} colors={[COLORS.primary]} />}>
            <View style={styles.listCard}>
              {filteredExpenses.map((item, index) => {
                const current = isCurrentMonth(item);
                return (
                  <View key={item.id} style={[styles.transaction, index === filteredExpenses.length - 1 && styles.transactionLast]}>
                    <View style={styles.transactionIcon}><Ionicons name={item.is_recurring ? 'repeat-outline' : 'receipt-outline'} size={19} color={COLORS.primary} /></View>
                    <View style={styles.transactionCopy}>
                      <Text numberOfLines={1} style={styles.transactionTitle}>{item.expense || item.category}</Text>
                      <Text style={styles.transactionMeta}>{item.category} · {readableDate(item)}{item.is_recurring ? ' · Recurring' : ''}</Text>
                    </View>
                    <View style={styles.transactionRight}>
                      <Text style={styles.amount}>−₹{Number(item.amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</Text>
                      {current ? <View style={styles.actions}><Pressable accessibilityLabel={`Edit ${item.expense}`} onPress={() => openEdit(item)} hitSlop={8}><Ionicons name="pencil-outline" size={17} color="#6C7975" /></Pressable><Pressable accessibilityLabel={`Delete ${item.expense}`} onPress={() => removeExpense(item)} hitSlop={8}><Ionicons name="trash-outline" size={17} color="#C94F4F" /></Pressable></View> : null}
                    </View>
                  </View>
                );
              })}
            </View>
            <Text style={styles.archiveNote}>Completed months are preserved as read-only performance records.</Text>
          </ScrollView>
        )}
      </View>

      <Modal visible={!!editing} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <View style={styles.modalOverlay}>
          <Pressable style={styles.scrim} onPress={() => setEditing(null)} />
          <View style={styles.modalSheet}>
            <View style={styles.handle} />
            <Text style={styles.modalTitle}>Edit transaction</Text>
            <Text style={styles.modalHint}>Only this month can be edited. Past months stay unchanged.</Text>
            <TextInput value={editTitle} onChangeText={setEditTitle} placeholder="Merchant or note" style={styles.modalInput} maxLength={48} />
            <TextInput value={editAmount} onChangeText={(value) => {
              const cleaned = value.replace(/[^0-9.]/g, '');
              const [whole, ...fraction] = cleaned.split('.');
              setEditAmount(fraction.length ? `${whole}.${fraction.join('').slice(0, 2)}` : whole);
            }} placeholder="Amount" keyboardType="decimal-pad" style={styles.modalInput} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryRow}>
              {CATEGORIES.slice(1).map((item) => <Pressable key={item} onPress={() => setEditCategory(item)} style={[styles.categoryChip, editCategory === item && styles.categoryChipActive]}><Text style={[styles.categoryText, editCategory === item && styles.categoryTextActive]}>{item}</Text></Pressable>)}
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable onPress={() => setEditing(null)} style={styles.cancelButton}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable disabled={saving} onPress={() => void saveEdit()} style={[styles.saveButton, saving && styles.disabled]}><Text style={styles.saveText}>{saving ? 'Saving…' : 'Save changes'}</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F5F0' },
  header: { backgroundColor: COLORS.primary, paddingHorizontal: 20, paddingBottom: 22, flexDirection: 'row', alignItems: 'center' },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, alignItems: 'center' },
  title: { color: '#FFFFFF', fontSize: 22, fontWeight: '800' },
  subtitle: { color: 'rgba(255,255,255,0.75)', fontSize: 12, marginTop: 4 },
  content: { flex: 1, paddingTop: 18 },
  searchBox: { minHeight: 48, marginHorizontal: 20, paddingHorizontal: 14, borderRadius: 15, borderWidth: 1, borderColor: '#E2E7E3', backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchInput: { flex: 1, color: '#202C2A', fontSize: 14, paddingVertical: 10 },
  periodRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 20, marginTop: 14 },
  periodChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, backgroundColor: '#E2E7E3' },
  periodChipActive: { backgroundColor: COLORS.primary },
  periodText: { color: '#6C7975', fontSize: 13, fontWeight: '600' },
  periodTextActive: { color: '#FFFFFF' },
  categoryScroller: { flexGrow: 0, flexShrink: 0, height: 58 },
  categoryRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 8 },
  categoryChip: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 13, paddingVertical: 8, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E7E3' },
  categoryChipActive: { backgroundColor: '#F6F5F0', borderColor: '#E2E7E3' },
  categoryText: { fontSize: 12, color: '#6C7975', fontWeight: '600' },
  categoryTextActive: { color: COLORS.primary },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36, paddingBottom: 50 },
  emptyIcon: { width: 56, height: 56, borderRadius: 18, backgroundColor: '#F6F5F0', alignItems: 'center', justifyContent: 'center' },
  stateTitle: { fontSize: 17, fontWeight: '700', color: '#202C2A', marginTop: 14, textAlign: 'center' },
  stateText: { color: '#6C7975', fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 8 },
  retryButton: { backgroundColor: COLORS.primary, borderRadius: 13, paddingHorizontal: 18, paddingVertical: 12, marginTop: 16 },
  retryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  listContent: { paddingHorizontal: 20, paddingBottom: 36 },
  listCard: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#F6F5F0', borderRadius: 20, paddingHorizontal: 14 },
  transaction: { minHeight: 76, borderBottomWidth: 1, borderBottomColor: '#F6F5F0', flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  transactionLast: { borderBottomWidth: 0 },
  transactionIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#F6F5F0', alignItems: 'center', justifyContent: 'center' },
  transactionCopy: { flex: 1, minWidth: 0 },
  transactionTitle: { color: '#202C2A', fontSize: 14, fontWeight: '700' },
  transactionMeta: { color: '#6C7975', fontSize: 11, marginTop: 5 },
  transactionRight: { alignItems: 'flex-end', gap: 9 },
  amount: { color: '#202C2A', fontSize: 13, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 14 },
  archiveNote: { color: '#6C7975', fontSize: 11, textAlign: 'center', marginTop: 14, lineHeight: 16 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,23,42,0.48)' },
  modalSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 22, paddingTop: 12, paddingBottom: 28 },
  handle: { width: 42, height: 4, borderRadius: 2, backgroundColor: '#E2E7E3', alignSelf: 'center', marginBottom: 18 },
  modalTitle: { color: '#202C2A', fontSize: 21, fontWeight: '800' },
  modalHint: { color: '#6C7975', fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 16 },
  modalInput: { borderWidth: 1, borderColor: '#E2E7E3', borderRadius: 13, paddingHorizontal: 14, paddingVertical: 13, color: '#202C2A', fontSize: 15, marginBottom: 10 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  cancelButton: { flex: 1, borderRadius: 13, alignItems: 'center', paddingVertical: 14, backgroundColor: '#E2E7E3' },
  cancelText: { color: '#6C7975', fontWeight: '700' },
  saveButton: { flex: 1, borderRadius: 13, alignItems: 'center', paddingVertical: 14, backgroundColor: COLORS.primary },
  saveText: { color: '#FFFFFF', fontWeight: '700' },
  disabled: { opacity: 0.6 },
});

