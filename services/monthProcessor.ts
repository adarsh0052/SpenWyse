import { supabase } from './supabase';

export const checkAndProcessMonthEnd =
  async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) return;

      const {
        data: profile,
        error,
      } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

      if (error || !profile) return;

      const now = new Date();

      const currentMonth =
        now.getMonth() + 1;

      const currentYear =
        now.getFullYear();

      const monthChanged =
        profile.last_processed_month !==
          currentMonth ||
        profile.last_processed_year !==
          currentYear;

      if (!monthChanged) return;

      console.log(
        'MONTH CHANGE DETECTED'
      );

      const snapshotCreated = await createMonthlySnapshot(
        user.id,
        profile
      );
      if (!snapshotCreated) return;

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          last_processed_month: currentMonth,
          last_processed_year: currentYear,
          reward_pending: true,
        })
        .eq('id', user.id);
      if (updateError) console.log('MONTH PROCESSING PROFILE UPDATE ERROR', updateError);

    } catch (err) {
      console.log(err);
    }
  };

  const createMonthlySnapshot =
  async (
    userId: string,
    profile: any
  ): Promise<boolean> => {
    const snapshotMonth =
      profile.last_processed_month;

    const snapshotYear =
      profile.last_processed_year;

    const { data: existingSnapshot, error: existingSnapshotError } = await supabase
      .from('monthly_snapshots')
      .select('year')
      .eq('user_id', userId)
      .eq('month', snapshotMonth)
      .eq('year', snapshotYear)
      .limit(1)
      .maybeSingle();
    if (existingSnapshotError) {
      console.log('SNAPSHOT CHECK ERROR', existingSnapshotError);
      return false;
    }
    if (existingSnapshot) return true;

    // Query only the completed month's expense records.
    const startDate = `${snapshotYear}-${String(snapshotMonth).padStart(2, '0')}-01`;
    const nextMonth = snapshotMonth === 12 ? 1 : snapshotMonth + 1;
    const nextYear = snapshotMonth === 12 ? snapshotYear + 1 : snapshotYear;
    const endDate = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;

    const {
      data: expenses,
      error: expenseError,
    } = await supabase
      .from('expenses')
      .select('*')
      .eq('user_id', userId)
      .gte('expense_day', startDate)
      .lt('expense_day', endDate);

    if (expenseError) {
      console.log('SNAPSHOT EXPENSE QUERY ERROR', expenseError);
      return false;
    }

    // allocations
    const {
      data: allocations,
      error: allocationError,
    } = await supabase
      .from('allocations')
      .select('*')
      .eq('user_id', userId);

    if (allocationError) {
      console.log('SNAPSHOT ALLOCATION QUERY ERROR', allocationError);
      return false;
    }

    const monthStart = `${snapshotYear}-${String(snapshotMonth).padStart(2, '0')}-01`;
    const { data: budgetDays } = await supabase
      .from('daily_budget_days')
      .select('day_date, status')
      .eq('user_id', userId)
      .eq('month_start', monthStart)
      .order('day_date');
    const accountStart = profile.created_at
      ? new Date(profile.created_at).toLocaleDateString('en-CA', { timeZone: profile.checkin_timezone || 'Asia/Kolkata' })
      : monthStart;
    let streak = 0;
    for (const day of budgetDays || []) {
      if (day.day_date < accountStart) continue;
      if (day.status === 'on_track' || day.status === 'no_spend') streak += 1;
      else streak = 0;
    }

    const locked =
      (allocations || [])
        .reduce(
          (sum, item) =>
            sum +
            Number(item.amount || 0),
          0
        );

    const foodSpent =
      (expenses || [])
        .filter(
          e =>
            e.category ===
            'Food'
        )
        .reduce(
          (s, e) =>
            s +
            Number(e.amount),
          0
        );

    const shoppingSpent =
      (expenses || [])
        .filter(
          e =>
            e.category ===
            'Shopping'
        )
        .reduce(
          (s, e) =>
            s +
            Number(e.amount),
          0
        );

    const transportSpent =
      (expenses || [])
        .filter(
          e =>
            e.category ===
            'Transport'
        )
        .reduce(
          (s, e) =>
            s +
            Number(e.amount),
          0
        );

    const billsSpent =
      (expenses || [])
        .filter(
          e =>
            e.category ===
            'Bills'
        )
        .reduce(
          (s, e) =>
            s +
            Number(e.amount),
          0
        );

    const healthSpent =
      (expenses || [])
        .filter(
          e =>
            e.category ===
            'Health'
        )
        .reduce(
          (s, e) =>
            s +
            Number(e.amount),
          0
        );

    const othersSpent =
      (expenses || [])
        .filter(
          e =>
            e.category ===
            'Others'
        )
        .reduce(
          (s, e) =>
            s +
            Number(e.amount),
          0
        );

    const income =
      Number(
        profile.monthly_income || 0
      );

    const spent =
      Number(
        profile.current_month_spent || 0
      );

    const saved =
      Math.max(
        income -
          spent,
        0
      );

    const { error } =
      await supabase
        .from(
          'monthly_snapshots'
        )
        .insert({
          user_id: userId,

          month:
            snapshotMonth,

          year:
            snapshotYear,

          income,
          spent,
          locked,
          saved,

          food_spent:
            foodSpent,

          shopping_spent:
            shoppingSpent,

          transport_spent:
            transportSpent,

          bills_spent:
            billsSpent,

          health_spent:
            healthSpent,

          others_spent:
            othersSpent,

          streak,
        });

    if (error) {
      console.log(
        'SNAPSHOT ERROR',
        error
      );
      return false;
    } else {
      console.log(
        'SNAPSHOT CREATED'
      );
      return true;
    }
  };
