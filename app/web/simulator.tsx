import { COLORS } from '../../constants/colors';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { getRemainingDaysInMonth, normalizeMoney, sumMoney } from '../../services/finance';
import { calculateDailyLimit } from '../../services/budgetEngine';
import { refreshBudgetOverview } from '../../services/budgetRepository';
import { supabase } from '../../services/supabase';
import { localLlmJson, localLlmText, LOCAL_MODEL } from '../../services/localLlm';

type BudgetVisual =
  | { kind: 'pool_impact'; currentPool: number; projectedPool: number; currentLimit: number; projectedLimit: number }
  | { kind: 'daily_limit'; currentLimit: number; projectedLimit: number; targetLabel: string; periodTotal?: number; windowDays?: number }
  | { kind: 'saving_timeline'; target: number; days: number | null; todayContribution: number; futureDailyContribution: number; availableThisMonth: number };
type Message = { id: string; from: 'user' | 'assistant'; text: string; visual?: BudgetVisual };
type Interpretation = { intent: 'scenario' | 'balance' | 'projection' | 'saving_timeline' | 'help' | 'clarify' | 'unsupported'; action: 'spend' | 'avoid' | 'save' | 'none'; amount: number | null; count: number; balanceType: string; category: string; allocationTitle: string; targetPeriod: 'weekend' | 'after_days' | 'after_week' | 'next_week' | 'none'; waitDays: number | null; compareScope: 'today' | 'pool' | 'none'; replyLead: string; clarification: string; helpText: string };
const money = (value: number) => `₹${Math.round(Math.max(value, 0)).toLocaleString('en-IN')}`;

function normalizeInterpretation(value: any): Interpretation {
  const intents = ['scenario', 'balance', 'projection', 'saving_timeline', 'help', 'clarify', 'unsupported'];
  if (!value || !intents.includes(value.intent)) throw new Error('The local AI could not interpret that question. Please rephrase it and try again.');
  const targets = ['weekend', 'after_days', 'after_week', 'next_week', 'none'];
  const scope = ['today', 'pool', 'none'];
  const actions = ['spend', 'avoid', 'save', 'none'];
  const amount = value.amount == null ? null : Number(value.amount);
  const waitDays = value.waitDays == null ? null : Number(value.waitDays);
  return {
    intent: value.intent,
    action: actions.includes(value.action) ? value.action : 'none',
    amount: amount !== null && Number.isFinite(amount) && amount > 0 ? amount : null,
    count: Number.isFinite(Number(value.count)) ? Math.max(1, Math.min(31, Math.floor(Number(value.count)))) : 1,
    balanceType: String(value.balanceType || 'none'),
    category: String(value.category || ''),
    allocationTitle: String(value.allocationTitle || ''),
    targetPeriod: targets.includes(value.targetPeriod) ? value.targetPeriod : 'none',
    waitDays: waitDays !== null && Number.isFinite(waitDays) ? Math.max(0, Math.floor(waitDays)) : null,
    compareScope: scope.includes(value.compareScope) ? value.compareScope : 'none',
    replyLead: String(value.replyLead || ''),
    clarification: String(value.clarification || ''),
    helpText: String(value.helpText || ''),
  };
}

