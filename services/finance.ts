export const getRemainingDaysInMonth = () => {
  const today = new Date();

  const daysInMonth = new Date(
    today.getFullYear(),
    today.getMonth() + 1,
    0
  ).getDate();

  return daysInMonth - today.getDate() + 1;
};

export const normalizeMoney = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const normalized = Number(value.replace(/,/g, '').trim());
    return Number.isFinite(normalized) ? normalized : 0;
  }
  return 0;
};

export const sumMoney = (values: unknown[]): number =>
  values.reduce<number>((total, value) => total + normalizeMoney(value), 0);

type DatedExpense = {
  amount: unknown;
  is_recurring?: boolean | null;
  expense_date?: string | null;
  created_at?: string | null;
};

const localDateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const sumTodayFlexibleSpend = (
  expenses: DatedExpense[],
  today = new Date()
): number => {
  const todayKey = localDateKey(today);
  const todaysFlexibleExpenses = expenses.filter((expense) => {
    const expenseDate = expense.expense_date
      ? expense.expense_date.slice(0, 10)
      : expense.created_at
        ? localDateKey(new Date(expense.created_at))
        : '';

    return expenseDate === todayKey;
  });

  return sumMoney(todaysFlexibleExpenses.map((expense) => expense.amount));
};

export const calculateFinanceSnapshot = ({
  income,
  commitments,
  spent,
}: {
  income: number;
  commitments: number;
  spent: number;
}) => {
  const normalizedIncome = normalizeMoney(income);
  const normalizedCommitments = normalizeMoney(commitments);
  const normalizedSpent = normalizeMoney(spent);

  const remainingDays =
    getRemainingDaysInMonth();

  const flexiblePool =
    normalizedIncome -
    normalizedCommitments -
    normalizedSpent;

  const dailySpendLimit =
    remainingDays > 0
      ? Math.max(
          Math.floor(
            flexiblePool /
              remainingDays
          ),
          0
        )
      : 0;

  const availablePool = Math.max(flexiblePool, 0);
  const overPlanAmount = Math.max(-flexiblePool, 0);

  return {
    income: normalizedIncome,
    commitments: normalizedCommitments,
    spent: normalizedSpent,
    flexiblePool,
    availablePool,
    overPlanAmount,
    remainingDays,
    dailySpendLimit,
  };
};
