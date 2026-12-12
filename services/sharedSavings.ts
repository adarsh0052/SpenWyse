import { supabase } from './supabase';
import { refreshBudgetOverview } from './budgetRepository';
import { normalizeMoney } from './finance';
import { localDateKey } from './budgetRepository';

export type SharedGoal = { id: string; owner_id: string; title: string; description: string; target_amount: number; target_date: string | null; status: string; created_at: string };
export type SharedGoalMember = { id: string; goal_id: string; user_id: string; invited_by: string; display_name: string; role: string; status: string; invited_at: string; joined_at: string | null };
export type SharedGoalPlan = { id: string; goal_id: string; user_id: string; amount: number; cadence: 'weekly' | 'monthly'; next_due_on: string; status: 'active' | 'paused' };
export type SharedGoalEvent = { id: string; goal_id: string; user_id: string | null; actor_id: string | null; event_type: string; amount: number; details: Record<string, any>; created_at: string };

export function sharedSavingsIdempotencyKey(kind: string, goalId: string, userId: string) {
  return `${kind}-${goalId}-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function suggestedSharedGoalWeeklyContribution(remaining: number, targetDate: string | null, memberCount: number) {
  const daysLeft = targetDate
    ? Math.max(1, Math.ceil((new Date(`${targetDate}T12:00:00`).getTime() - Date.now()) / 86_400_000))
    : 30;
  return Math.max(0, remaining) / Math.max(1, daysLeft / 7) / Math.max(1, memberCount);
}

export function sharedGoalMemberBalance(events: SharedGoalEvent[], goalId: string, userId: string) {
  return events.filter((event) => event.goal_id === goalId && event.user_id === userId)
    .reduce((sum, event) => sum + (event.event_type === 'contribution' ? normalizeMoney(event.amount) : ['withdrawal', 'purchase'].includes(event.event_type) ? -normalizeMoney(event.amount) : 0), 0);
}

export function sharedGoalGroupBalance(events: SharedGoalEvent[], goalId: string, members: SharedGoalMember[]) {
  return members.filter((member) => member.goal_id === goalId && member.status === 'accepted')
    .reduce((sum, member) => sum + sharedGoalMemberBalance(events, goalId, member.user_id), 0);
}

export async function loadSharedSavingsData() {
  const overview = await refreshBudgetOverview();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!user) throw new Error('Sign in to open shared savings.');
  const { data: goals, error: goalsError } = await supabase.from('shared_savings_goals').select('*').order('created_at', { ascending: false });
  if (goalsError) throw goalsError;
  const ids = (goals || []).map((goal: SharedGoal) => goal.id);
  if (!ids.length) return { userId: user.id, available: overview.poolRemaining, goals: [] as SharedGoal[], members: [] as SharedGoalMember[], plans: [] as SharedGoalPlan[], events: [] as SharedGoalEvent[] };
  const [m, p, e] = await Promise.all([
    supabase.from('shared_savings_members').select('*').in('goal_id', ids),
    supabase.from('shared_savings_plans').select('*').in('goal_id', ids),
    supabase.from('shared_savings_events').select('*').in('goal_id', ids).order('created_at', { ascending: false }).limit(500),
  ]);
  if (m.error) throw m.error; if (p.error) throw p.error; if (e.error) throw e.error;
  return { userId: user.id, available: overview.poolRemaining, goals: (goals || []) as SharedGoal[], members: (m.data || []) as SharedGoalMember[], plans: (p.data || []) as SharedGoalPlan[], events: (e.data || []) as SharedGoalEvent[] };
}

export const sharedSavingsToday = () => localDateKey();