function makeReply(parsed: Interpretation, overview: any, daysLeft: number, categoryTotals: Record<string, number>): Message {
  const pool = normalizeMoney(overview?.month?.pool_remaining);
  const todaySpent = normalizeMoney(overview?.today?.flexible_spent);
  const todayLimit = normalizeMoney(overview?.today?.daily_limit);
  const amount = parsed.amount || 0;
  const count = Math.max(1, Math.min(parsed.count || 1, 31));
  let answer = String(parsed.replyLead || '').trim();
  let visual: BudgetVisual | undefined;

  if (parsed.intent === 'clarify') {
    answer = parsed.clarification || 'Could you add the amount or clarify which balance you mean?';
  } else if (parsed.intent === 'unsupported') {
    answer = 'I can help with your SpendWise budget, spending, savings goals, and purchase scenarios. What would you like to check?';
  } else if (parsed.intent === 'help') {
    answer = parsed.helpText || 'I can explain your daily limit, monthly pool, savings goals, and check-ins. Which one do you want to know about?';
  } else if (parsed.intent === 'saving_timeline') {
    if (amount <= 0) {
      answer = parsed.clarification || 'What savings amount are you aiming for?';
    } else {
      const target = amount * count;
      let simulatedPool = pool;
      let accumulated = 0;
      let daysToTarget: number | null = null;
      let todayContribution = 0;
      let futureDailyContribution = 0;
      for (let elapsed = 0; elapsed < daysLeft && accumulated < target; elapsed += 1) {
        const dayLimit = elapsed === 0
          ? todayLimit
          : calculateDailyLimit(simulatedPool, daysLeft - elapsed);
        const spentThatDay = elapsed === 0 ? todaySpent : 0;
        const availableToSave = Math.min(Math.max(dayLimit - spentThatDay, 0), simulatedPool);
        if (elapsed === 0) todayContribution = availableToSave;
        if (elapsed === 1) futureDailyContribution = availableToSave;
        if (availableToSave <= 0) continue;
        const amountSaved = Math.min(availableToSave, target - accumulated);
        accumulated += amountSaved;
        simulatedPool = Math.max(simulatedPool - amountSaved, 0);
        if (accumulated >= target) daysToTarget = elapsed + 1;
      }

      if (daysToTarget === null) {
        answer = `Saving ₹${money(target)} from this month’s pool isn’t possible under that assumption. You can set aside up to ${money(accumulated)} this month; the next month starts with its own pool.`;
      } else {
        answer = `If you set aside all of today’s remaining limit (${money(todayContribution)}) and keep saving each day’s full allowance, you could reach ${money(target)} in about ${daysToTarget} days. Future limits recalculate as money moves to savings; this assumes no additional spending.`;
      }
      visual = { kind: 'saving_timeline', target, days: daysToTarget, todayContribution, futureDailyContribution, availableThisMonth: accumulated };
    }
  } else if (parsed.intent === 'projection') {
    const now = new Date();
    const weekday = now.getDay();
    let waitDays = 0;
    let windowDays = 1;
    let targetDate = new Date(now);
    if (parsed.targetPeriod === 'none') {
      answer = parsed.clarification || 'Which day or period should I project for?';
    } else if (parsed.targetPeriod === 'weekend') {
      waitDays = weekday === 0 || weekday === 6 ? 0 : 6 - weekday;
      windowDays = weekday === 0 ? 1 : 2;
      targetDate.setDate(now.getDate() + waitDays);
    } else if (parsed.targetPeriod === 'after_week') {
      waitDays = 7;
      targetDate.setDate(now.getDate() + waitDays);
    } else if (parsed.targetPeriod === 'next_week') {
      waitDays = (8 - weekday) % 7 || 7;
      targetDate.setDate(now.getDate() + waitDays);
    } else {
      waitDays = Math.max(0, Math.min(parsed.waitDays || 0, 31));
      targetDate.setDate(now.getDate() + waitDays);
    }

    if (parsed.targetPeriod !== 'none') {
      const daysAtTarget = daysLeft - waitDays;
      if (daysAtTarget <= 0) {
        answer = 'That date falls in a new month. Each month has its own independent starting pool, so this month’s unused balance won’t carry over. Set the next month’s budget to project its limit.';
      } else {
        const futureLimit = calculateDailyLimit(pool, daysAtTarget);
        const periodTotal = Math.min(pool, futureLimit * Math.min(windowDays, daysAtTarget));
        const targetLabel = targetDate.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
        if (parsed.targetPeriod === 'weekend') {
          answer = `If you make no further purchases before the weekend, the projected limit on ${targetLabel} is ${money(futureLimit)} per day. Across ${Math.min(windowDays, daysAtTarget)} weekend day${Math.min(windowDays, daysAtTarget) === 1 ? '' : 's'}, that’s about ${money(periodTotal)} total, assuming the remaining pool is spread evenly through month-end. Your pool stays at ${money(pool)} until you spend or save. This is a preview only.`;
        } else {
          answer = `If you make no purchases for ${waitDays} day${waitDays === 1 ? '' : 's'}, your projected daily limit on ${targetLabel} is ${money(futureLimit)}. Your pool remains ${money(pool)} and is divided across ${daysAtTarget} remaining day${daysAtTarget === 1 ? '' : 's'} in the month. This is a preview only.`;
        }
        if (parsed.targetPeriod === 'weekend') {
          visual = { kind: 'daily_limit', currentLimit: todayLimit, projectedLimit: futureLimit, targetLabel, periodTotal, windowDays: Math.min(windowDays, daysAtTarget) };
        }
      }
    }
  } else if (parsed.intent === 'scenario' && amount > 0) {
    const isAvoided = parsed.action === 'avoid';
    const change = amount * count * (isAvoided ? 1 : -1);
    const projectedPool = Math.max(pool + change, 0);
    const afterToday = Math.max(daysLeft - 1, 0);
    const currentLimit = calculateDailyLimit(pool, afterToday);
    const projectedLimit = calculateDailyLimit(projectedPool, afterToday);
    const actionText = parsed.action === 'avoid' ? 'Avoided spend' : parsed.action === 'save' ? 'Moved to savings' : 'Planned spend';
    if (parsed.balanceType === 'affordability') {
      const available = parsed.compareScope === 'today' ? Math.max(todayLimit - todaySpent, 0) : pool;
      const scope = parsed.compareScope === 'today' ? 'remaining daily limit' : 'flexible monthly pool';
      answer = `${money(amount * count)} ${available >= amount * count ? 'fits within' : 'exceeds'} your ${scope} of ${money(available)}. After the purchase, the flexible pool would be ${money(projectedPool)}. Preview only; no expense has been recorded.`;
    } else {
      answer = `${answer ? `${answer} ` : ''}${actionText}: ${money(amount * count)}. Your pool would be ${money(projectedPool)} and your future daily limit ${money(currentLimit)} → ${money(projectedLimit)}. Preview only; nothing has changed.`;
    }
    if (parsed.balanceType !== 'affordability') {
      visual = { kind: 'pool_impact', currentPool: pool, projectedPool, currentLimit, projectedLimit };
    }
  } else if (parsed.intent === 'scenario') {
    answer = parsed.clarification || 'What amount should I use for that scenario?';
  } else if (parsed.intent === 'balance') {
    const remainingDays = Math.max(daysLeft - 1, 1);
    const futureLimit = calculateDailyLimit(pool, remainingDays);
    switch (parsed.balanceType) {
      case 'savings':
        answer = `${answer ? `${answer} ` : ''}This month’s savings: ${money(normalizeMoney(overview?.month?.saved_total))}. Available pool: ${money(pool)}.`;
        break;
      case 'income':
        answer = `${answer ? `${answer} ` : ''}Monthly income: ${money(normalizeMoney(overview?.profile?.monthly_income))}. Flexible pool: ${money(pool)}.`;
        break;
      case 'monthly_spent':
        answer = `${answer ? `${answer} ` : ''}Logged this month: ${money(normalizeMoney(overview?.profile?.current_month_spent))}. Flexible pool remaining: ${money(pool)}.`;
        break;
      case 'category_spent':
        answer = `${answer ? `${answer} ` : ''}${parsed.category} spending this month: ${money(categoryTotals[parsed.category] || 0)}.`;
        break;
      case 'category_highest': {
        const [category, total] = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1])[0] || ['No categories logged', 0];
        answer = total > 0 ? `Your highest-spend category this month is ${category} at ${money(total)}.` : 'You have no expenses logged this month yet.';
        break;
      }
      case 'locker_total': {
        const locked = sumMoney((overview?.savingsGoals || []).map((item: any) => item.balance));
        answer = `You have ${money(locked)} saved toward ${overview?.savingsGoals?.length || 0} savings goals. Goal balances carry across months.`;
        break;
      }
      case 'locker_named': {
        const goals = overview?.savingsGoals || [];
        const match = parsed.allocationTitle ? goals.find((item: any) => String(item.title || '').toLowerCase().includes(parsed.allocationTitle.toLowerCase())) : null;
        answer = match ? `${match.title} has ${money(normalizeMoney(match.balance))} saved toward ${money(normalizeMoney(match.target_amount))}.` : parsed.allocationTitle ? `I couldn’t find a goal matching “${parsed.allocationTitle}”. Your current goals are ${goals.length ? goals.map((item: any) => `${item.title} (${money(normalizeMoney(item.balance))})`).join(', ') : 'empty'}.` : `Your current goals are ${goals.length ? goals.map((item: any) => `${item.title} (${money(normalizeMoney(item.balance))})`).join(', ') : 'empty'}.`;
        break;
      }
      case 'average_daily_spent': {
        const spentThisMonth = normalizeMoney(overview?.profile?.current_month_spent);
        const elapsedDays = new Date().getDate();
        answer = `Your average logged spending is ${money(spentThisMonth / Math.max(elapsedDays, 1))} per day across ${elapsedDays} elapsed day${elapsedDays === 1 ? '' : 's'} this month.`;
        break;
      }
      case 'today_limit':
        answer = `${answer ? `${answer} ` : ''}Today’s limit is ${money(todayLimit)}; logged spend is ${money(todaySpent)}, leaving ${money(Math.max(todayLimit - todaySpent, 0))}.`;
        break;
      case 'affordability':
        answer = `${answer ? `${answer} ` : ''}Tell me the purchase amount and whether you mean today’s remaining limit or the full monthly pool.`;
        break;
      default:
        answer = `${answer ? `${answer} ` : ''}Available pool: ${money(pool)}. Logged spend today: ${money(todaySpent)}. Projected daily limit after today: ${money(futureLimit)}.`;
    }
  }

  return { id: `${Date.now()}-${Math.random()}`, from: 'assistant', text: answer || 'I can help with that budget question. Try adding a little more detail.', visual };
}

