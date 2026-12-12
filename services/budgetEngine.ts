import { normalizeMoney } from './finance';

export type DailySettlementInput = {
  poolRemaining: number;
  spentToday: number;
  dailyLimit: number;
  daysAfterToday: number;
  saveAmount: number;
};

export type DailySettlement = {
  spentToday: number;
  unspentLimit: number;
  savedToday: number;
  rolledOver: number;
  poolRemaining: number;
  nextDailyLimit: number;
};

export type BudgetDayInput = {
  day: number;
  flexibleSpent: number;
  saved: number;
  incomeAdjustment?: number;
};

export type BudgetDayResult = {
  day: number;
  openingPool: number;
  dailyLimit: number;
  flexibleSpent: number;
  saved: number;
  closingPool: number;
  onTrack: boolean;
};

export const getDaysInMonth = (year: number, month: number): number =>
  new Date(year, month, 0).getDate();

export const calculateDailyLimit = (poolRemaining: number, daysLeft: number): number => {
  const pool = normalizeMoney(poolRemaining);
  const days = Math.floor(normalizeMoney(daysLeft));
  if (days <= 0 || pool <= 0) return 0;
  return Math.floor(pool / days);
};

/**
 * Settle one completed day. Unspent allowance stays in the pool by default;
 * an amount explicitly saved is removed from the flexible pool.
 */
export const settleBudgetDay = (input: DailySettlementInput): DailySettlement => {
  const poolRemaining = Math.max(normalizeMoney(input.poolRemaining), 0);
  const spentToday = Math.max(normalizeMoney(input.spentToday), 0);
  const dailyLimit = Math.max(normalizeMoney(input.dailyLimit), 0);
  const daysAfterToday = Math.max(Math.floor(normalizeMoney(input.daysAfterToday)), 0);
  const unspentLimit = Math.max(dailyLimit - spentToday, 0);
  const savedToday = Math.min(Math.max(normalizeMoney(input.saveAmount), 0), unspentLimit);
  const rolledOver = unspentLimit - savedToday;
  const nextPool = Math.max(poolRemaining - spentToday - savedToday, 0);

  return {
    spentToday,
    unspentLimit,
    savedToday,
    rolledOver,
    poolRemaining: nextPool,
    nextDailyLimit: calculateDailyLimit(nextPool, daysAfterToday),
  };
};

/** Reconstruct daily budgets from the month's opening pool and recorded events. */
export const replayBudgetMonth = (
  openingPool: number,
  daysInMonth: number,
  events: BudgetDayInput[]
): BudgetDayResult[] => {
  const totalDays = Math.max(Math.floor(normalizeMoney(daysInMonth)), 0);
  const byDay = new Map<number, BudgetDayInput>();
  events.forEach((event) => {
    const day = Math.floor(normalizeMoney(event.day));
    if (day >= 1 && day <= totalDays) {
      const previous = byDay.get(day);
      byDay.set(day, {
        day,
        flexibleSpent: normalizeMoney(previous?.flexibleSpent) + Math.max(normalizeMoney(event.flexibleSpent), 0),
        saved: normalizeMoney(previous?.saved) + Math.max(normalizeMoney(event.saved), 0),
        incomeAdjustment: normalizeMoney(previous?.incomeAdjustment) + normalizeMoney(event.incomeAdjustment),
      });
    }
  });

  let pool = Math.max(normalizeMoney(openingPool), 0);
  const result: BudgetDayResult[] = [];
  for (let day = 1; day <= totalDays; day += 1) {
    const event = byDay.get(day);
    pool = Math.max(pool + normalizeMoney(event?.incomeAdjustment), 0);
    const opening = pool;
    const limit = calculateDailyLimit(opening, totalDays - day + 1);
    const spent = Math.max(normalizeMoney(event?.flexibleSpent), 0);
    const saved = Math.max(normalizeMoney(event?.saved), 0);
    pool = Math.max(opening - spent - saved, 0);
    result.push({
      day,
      openingPool: opening,
      dailyLimit: limit,
      flexibleSpent: spent,
      saved,
      closingPool: pool,
      onTrack: spent <= limit,
    });
  }
  return result;
};
