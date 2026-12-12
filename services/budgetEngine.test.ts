import {
  calculateDailyLimit,
  getDaysInMonth,
  replayBudgetMonth,
  settleBudgetDay,
} from './budgetEngine';

describe('budget engine', () => {
  test('divides the available pool over the remaining days', () => {
    expect(calculateDailyLimit(360, 5)).toBe(72);
    expect(calculateDailyLimit(0, 5)).toBe(0);
    expect(calculateDailyLimit(100, 0)).toBe(0);
  });

  test('handles leap years and month lengths', () => {
    expect(getDaysInMonth(2024, 2)).toBe(29);
    expect(getDaysInMonth(2025, 2)).toBe(28);
    expect(getDaysInMonth(2025, 12)).toBe(31);
  });

  test('rolling unspent allowance increases tomorrow’s limit', () => {
    const result = settleBudgetDay({
      poolRemaining: 3000,
      spentToday: 50,
      dailyLimit: 100,
      daysAfterToday: 29,
      saveAmount: 0,
    });
    expect(result.unspentLimit).toBe(50);
    expect(result.rolledOver).toBe(50);
    expect(result.savedToday).toBe(0);
    expect(result.nextDailyLimit).toBe(101);
  });

  test('saving the whole unspent allowance keeps tomorrow’s limit steady', () => {
    const result = settleBudgetDay({
      poolRemaining: 3000,
      spentToday: 50,
      dailyLimit: 100,
      daysAfterToday: 29,
      saveAmount: 50,
    });
    expect(result.rolledOver).toBe(0);
    expect(result.savedToday).toBe(50);
    expect(result.nextDailyLimit).toBe(100);
  });

  test('splits unspent allowance between savings and rollover', () => {
    const result = settleBudgetDay({
      poolRemaining: 3000,
      spentToday: 50,
      dailyLimit: 100,
      daysAfterToday: 29,
      saveAmount: 20,
    });
    expect(result.savedToday).toBe(20);
    expect(result.rolledOver).toBe(30);
    expect(result.nextDailyLimit).toBe(101);
  });

  test('replays historical daily limits from earlier spending, not today’s limit', () => {
    const days = replayBudgetMonth(3000, 30, [
      { day: 1, flexibleSpent: 80, saved: 0 },
      { day: 2, flexibleSpent: 140, saved: 0 },
    ]);
    expect(days[0].dailyLimit).toBe(100);
    expect(days[0].onTrack).toBe(true);
    expect(days[1].dailyLimit).toBe(100);
    expect(days[1].onTrack).toBe(false);
    expect(days[2].dailyLimit).toBe(99);
  });

  test('replays a mid-month income adjustment and a backdated event deterministically', () => {
    const before = replayBudgetMonth(3000, 3, [{ day: 1, flexibleSpent: 500, saved: 0 }]);
    const after = replayBudgetMonth(3000, 3, [
      { day: 1, flexibleSpent: 500, saved: 0 },
      { day: 2, flexibleSpent: 0, saved: 0, incomeAdjustment: 600 },
    ]);
    expect(before[2].dailyLimit).toBe(2500);
    expect(after[2].dailyLimit).toBe(3100);
  });
});