export default function SimulatorScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [categoryTotals, setCategoryTotals] = useState<Record<string, number>>({});
  const [thinking, setThinking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await refreshBudgetOverview();
      setOverview(data);
      const start = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`;
      const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
      const { data: expenses, error: expenseError } = await supabase
        .from('expenses')
        .select('category, amount')
        .eq('user_id', data.profile.id)
        .gte('expense_day', start)
        .lte('expense_day', today);
      if (expenseError) throw expenseError;
      const totals: Record<string, number> = {};
      (expenses || []).forEach((expense: any) => { totals[expense.category] = (totals[expense.category] || 0) + normalizeMoney(expense.amount); });
      setCategoryTotals(totals);
    } catch (error) {
      console.warn('Scenario inputs could not be loaded', error);
    } finally {
      setLoading(false);
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const pool = normalizeMoney(overview?.month?.pool_remaining);
  const todaySpent = normalizeMoney(overview?.today?.flexible_spent);
  const daysLeft = getRemainingDaysInMonth();
  const suggestedPrompts = useMemo(() => ['If I spend nothing until the weekend, what can I spend?', 'Can I afford ₹500 for dinner?', 'How much is left in my pool?'], []);

  const ask = async (question = draft) => {
    const clean = question.trim();
    if (!clean || loading || thinking || !overview) return;
    Keyboard.dismiss();
    const userMessage: Message = { id: `${Date.now()}-user`, from: 'user', text: clean };
    setMessages((current) => [...current, userMessage]);
    setDraft('');
    setThinking(true);
    try {
      const recentQuestions = messages.filter((message) => message.from === 'user').slice(-5).map((message) => message.text);
      const parsedResult = await localLlmJson<any>(
        `You interpret questions for a personal budget simulator. Return JSON with intent, action, amount, count, balanceType, category, allocationTitle, targetPeriod, waitDays, compareScope, replyLead, clarification, and helpText. intent is scenario, balance, projection, saving_timeline, help, clarify, or unsupported. action is spend, avoid, save, or none. Extract only amounts and counts explicitly in the current question. For affordability, compareScope is today when the purchase is for an immediate daily expense like lunch or dinner, or when the user says today; compareScope is pool for larger or undated purchases unless they explicitly ask about the monthly pool. For “can I afford 5000 for my lunch?” use scenario, spend, amount 5000, balanceType affordability, compareScope today. Do not answer with financial calculations. Use a short neutral replyLead, never an approving phrase when a purchase may exceed the budget. Use null for unknown numbers, empty strings for unknown text, and “none” for unknown enums.`,
        JSON.stringify({ question: clean, recentQuestions }),
        220,
      );
      const parsed = normalizeInterpretation(parsedResult);
      if (!parsed || !['scenario', 'balance', 'projection', 'saving_timeline', 'help', 'clarify', 'unsupported'].includes(parsed.intent)) {
        throw new Error('The local AI could not interpret that question. Please rephrase it and try again.');
      }
      const factualReply = makeReply(parsed, overview, daysLeft, categoryTotals);
      const naturalReply = await localLlmText(
        `You are SpenWyse's local budget assistant. Write the final reply to the user's question using only the verified calculation below. Preserve every amount and comparison exactly. If a purchase exceeds the requested limit, say that clearly; never start with “Sure thing” or imply it is affordable. Do not introduce bank balances, income, or facts not in the calculation. Be conversational and concise, in one to three sentences.`,
        JSON.stringify({ question: clean, verifiedCalculation: factualReply.text }),
        180,
      );
      setMessages((current) => [...current, { ...factualReply, text: naturalReply }]);
    } catch (error: any) {
      console.warn('Local AI request failed', error);
      const reason = error?.message || 'The local AI could not answer. Start Ollama and try again.';
      setMessages((current) => [...current, { id: `${Date.now()}-error`, from: 'assistant', text: reason }]);
    } finally {
      setThinking(false);
    }
  };

  if (Platform.OS === 'web') {
    return <ScrollView style={web.page} contentContainerStyle={web.content} keyboardShouldPersistTaps="handled">
      <View style={web.header}><Text style={web.title}>Purchase simulator</Text><Text style={web.status}>{loading ? 'Loading budget…' : overview ? `Local AI · ${LOCAL_MODEL}` : 'Budget unavailable'}</Text></View>
      {!overview && !loading ? <Text style={web.error}>Could not load your budget. Refresh the page to try again.</Text> : null}
      <View style={web.columns}>
        <View style={web.main}>
          <View style={web.panel}>
            {messages.length === 0 ? <>
              <Text style={web.sectionTitle}>Explore a scenario</Text>
              <Text style={web.note}>Try a question about a purchase, your remaining budget, or waiting until later in the month.</Text>
              <View style={web.suggestions}>{suggestedPrompts.map(prompt => <Pressable key={prompt} onPress={() => void ask(prompt)} style={web.suggestion}><Text style={web.suggestionText}>{prompt}</Text><Ionicons name="arrow-forward" size={16} color="#176B58" /></Pressable>)}</View>
            </> : <ScrollView style={web.thread} contentContainerStyle={{ gap: 12 }}>
              {messages.map(message => <View key={message.id} style={[web.message, message.from === 'user' ? web.userMessage : web.assistantMessage]}>
                <Text style={[web.messageText, message.from === 'user' && web.userText]}>{message.text}</Text>
                {message.visual?.kind === 'pool_impact' ? <View style={web.impact}><View><Text style={web.metricLabel}>POOL NOW</Text><Text style={web.metricValue}>{money(message.visual.currentPool)}</Text></View><Ionicons name="arrow-forward" size={16} color="#71817B"/><View><Text style={web.metricLabel}>AFTER</Text><Text style={web.metricValue}>{money(message.visual.projectedPool)}</Text></View><View><Text style={web.metricLabel}>DAILY LIMIT</Text><Text style={web.metricValue}>{money(message.visual.currentLimit)} → {money(message.visual.projectedLimit)}</Text></View></View> : null}
                {message.visual?.kind === 'daily_limit' ? <View style={web.impact}><Text style={web.metricLabel}>DAILY LIMIT</Text><Text style={web.metricValue}>{money(message.visual.currentLimit)} → {money(message.visual.projectedLimit)}</Text><Text style={web.note}>{message.visual.targetLabel}{message.visual.periodTotal !== undefined ? ` · ${message.visual.windowDays} days · ${money(message.visual.periodTotal)} total` : ''}</Text></View> : null}
                {message.visual?.kind === 'saving_timeline' ? <View style={web.impact}><Text style={web.metricLabel}>SAVINGS TARGET</Text><Text style={web.metricValue}>{money(message.visual.target)} · {message.visual.days === null ? 'Not this month' : `${message.visual.days} days`}</Text><Text style={web.note}>Available this month: {money(message.visual.availableThisMonth)}</Text></View> : null}
              </View>)}
              {thinking ? <View style={web.thinking}><ActivityIndicator color="#176B58"/><Text style={web.note}>Working through the scenario…</Text></View> : null}
            </ScrollView>}
            <View style={web.composer}><TextInput value={draft} onChangeText={setDraft} placeholder="Ask a budget question or describe a purchase" placeholderTextColor="#87958F" style={web.input} multiline onSubmitEditing={() => void ask()} returnKeyType="send"/><Pressable disabled={!draft.trim()||loading||thinking} onPress={() => void ask()} style={[web.send,(!draft.trim()||loading||thinking)&&{opacity:.5}]}><Ionicons name="arrow-up" size={19} color="white"/></Pressable></View>
          </View>
        </View>
        <View style={web.aside}>
          <View style={web.poolCard}><Text style={web.poolLabel}>FLEXIBLE POOL</Text><Text style={web.poolValue}>{money(pool)}</Text><Text style={web.poolNote}>{daysLeft} days remain this month</Text></View>
          <View style={web.sideCard}><Text style={web.sideTitle}>Today</Text><View style={web.sideRow}><Text style={web.sideLabel}>Daily limit</Text><Text style={web.sideValue}>{money(normalizeMoney(overview?.dailyLimit))}</Text></View><View style={web.sideRow}><Text style={web.sideLabel}>Spent today</Text><Text style={web.sideValue}>{money(todaySpent)}</Text></View><View style={web.sideRow}><Text style={web.sideLabel}>Remaining today</Text><Text style={web.sideValue}>{money(Math.max(0,normalizeMoney(overview?.dailyLimit)-todaySpent))}</Text></View></View>
          <View style={web.sideCard}><Text style={web.sideTitle}>What-if only</Text><Text style={web.note}>Scenarios are previews. They don’t create expenses or change your budget.</Text></View>
        </View>
      </View>
    </ScrollView>;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor="#F6F5F0" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 8) }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={styles.backButton}><Ionicons name="arrow-back" size={21} color="#202C2A" /></Pressable>
        <View style={styles.headerCopy}><Text style={styles.title}>Ask SpenWyse</Text><Text style={styles.subtitle}>Your budget, answered clearly</Text></View>
      </View>

      <KeyboardAvoidingView style={styles.body} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={8}>
        <ScrollView style={styles.messages} contentContainerStyle={styles.messageContent} keyboardShouldPersistTaps="handled">
          {loading ? <Text style={styles.statusText}>Loading your budget…</Text> : !overview ? <Text style={styles.statusText}>Couldn’t load your budget. Go back and try again.</Text> : null}
          {messages.length === 0 && overview ? <>
            <Text style={styles.sectionLabel}>Try a question</Text>
            <View style={styles.suggestions}>{suggestedPrompts.map((prompt) => <Pressable key={prompt} onPress={() => void ask(prompt)} style={styles.suggestion}><Text style={styles.suggestionText}>{prompt}</Text><Ionicons name="arrow-up-outline" size={15} color={COLORS.secondary} /></Pressable>)}</View>
            <View style={styles.currentBalance}><Text style={styles.balanceLabel}>AVAILABLE IN YOUR POOL</Text><Text style={styles.balanceValue}>{money(pool)}</Text><Text style={styles.balanceNote}>{daysLeft} days left this month · {money(todaySpent)} spent today</Text></View>
          </> : null}
          {messages.map((message) => <View key={message.id} style={[styles.messageWrap, message.from === 'user' ? styles.userWrap : styles.assistantWrap]}>
            <View style={[styles.bubble, message.from === 'user' ? styles.userBubble : styles.assistantBubble]}><Text style={[styles.bubbleText, message.from === 'user' && styles.userBubbleText]}>{message.text}</Text></View>
            {message.visual?.kind === 'pool_impact' ? <View style={styles.chartCard}>
              <Text style={styles.chartTitle}>POOL IMPACT</Text>
              <View style={styles.metricPair}><View style={styles.metric}><Text style={styles.metricLabel}>Pool now</Text><Text style={styles.metricValue}>{money(message.visual.currentPool)}</Text></View><Ionicons name="arrow-forward" size={16} color="#6C7975"/><View style={styles.metric}><Text style={styles.metricLabel}>After scenario</Text><Text style={[styles.metricValue, styles.projected]}>{money(message.visual.projectedPool)}</Text></View></View>
              <View style={styles.barsBlock}>
                <View style={styles.barLine}><Text style={styles.barLabel}>Now</Text><View style={styles.visualTrack}><View style={[styles.visualFill, { width: `${Math.max(3, message.visual.currentPool / Math.max(message.visual.currentPool, message.visual.projectedPool, 1) * 100)}%` }]} /></View></View>
                <View style={styles.barLine}><Text style={styles.barLabel}>Scenario</Text><View style={styles.visualTrack}><View style={[styles.visualFill, styles.projectedFill, { width: `${Math.max(3, message.visual.projectedPool / Math.max(message.visual.currentPool, message.visual.projectedPool, 1) * 100)}%` }]} /></View></View>
              </View>
              <View style={styles.limitRow}><Text style={styles.metricLabel}>Future daily limit</Text><Text style={styles.limitValues}>{money(message.visual.currentLimit)} → <Text style={styles.projected}>{money(message.visual.projectedLimit)}</Text></Text></View>
            </View> : null}
            {message.visual?.kind === 'daily_limit' ? <View style={styles.insightCard}>
              <Text style={styles.insightEyebrow}>DAILY LIMIT</Text>
              <View style={styles.insightColumns}>
                <View style={styles.insightMetric}><Text style={styles.metricLabel}>Today</Text><Text style={styles.metricValue}>{money(message.visual.currentLimit)}</Text></View>
                <Ionicons name="arrow-forward" size={17} color={COLORS.secondary} />
                <View style={styles.insightMetric}><Text style={styles.metricLabel}>{message.visual.targetLabel}</Text><Text style={[styles.metricValue, styles.projected]}>{money(message.visual.projectedLimit)}</Text></View>
              </View>
              {message.visual.periodTotal !== undefined ? <Text style={styles.insightNote}>{message.visual.windowDays} day weekend estimate: {money(message.visual.periodTotal)} total</Text> : null}
            </View> : null}
            {message.visual?.kind === 'saving_timeline' ? <View style={styles.insightCard}>
              <View style={styles.insightTopline}><Text style={styles.insightEyebrow}>SAVINGS TARGET</Text><Text style={styles.timelineDays}>{message.visual.days === null ? 'Not this month' : `${message.visual.days} day${message.visual.days === 1 ? '' : 's'}`}</Text></View>
              <Text style={styles.timelineTarget}>{money(message.visual.target)}</Text>
              <View style={styles.timelineTrack}><View style={[styles.timelineFill, { width: `${Math.max(3, Math.min(100, message.visual.availableThisMonth / Math.max(message.visual.target, 1) * 100))}%` }]} /></View>
              <Text style={styles.insightNote}>{message.visual.days === null ? `This month’s pool supports saving up to ${money(message.visual.availableThisMonth)} under this assumption.` : `Today: up to ${money(message.visual.todayContribution)} · following days: about ${money(message.visual.futureDailyContribution)} per day`}</Text>
            </View> : null}
          </View>)}
          {thinking ? <View style={styles.thinking}><ActivityIndicator size="small" color={COLORS.secondary} /><Text style={styles.thinkingText}>Thinking through your question…</Text></View> : null}
        </ScrollView>

        <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <TextInput value={draft} onChangeText={setDraft} placeholder="Ask about spending or a balance" placeholderTextColor="#6C7975" style={styles.input} multiline maxLength={180} onSubmitEditing={() => void ask()} returnKeyType="send" />
          <Pressable accessibilityRole="button" accessibilityLabel="Send question" disabled={!draft.trim() || loading || thinking} onPress={() => void ask()} style={[styles.sendButton, (!draft.trim() || loading || thinking) && styles.sendDisabled]}>{thinking ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="arrow-up" size={21} color="#FFFFFF" />}</Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  header: { minHeight: 66, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: '#E2E7E3', backgroundColor: '#F6F5F0' },
  backButton: { width: 42, height: 42, borderRadius: 15, backgroundColor: '#F6F5F0', justifyContent: 'center', alignItems: 'center' },
  headerCopy: { flex: 1 },
  title: { color: '#202C2A', fontSize: 19, lineHeight: 24, fontWeight: '700' },
  subtitle: { color: '#6C7975', fontSize: 12, marginTop: 2 },
  body: { flex: 1 },
  messages: { flex: 1 },
  messageContent: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 20 },
  statusText: { color: '#6C7975', marginTop: 18, textAlign: 'center', fontSize: 13 },
  sectionLabel: { color: COLORS.text, fontSize: 13, fontWeight: '700', marginTop: 4, marginBottom: 10 },
  suggestions: { gap: 8 },
  suggestion: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E7E3', paddingHorizontal: 14, borderRadius: 14 },
  suggestionText: { color: '#202C2A', fontSize: 13, fontWeight: '600' },
  currentBalance: { backgroundColor: COLORS.primary, borderRadius: 21, padding: 18, marginTop: 16 },
  balanceLabel: { color: '#F6F5F0', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  balanceValue: { color: '#FFFFFF', fontSize: 31, fontWeight: '800', marginTop: 5 },
  balanceNote: { color: '#F6F5F0', fontSize: 12, marginTop: 5 },
  messageWrap: { maxWidth: '91%', marginTop: 16 },
  userWrap: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  assistantWrap: { alignSelf: 'flex-start' },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12 },
  userBubble: { backgroundColor: COLORS.primary, borderBottomRightRadius: 5 },
  assistantBubble: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E7E3', borderBottomLeftRadius: 5 },
  bubbleText: { color: '#202C2A', fontSize: 13, lineHeight: 19 },
  userBubbleText: { color: '#FFFFFF' },
  chartCard: { width: '100%', minWidth: 285, backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E2E7E3', padding: 15, marginTop: 9 },
  insightCard: { width: '100%', backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E2E7E3', padding: 16, marginTop: 9 },
  insightTopline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  insightEyebrow: { color: '#6C7975', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  insightColumns: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  insightMetric: { flex: 1 },
  insightNote: { color: '#6C7975', fontSize: 11, lineHeight: 16, marginTop: 12 },
  timelineDays: { color: COLORS.primary, fontSize: 13, fontWeight: '800' },
  timelineTarget: { color: COLORS.text, fontSize: 25, fontWeight: '800', marginTop: 7 },
  timelineTrack: { height: 8, borderRadius: 5, backgroundColor: '#E2E7E3', overflow: 'hidden', marginTop: 10 },
  timelineFill: { height: '100%', borderRadius: 5, backgroundColor: COLORS.positive },
  chartTitle: { color: '#6C7975', fontSize: 9, fontWeight: '700', letterSpacing: 1 },
  metricPair: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  metric: { flex: 1 },
  metricLabel: { color: '#6C7975', fontSize: 10 },
  metricValue: { color: '#202C2A', fontSize: 16, fontWeight: '700', marginTop: 3 },
  projected: { color: COLORS.secondary },
  barsBlock: { gap: 8, marginTop: 14 },
  barLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barLabel: { width: 54, color: '#6C7975', fontSize: 10 },
  visualTrack: { flex: 1, height: 9, borderRadius: 5, backgroundColor: '#E2E7E3', overflow: 'hidden' },
  visualFill: { height: '100%', borderRadius: 5, backgroundColor: COLORS.secondary },
  projectedFill: { backgroundColor: COLORS.primary },
  limitRow: { borderTopWidth: 1, borderTopColor: '#E2E7E3', paddingTop: 12, marginTop: 13, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  limitValues: { color: '#202C2A', fontSize: 12, fontWeight: '700' },
  thinking: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 12, marginTop: 14, backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border },
  thinkingText: { color: COLORS.muted, fontSize: 12 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 16, paddingTop: 11, borderTopWidth: 1, borderTopColor: '#E2E7E3', backgroundColor: '#F6F5F0' },
  input: { flex: 1, minHeight: 48, maxHeight: 100, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E7E3', borderRadius: 17, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 11, color: '#202C2A', fontSize: 14 },
  sendButton: { width: 46, height: 46, borderRadius: 16, backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.45 },
});

const web = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F4F7F4' }, content: { width: '100%', maxWidth: 1280, alignSelf: 'center', paddingHorizontal: 32, paddingTop: 28, paddingBottom: 40 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }, title: { fontSize: 27, fontWeight: '800', color: '#18302D' }, status: { fontSize: 10, fontWeight: '700', color: '#176B58', backgroundColor: '#E8F2EC', paddingHorizontal: 11, paddingVertical: 7, borderRadius: 20 },
  error: { color: '#9D3F35', backgroundColor: '#FCECE9', padding: 12, borderRadius: 11, marginBottom: 12 }, columns: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 15 }, main: { flex: 1, minWidth: 420 }, aside: { width: 310, maxWidth: '100%', gap: 13 }, panel: { backgroundColor: 'white', borderWidth: 1, borderColor: '#E2EAE4', borderRadius: 17, padding: 20 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#18302D' }, note: { fontSize: 11, color: '#71817B', lineHeight: 17, marginTop: 5 }, suggestions: { gap: 9, marginTop: 17 }, suggestion: { minHeight: 48, borderWidth: 1, borderColor: '#E2EAE4', borderRadius: 11, paddingHorizontal: 13, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }, suggestionText: { flex: 1, fontSize: 11, color: '#344740', fontWeight: '600' },
  thread: { maxHeight: 510, minHeight: 180 }, message: { maxWidth: '90%', padding: 14, borderRadius: 14 }, userMessage: { alignSelf: 'flex-end', backgroundColor: '#176B58' }, assistantMessage: { alignSelf: 'flex-start', backgroundColor: '#F4F7F4', borderWidth: 1, borderColor: '#E2EAE4' }, messageText: { fontSize: 12, lineHeight: 18, color: '#18302D' }, userText: { color: 'white' }, impact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, backgroundColor: 'white', borderWidth: 1, borderColor: '#DCE7DF', padding: 13, borderRadius: 11, marginTop: 10 }, metricLabel: { fontSize: 8, letterSpacing: 0.8, fontWeight: '800', color: '#71817B' }, metricValue: { fontSize: 13, fontWeight: '800', color: '#176B58', marginTop: 5 }, thinking: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 15 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, paddingTop: 15, marginTop: 14, borderTopWidth: 1, borderTopColor: '#E8EEEA' }, input: { flex: 1, minHeight: 48, maxHeight: 110, borderWidth: 1, borderColor: '#DCE6DF', borderRadius: 11, paddingHorizontal: 13, paddingVertical: 12, color: '#18302D', fontSize: 12, backgroundColor: '#FBFCFA' }, send: { width: 42, height: 42, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#176B58' },
  poolCard: { backgroundColor: '#155F50', padding: 19, borderRadius: 16 }, poolLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 1, color: '#C9E3D8' }, poolValue: { fontSize: 28, fontWeight: '800', color: 'white', marginTop: 9 }, poolNote: { fontSize: 10, color: '#D4E7DF', marginTop: 4 }, sideCard: { padding: 17, borderRadius: 15, borderWidth: 1, borderColor: '#E2EAE4', backgroundColor: 'white' }, sideTitle: { fontSize: 13, fontWeight: '800', color: '#18302D', marginBottom: 8 }, sideRow: { minHeight: 37, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#EFF2EF' }, sideLabel: { fontSize: 10, color: '#71817B' }, sideValue: { fontSize: 10, fontWeight: '800', color: '#18302D' },
});


