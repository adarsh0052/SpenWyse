import { COLORS } from '../../constants/colors';
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Pressable,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { supabase } from '../../services/supabase';
import { cancelDailyReminder, scheduleDailyReminder } from '../../services/notifications';
import { normalizeMoney, sumMoney } from '../../services/finance';
import { paymentCaptureDebugEnabled } from '../../services/buildFeatures';

interface MenuItemProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  isLast?: boolean;
  isDestructive?: boolean;
  onPress?: () => void;
  rightLabel?: string;
}

const MenuRow = ({ icon, label, isLast, isDestructive, onPress, rightLabel }: MenuItemProps) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({ pressed }) => [
      styles.menuRow,
      !isLast && styles.menuRowBorder,
      pressed && styles.menuRowPressed,
    ]}
    onPress={onPress}
  >
    <View style={styles.menuLeft}>
      <View style={[styles.menuIconBox, isDestructive && styles.destructiveIconBox]}>
        <Ionicons name={icon} size={20} color={isDestructive ? '#C94F4F' : '#6C7975'} />
      </View>
      <Text style={[styles.menuLabel, isDestructive && styles.destructiveLabel]}>{label}</Text>
    </View>
    <View style={styles.menuRight}>
      {rightLabel ? (
        <Text style={styles.menuRightLabel}>{rightLabel}</Text>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color="#E2E7E3" />
    </View>
  </Pressable>
);

interface EditIncomeModalProps {
  visible: boolean;
  currentIncome: number;
  currentMonthSpent: number;
  currentMonthAllocated: number;
  onClose: () => void;
  onSave: (newIncome: number) => Promise<void>;
}

const EditIncomeModal = ({
  visible,
  currentIncome,
  currentMonthSpent,
  currentMonthAllocated,
  onClose,
  onSave,
}: EditIncomeModalProps) => {
  const [value, setValue] = useState(currentIncome.toString());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setValue(currentIncome.toString());
      setError('');
    }
  }, [visible, currentIncome]);

  const handleSave = async () => {
    const parsed = parseFloat(value.replace(/,/g, ''));

    if (isNaN(parsed) || parsed <= 0) {
      setError('Please enter a valid income amount.');
      return;
    }

    const committed = currentMonthSpent + currentMonthAllocated;
    if (parsed < committed) {
      setError(
        `Income must cover this month’s spending and goal allocations (₹${committed.toLocaleString()}).`
      );
      return;
    }

    setSaving(true);
    try {
      await onSave(parsed);
      onClose();
    } catch {
      setError('Failed to update income. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.modalOverlay}
      >
        <Pressable style={styles.modalBackdrop} onPress={onClose} />
        <View style={styles.modalSheet}>
          <View style={styles.modalHandle} />

          <Text style={styles.modalTitle}>Edit Monthly Income</Text>
          <Text style={styles.modalSubtitle}>
            Income must cover ₹{(currentMonthSpent + currentMonthAllocated).toLocaleString()} already spent or allocated this month.
          </Text>

          <View style={styles.inputWrapper}>
            <Text style={styles.inputPrefix}>₹</Text>
            <TextInput
              style={styles.incomeInput}
              value={value}
              onChangeText={(t) => {
                setValue(t);
                setError('');
              }}
              keyboardType="numeric"
              placeholder="0"
              placeholderTextColor="#E2E7E3"
              autoFocus
            />
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={16} color="#C94F4F" />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.modalActions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable style={styles.saveBtn} onPress={handleSave} disabled={saving}>
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>Save Changes</Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

interface LogoutModalProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

const LogoutModal = ({ visible, onClose, onConfirm }: LogoutModalProps) => {
  const [loading, setLoading] = useState(false);

  const handleConfirm = async () => {
    setLoading(true);
    try {
      await onConfirm();
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.logoutOverlay}>
        <Pressable style={styles.modalBackdrop} onPress={onClose} />
        <View style={styles.logoutSheet}>
          <View style={styles.logoutIconRing}>
            <Ionicons name="log-out-outline" size={32} color="#C94F4F" />
          </View>
          <Text style={styles.logoutTitle}>Log Out?</Text>
          <Text style={styles.logoutSubtitle}>
            You'll be signed out of your account. Your data is safely stored in the cloud.
          </Text>
          <View style={styles.modalActions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable style={styles.logoutConfirmBtn} onPress={handleConfirm} disabled={loading}>
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>Log Out</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

export default function Profile() {
  const insets = useSafeAreaInsets();

  const [profile, setProfile] = useState<any>(null);
  const [totalAllocated, setTotalAllocated] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showEditIncome, setShowEditIncome] = useState(false);
  const [showLogout, setShowLogout] = useState(false);

  const fetchProfile = useCallback(async (pullRefresh = false) => {
    if (pullRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

      if (!error && data) setProfile({
        ...data,
        monthly_income: normalizeMoney(data.monthly_income),
        current_month_spent: normalizeMoney(data.current_month_spent),
      });
      const { data: allocationRows, error: allocationError } = await supabase
        .from('allocations')
        .select('amount')
        .eq('user_id', user.id);
      if (!allocationError) setTotalAllocated(sumMoney((allocationRows || []).map((item) => item.amount)));
    } catch (err) {
      console.log(err);
    } finally {
      if (pullRefresh) setRefreshing(false); else setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { fetchProfile(); }, [fetchProfile]));

  const handleSaveIncome = async (newIncome: number) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { error } = await supabase
      .from('profiles')
      .update({ monthly_income: newIncome })
      .eq('id', user.id);

    if (error) throw error;

    const month = new Date();
    const p_month_start = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-01`;
    const { error: refreshError } = await supabase.rpc('refresh_my_budget_month', { p_month_start });
    if (refreshError) throw refreshError;

    setProfile((prev: any) => ({ ...prev, monthly_income: newIncome }));
  };

  const handleLogout = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      Alert.alert('Error', 'Failed to log out. Please try again.');
      return;
    }
    router.replace('/onboarding');
  };

  const manageReminders = () => {
    const setReminder = async (hour: number) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const localTime = `${String(hour).padStart(2, '0')}:00`;
      const { error } = await supabase.from('profiles').update({
        checkin_enabled: true,
        checkin_local_time: localTime,
        checkin_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
      }).eq('id', user.id);
      if (error) {
        Alert.alert('Could not save time', 'Try again after checking your connection.');
        return;
      }
      setProfile((prev: any) => ({ ...prev, checkin_enabled: true, checkin_local_time: localTime }));
      const enabled = await scheduleDailyReminder(hour, 0);
      if (!enabled) Alert.alert('Reminder not enabled', 'Allow notifications in your device settings, then try again.');
    };
    const turnOff = async () => {
      await cancelDailyReminder();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) await supabase.from('profiles').update({ checkin_enabled: false }).eq('id', user.id);
      setProfile((prev: any) => ({ ...prev, checkin_enabled: false }));
    };
    Alert.alert('End-of-day check-in', 'Choose when SpenWyse should ask you to close out the day.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Turn off', style: 'destructive', onPress: () => { void turnOff(); } },
      { text: 'Choose time', onPress: () => Alert.alert('Check-in time', 'Choose your daily check-in time.', [
        { text: '7:00 PM', onPress: () => { void setReminder(19); } },
        { text: '8:00 PM', onPress: () => { void setReminder(20); } },
        { text: '9:00 PM', onPress: () => { void setReminder(21); } },
      ]) },
    ]);
  };

  const recoverPassword = async () => {
    const email = profile?.email;
    if (!email) {
      Alert.alert('Email unavailable', 'Sign in again to request a password reset.');
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: 'spenwyse://reset-password' });
    if (error) Alert.alert('Could not send email', error.message);
    else Alert.alert('Check your email', `We sent a password reset link to ${email}.`);
  };

  const showHelp = () => Alert.alert(
    'How SpenWyse works',
    'Your daily safe-to-spend amount is based on this month’s starting balance, spending, active allocations, and days remaining. Each month is a fresh performance period. For account access, use Privacy & Security to request a password reset.'
  );

  const initials = profile?.full_name
    ? profile.full_name.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
    : 'A';

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.primary} />

      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerInner}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle}>Profile</Text>
          <View style={styles.headerSide} />
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void fetchProfile(true)} tintColor={COLORS.primary} colors={[COLORS.primary]} />}>

        <View style={styles.userHeroWrapper}>
          <LinearGradient colors={['#E7F0EB', '#F6F5F0']} style={styles.userHeroGradient}>
            <View style={styles.textureCircle1} />
            <View style={styles.textureCircle2} />
            <View style={styles.userContentZIndex}>
              <View style={styles.avatarContainer}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials}</Text>
                </View>
              </View>
              <Text style={styles.userName}>{profile?.full_name || 'User'}</Text>
              <Text style={styles.userEmail}>{profile?.email || 'Loading...'}</Text>
            </View>
          </LinearGradient>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Finances</Text>
        </View>

        <View style={styles.incomeCard}>
          <View style={styles.incomeRow}>
            <View style={styles.incomeLeft}>
              <View style={styles.incomeIconBox}>
                <Ionicons name="wallet-outline" size={24} color={COLORS.primary} />
              </View>
              <View>
                <Text style={styles.incomeLabel}>Monthly Income</Text>
                {loading ? (
                  <ActivityIndicator size="small" color={COLORS.primary} style={{ marginTop: 4 }} />
                ) : (
                  <Text style={styles.incomeValue}>
                    ₹{(profile?.monthly_income || 0).toLocaleString()}
                  </Text>
                )}
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [styles.editIncomeBtn, pressed && { opacity: 0.7 }]}
              onPress={() => setShowEditIncome(true)}
            >
              <Ionicons name="pencil-outline" size={14} color={COLORS.primary} />
              <Text style={styles.editIncomeBtnText}>Edit</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Preferences</Text>
        </View>

        <View style={styles.menuCard}>
          <MenuRow icon="moon-outline" label="End-of-day check-in" rightLabel={profile?.checkin_enabled ? String(profile.checkin_local_time || '21:00').slice(0, 5) : 'Off'} onPress={manageReminders} />
          <MenuRow icon="lock-closed-outline" label="Privacy & Security" onPress={() => Alert.alert('Privacy & Security', 'Send a password reset link to your account email?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Send reset link', onPress: () => { void recoverPassword(); } },
          ])} />
          <MenuRow icon="help-circle-outline" label="Help & Support" isLast={!paymentCaptureDebugEnabled} onPress={showHelp} />
          {paymentCaptureDebugEnabled ? (
            <MenuRow
              icon="bug-outline"
              label="Payment capture debug"
              isLast
              onPress={() => router.push('/payment-capture-debug' as any)}
            />
          ) : null}
        </View>

        <View style={[styles.menuCard, { marginTop: 12 }]}>
          <MenuRow
            icon="log-out-outline"
            label="Log Out"
            isLast
            isDestructive
            onPress={() => setShowLogout(true)}
          />
        </View>

        <View style={styles.versionContainer}>
          <Text style={styles.versionText}>SpenWyse v1.0.0</Text>
        </View>

        <View style={{ height: 120 }} />
      </ScrollView>

      <EditIncomeModal
        visible={showEditIncome}
        currentIncome={profile?.monthly_income || 0}
        currentMonthSpent={profile?.current_month_spent || 0}
        currentMonthAllocated={totalAllocated}
        onClose={() => setShowEditIncome(false)}
        onSave={handleSaveIncome}
      />

      <LogoutModal
        visible={showLogout}
        onClose={() => setShowLogout(false)}
        onConfirm={handleLogout}
      />
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F6F5F0' },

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
    width: 44, // Match icon button width
    alignItems: 'center'
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF'
  },

  scrollContent: { paddingHorizontal: 20, paddingTop: 24 },

  // UPGRADED USER HERO CARD
  userHeroWrapper: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#F6F5F0',
    overflow: 'hidden',
    marginBottom: 36,
    elevation: 4,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
  },
  userHeroGradient: {
    alignItems: 'center',
    paddingVertical: 36,
    paddingHorizontal: 24,
    position: 'relative'
  },
  textureCircle1: {
    position: 'absolute', width: 220, height: 220, borderRadius: 110,
    backgroundColor: '#FFFFFF', opacity: 0.5, top: -60, left: -60,
  },
  textureCircle2: {
    position: 'absolute', width: 140, height: 140, borderRadius: 70,
    backgroundColor: '#F6F5F0', opacity: 0.25, bottom: -20, right: -20,
  },
  userContentZIndex: { zIndex: 10, alignItems: 'center' },
  avatarContainer: { position: 'relative', marginBottom: 16 },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 3,
    borderColor: '#F6F5F0',
    elevation: 4,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  avatarText: { fontSize: 36, fontWeight: '800', color: COLORS.primary },
  verifiedBadge: { position: 'absolute', bottom: 2, right: 2, backgroundColor: '#FFFFFF', borderRadius: 12, padding: 2 },
  userName: { fontSize: 26, fontWeight: '800', color: '#202C2A', letterSpacing: -0.5, marginBottom: 4 },
  userEmail: { fontSize: 14, fontWeight: '500', color: '#6C7975', marginBottom: 16 },
  userBadgeChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(255,255,255,0.7)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20,
  },
  userBadgeText: { fontSize: 12, fontWeight: '700', color: COLORS.primary },

  // FINANCES SECTION
  sectionHeader: { marginBottom: 12, paddingHorizontal: 4 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#202C2A' },

  incomeCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E7E3',
    marginBottom: 32,
    padding: 20,
    elevation: 2,
    shadowColor: '#6C7975',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
  },
  incomeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  incomeLeft: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  incomeIconBox: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: '#F6F5F0',
    justifyContent: 'center',
    alignItems: 'center'
  },
  incomeLabel: { fontSize: 13, fontWeight: '500', color: '#6C7975', marginBottom: 4 },
  incomeValue: { fontSize: 24, fontWeight: '800', color: '#202C2A', letterSpacing: -0.5 },
  editIncomeBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#F6F5F0', paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: 14, borderWidth: 1, borderColor: '#F6F5F0'
  },
  editIncomeBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.primary },

  // MENU
  menuCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E7E3',
    marginBottom: 16,
    overflow: 'hidden'
  },
  menuRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18 },
  menuRowBorder: { borderBottomWidth: 1, borderBottomColor: '#F6F5F0' },
  menuRowPressed: { backgroundColor: '#F6F5F0' },
  menuLeft: { flexDirection: 'row', alignItems: 'center' },
  menuIconBox: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#F6F5F0', justifyContent: 'center', alignItems: 'center', marginRight: 14 },
  destructiveIconBox: { backgroundColor: '#F6F5F0' },
  menuLabel: { fontSize: 15, fontWeight: '700', color: '#202C2A' },
  destructiveLabel: { color: '#C94F4F' },
  menuRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  menuRightLabel: { fontSize: 13, fontWeight: '500', color: '#6C7975' },

  // VERSION
  versionContainer: { alignItems: 'center', marginTop: 20 },
  versionText: { fontSize: 12, fontWeight: '500', color: '#6C7975', letterSpacing: 0.5 },

  // MODAL SHARED
  modalOverlay: { flex: 1, justifyContent: 'flex-end' },
  logoutOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(15,23,42,0.6)' },
  modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,23,42,0.6)' },
  modalHandle: { width: 48, height: 5, backgroundColor: '#E2E7E3', borderRadius: 3, alignSelf: 'center', marginBottom: 24 },
  modalActions: { flexDirection: 'row', gap: 12, marginTop: 28 },
  cancelBtn: { flex: 1, paddingVertical: 18, borderRadius: 18, backgroundColor: '#E2E7E3', alignItems: 'center' },
  cancelBtnText: { fontWeight: '700', fontSize: 15, color: '#6C7975' },
  saveBtn: { flex: 1, paddingVertical: 18, borderRadius: 18, backgroundColor: COLORS.primary, alignItems: 'center' },
  saveBtnText: { fontWeight: '700', fontSize: 15, color: '#FFFFFF' },
  logoutConfirmBtn: { flex: 1, paddingVertical: 18, borderRadius: 18, backgroundColor: '#C94F4F', alignItems: 'center', shadowColor: '#C94F4F', shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },

  // EDIT INCOME MODAL
  modalSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 32, borderTopRightRadius: 32, padding: 28, paddingBottom: 40 },
  modalTitle: { fontWeight: '800', fontSize: 24, color: '#202C2A', letterSpacing: -0.5, marginBottom: 8 },
  modalSubtitle: { fontWeight: '500', fontSize: 14, color: '#6C7975', marginBottom: 28, lineHeight: 22 },
  inputWrapper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F6F5F0', borderRadius: 20, borderWidth: 1, borderColor: '#E2E7E3', paddingHorizontal: 20, paddingVertical: 6 },
  inputPrefix: { fontWeight: '800', fontSize: 32, color: COLORS.primary, marginRight: 10 },
  incomeInput: { flex: 1, fontWeight: '800', fontSize: 36, color: '#202C2A', paddingVertical: 16 },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 16, backgroundColor: '#F6F5F0', padding: 14, borderRadius: 12, borderWidth: 1, borderColor: '#F6F5F0' },
  errorText: { fontWeight: '500', fontSize: 13, color: '#C94F4F', flex: 1, lineHeight: 18 },

  // LOGOUT MODAL
  logoutSheet: { width: '90%', backgroundColor: '#FFFFFF', borderRadius: 32, padding: 32, alignItems: 'center', elevation: 12, shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 20 },
  logoutIconRing: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#F6F5F0', justifyContent: 'center', alignItems: 'center', marginBottom: 20 },
  logoutTitle: { fontWeight: '800', fontSize: 24, color: '#202C2A', letterSpacing: -0.5, marginBottom: 12 },
  logoutSubtitle: { fontWeight: '500', fontSize: 15, color: '#6C7975', textAlign: 'center', lineHeight: 22, marginBottom: 8 },
});
