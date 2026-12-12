import { supabase } from './supabase';
import { normalizeMoney, sumMoney } from './finance';

export const localDateKey = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const localMonthStart = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;

export type BudgetOverview = {
  profile: any;
  allocations: any[];
  savingsGoals: any[];
  month: any;
  today: any;
  checkin: any;
  days: any[];
  checkins: any[];
  dailyLimit: number;
  poolRemaining: number;
  savedTotal: number;
  totalAllocated: number;
};

export async function refreshBudgetOverview(): Promise<BudgetOverview> {
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error('Sign in to load your budget.');

  const monthStart = localMonthStart();
  const todayKey = localDateKey();
  const { error: refreshError } = await supabase.rpc('refresh_my_budget_month', {
    p_month_start: monthStart,
  });
  if (refreshError) throw refreshError;

  const monthEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0);
  const monthEndKey = localDateKey(monthEnd);
  const [profileResult, allocationsResult, goalsResult, monthResult, todayResult, checkinResult, daysResult, checkinsResult] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).single(),
    supabase.from('allocations').select('*').eq('user_id', user.id),
    supabase.from('savings_goals').select('id,title,balance,target_amount,status').eq('user_id',user.id).neq('status','archived'),
    supabase.from('budget_months').select('*').eq('user_id', user.id).eq('month_start', monthStart).single(),
    supabase.from('daily_budget_days').select('*').eq('user_id', user.id).eq('day_date', todayKey).single(),
    supabase.from('daily_checkins').select('*').eq('user_id', user.id).eq('checkin_date', todayKey).maybeSingle(),
    supabase.from('daily_budget_days').select('*').eq('user_id', user.id).eq('month_start', monthStart).order('day_date'),
    supabase.from('daily_checkins').select('*').eq('user_id', user.id).gte('checkin_date', monthStart).lte('checkin_date', monthEndKey),
  ]);

  if (profileResult.error) throw profileResult.error;
  if (allocationsResult.error) throw allocationsResult.error;
  if (goalsResult.error && goalsResult.error.code !== '42P01') throw goalsResult.error;
  if (monthResult.error) throw monthResult.error;
  if (todayResult.error) throw todayResult.error;
  if (checkinResult.error) throw checkinResult.error;
  if (daysResult.error) throw daysResult.error;
  if (checkinsResult.error) throw checkinsResult.error;

  const allocations = allocationsResult.data || [];
  const month = monthResult.data;
  const today = todayResult.data;
  return {
    profile: profileResult.data,
    allocations,
    savingsGoals: goalsResult.data || [],
    month,
    today,
    checkin: checkinResult.data,
    days: daysResult.data || [],
    checkins: checkinsResult.data || [],
    dailyLimit: normalizeMoney(today.daily_limit),
    poolRemaining: normalizeMoney(month.pool_remaining),
    savedTotal: normalizeMoney(month.saved_total),
    totalAllocated: sumMoney(allocations.map((allocation) => allocation.amount)),
  };
}
