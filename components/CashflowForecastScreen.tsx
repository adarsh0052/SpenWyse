import React, { useCallback, useState } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { supabase } from '../services/supabase';
import { refreshBudgetOverview } from '../services/budgetRepository';
import { normalizeMoney } from '../services/finance';
import { currentMonthForecastWindow, projectCashflow } from '../services/productEngine';
import { Card, Copy, ErrorText, FinancePage, LoadingCard, Pill, colors, fmtMoney } from './FinanceUI';

type ForecastState = {
  result: ReturnType<typeof projectCashflow>;
  expected: any;
  monthLabel: string;
  today: string;
  upcomingCommitments: number;
  scheduledIncome: number;
};

export default function CashflowForecastScreen() {
  const [state, setState] = useState<ForecastState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const window = currentMonthForecastWindow();
      const overview = await refreshBudgetOverview();
      const userId = overview.profile.id;
      const [expenses, commitments, schedule] = await Promise.all([
        supabase.from('expenses')
          .select('amount,category,expense_day,expense_date,created_at,is_recurring')
          .eq('user_id', userId)
          .gte('expense_day', window.monthStart)
          .lte('expense_day', window.today)
          .order('expense_day', { ascending: false }),
        supabase.from('financial_commitments')
          .select('title,amount,due_date,recurrence,is_subscription')
          .eq('user_id', userId)
          .eq('status', 'active')
          .lte('due_date', window.monthEnd),
        supabase.from('expected_income_schedule')
          .select('amount,next_date,recurrence,delay_risk_days,reliability')
          .eq('user_id', userId)
          .eq('active', true)
          .maybeSingle(),
      ]);
      if (expenses.error) throw expenses.error;
      if (commitments.error && commitments.error.code !== '42P01') throw commitments.error;
      if (schedule.error && schedule.error.code !== '42P01') throw schedule.error;

      const expected = schedule.data || null;
      const result = projectCashflow({
        balance: overview.poolRemaining,
        expectedIncome: expected?.amount,
        incomeDate: expected?.next_date,
        incomeRecurrence: expected?.recurrence,
        incomeDelayDays: expected?.delay_risk_days,
        incomeReliability: expected?.reliability,
        expenses: expenses.data || [],
        commitments: (commitments.data || []).filter((item: any) =>
          item.due_date >= window.today || ['weekly', 'monthly', 'yearly'].includes(item.recurrence),
        ),
        days: window.daysRemaining,
      });
      const scheduledIncome = result.daily.reduce((sum, day) => sum + day.inflows, 0);
      const upcomingCommitments = result.daily.reduce((sum, day) => sum + day.confirmed, 0);

      setState({ result, expected, monthLabel: window.monthLabel, today: window.today, upcomingCommitments, scheduledIncome });

      const { error: snapshotError } = await supabase.from('forecast_snapshots').insert({
        user_id: userId,
        horizon_days: result.daily.length,
        confidence: result.confidence,
        inputs: {
          month_start: window.monthStart,
          month_end: window.monthEnd,
          balance: overview.poolRemaining,
          month_to_date_spend: result.monthToDateSpend,
          average_daily_spend: result.averageDailySpend,
          commitments: (commitments.data || []).length,
          expected_income: expected,
          history_days: result.observedDays,
        },
        daily_projection: result.daily,
      });
      if (snapshotError && snapshotError.code !== '42P01') {
        console.warn('Forecast displayed, but its optional snapshot was not saved:', snapshotError.message);
      }
    } catch (loadError: any) {
      setError(loadError?.message || 'Unable to calculate this month’s forecast.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const days = state?.result.daily || [];
  const endPosition = days[days.length - 1]?.balance ?? state?.result.startingBalance ?? 0;
  const highestPosition = Math.max(1, ...days.map(day => day.balance));
  const lowestPosition = Math.min(0, ...days.map(day => day.balance));
  const negativeSpan = Math.max(1, Math.abs(lowestPosition));
  const sampleEvery = Math.max(1, Math.ceil(days.length / 8));
  const points = days.filter((_, index) => index === 0 || index === days.length - 1 || index % sampleEvery === 0);
  const confidenceTone = state?.result.confidence === 'high' ? 'green' : state?.result.confidence === 'medium' ? 'gold' : 'red';

  return (
    <FinancePage
      title="Cash flow forecast"
      subtitle={state ? `From today through ${state.monthLabel} month-end, using this month’s spending and upcoming commitments.` : 'See how this month’s remaining flexible pool may change by month-end.'}
      onRefresh={load}
    >
      <ErrorText>{error}</ErrorText>
      {loading ? <LoadingCard /> : state ? (
        <>
          <Card>
            <View style={styles.heroTop}>
              <View>
                <Text style={styles.eyebrow}>PROJECTED FLEXIBLE POOL AT MONTH-END</Text>
                <Text style={[styles.heroAmount, endPosition < 0 && styles.negativeAmount]}>{fmtMoney(endPosition)}</Text>
              </View>
              <Pill tone={confidenceTone}>{state.result.confidence.toUpperCase()} CONFIDENCE</Pill>
            </View>
            <Copy style={styles.heroNote}>
              Starts from today’s remaining pool of {fmtMoney(state.result.startingBalance)}. This is a budget estimate, not a bank balance.
            </Copy>
            {endPosition < 0 ? <Text style={styles.shortfall}>At this pace, spending and commitments may exceed the flexible pool by {fmtMoney(Math.abs(endPosition))} before month-end.</Text> : null}
          </Card>

          <Card>
            <View style={styles.chartTitleRow}>
              <Text style={styles.cardTitle}>Remaining pool outlook</Text>
              <Text style={styles.chartRange}>{days.length} days</Text>
            </View>
            <View style={styles.chart}>
              {points.map((day, index) => {
                const height = day.balance >= 0
                  ? Math.max(4, (day.balance / highestPosition) * 102)
                  : Math.max(4, (Math.abs(day.balance) / negativeSpan) * 24);
                const label = day.date === state.today ? 'Today' : day.date.slice(8);
                return (
                  <View key={day.date} style={styles.barColumn}>
                    <View style={styles.plot}>
                      <View style={[styles.zeroLine, day.balance < 0 && styles.zeroLineNegative]} />
                      <View style={[
                        styles.bar,
                        day.balance < 0 ? styles.negativeBar : styles.positiveBar,
                        day.balance < 0 ? { height, bottom: 18 - height } : { height, bottom: 18 },
                      ]} />
                    </View>
                    <Text style={styles.dateLabel}>{label}</Text>
                    {index === points.length - 1 && day.date !== state.today ? <Text style={styles.monthEndLabel}>END</Text> : null}
                  </View>
                );
              })}
            </View>
            <View style={styles.chartLegend}>
              <View style={styles.legendDot} />
              <Copy>Estimated flexible pool · red indicates a projected shortfall</Copy>
            </View>
          </Card>

          <Card>
            <Text style={styles.cardTitle}>Based on this month</Text>
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>Month-to-date spending</Text>
              <Text style={styles.inputValue}>{fmtMoney(state.result.monthToDateSpend)}</Text>
            </View>
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>Average per elapsed day</Text>
              <Text style={styles.inputValue}>{fmtMoney(state.result.averageDailySpend)}</Text>
            </View>
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>Upcoming commitments</Text>
              <Text style={styles.inputValue}>{fmtMoney(state.upcomingCommitments)}</Text>
            </View>
            <View style={[styles.inputRow, styles.lastInputRow]}>
              <Text style={styles.inputLabel}>Income scheduled by month-end</Text>
              <Text style={styles.inputValue}>{fmtMoney(state.scheduledIncome)}</Text>
            </View>
            <Copy style={styles.methodNote}>
              Daily spending pace divides this month’s logged spending by elapsed calendar days, including no-spend days. {state.result.observedDays} days with spending logged so far.
            </Copy>
            {state.result.daysSinceFirst === 0 ? <Copy style={styles.methodNote}>There are no elapsed days in this month yet, so the estimate assumes no additional daily spending until entries are recorded.</Copy> : null}
          </Card>
        </>
      ) : null}
    </FinancePage>
  );
}

const styles = StyleSheet.create({
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  eyebrow: { color: colors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  heroAmount: { color: colors.ink, fontSize: 34, fontWeight: '800', marginTop: 9 },
  negativeAmount: { color: '#AE4039' },
  heroNote: { marginTop: 8, lineHeight: 20 },
  shortfall: { color: '#AE4039', fontSize: 12, fontWeight: '700', lineHeight: 18, marginTop: 12 },
  chartTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  chartRange: { color: colors.muted, fontSize: 11, fontWeight: '600' },
  chart: { height: 170, flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-around', marginTop: 17, paddingHorizontal: 3, borderBottomWidth: 1, borderColor: colors.line },
  barColumn: { flex: 1, alignItems: 'center', minWidth: 28 },
  plot: { width: '100%', height: 142, position: 'relative' },
  zeroLine: { position: 'absolute', left: 0, right: 0, bottom: 17, height: 1, backgroundColor: colors.line },
  zeroLineNegative: { backgroundColor: '#D8AAA4' },
  bar: { position: 'absolute', left: '50%', marginLeft: -3, width: 6, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  positiveBar: { backgroundColor: '#2F8A70' },
  negativeBar: { backgroundColor: '#D97868', borderTopLeftRadius: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  dateLabel: { color: colors.muted, fontSize: 8, marginTop: 2 },
  monthEndLabel: { color: colors.muted, fontSize: 7, fontWeight: '800', marginTop: 2 },
  chartLegend: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12 },
  legendDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#2F8A70' },
  inputRow: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderColor: colors.line },
  lastInputRow: { borderBottomWidth: 0 },
  inputLabel: { color: colors.muted, fontSize: 12, flex: 1 },
  inputValue: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  methodNote: { marginTop: 10, lineHeight: 18 },
});
