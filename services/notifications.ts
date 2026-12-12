import { Platform } from 'react-native';
import Constants from 'expo-constants';

const isExpoGo = Constants.appOwnership === 'expo';

// Only require expo-notifications when NOT in Expo Go — avoids the
// module-load-time crash caused by expo-notifications' internal
// push token listener side effect.
let Notifications: typeof import('expo-notifications') | null = null;
if (!isExpoGo && Platform.OS !== 'web') {
  Notifications = require('expo-notifications');
}

// Set up handling behavior when the app is running in the foreground (only on mobile, and not Expo Go)
if (Platform.OS !== 'web' && !isExpoGo && Notifications) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

// Zomato/Swiggy-style creative daily reminder notification templates
const REMINDER_COPY = [
  {
    title: "Where did the money go today? 💸",
    body: "Don't let your cash do a vanishing act. Take 10 seconds to log today's expenses!"
  },
  {
    title: "Psst... forgot something? 🤫",
    body: "Your wallet is waiting! Log your transactions now to keep your daily spend limit accurate."
  },
  {
    title: "Wallet: 'I'm feeling ignored...' 🥲",
    body: "Be a good friend. Feed me today's expenses so I can calculate your safe-to-spend limit."
  },
  {
    title: "Keep the budget streak alive! 🔥",
    body: "You're doing amazing. Log today's spends to update your streak!"
  },
  {
    title: "Did you buy another coffee today? ☕",
    body: "Or a tasty treat? Log it in SpenWyse and stay in control of your budget!"
  }
];

export async function requestNotificationPermissions() {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return false;
  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    return finalStatus === 'granted';
  } catch (error) {
    console.log('Error requesting notification permissions:', error);
    return false;
  }
}

export async function scheduleDailyReminder(hour = 20, minute = 0) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return false;
  try {
    const hasPermission = await requestNotificationPermissions();
    if (!hasPermission) {
      console.log('Notification permission not granted, skipping reminder scheduling');
      return false;
    }

    await cancelDailyReminder();

    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Close out today in SpenWyse',
        body: 'Review today’s spending and choose what to save or roll into the days ahead.',
        sound: true,
        data: { kind: 'daily-checkin', path: '/checkin' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
      },
    });
    console.log(`Daily reminder scheduled successfully for ${hour}:${minute.toString().padStart(2, '0')}`);
    return true;
  } catch (error) {
    console.log('Error scheduling daily reminder:', error);
    return false;
  }
}

export async function cancelDailyReminder() {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const reminderIds = scheduled
      .filter((item) => item.content.data?.kind === 'daily-checkin' || item.content.data?.kind === 'daily-reminder')
      .map((item) => item.identifier);
    await Promise.all(reminderIds.map((id) => Notifications!.cancelScheduledNotificationAsync(id)));
  } catch (error) {
    console.log('Error cancelling daily reminder:', error);
  }
}

export async function scheduleCommitmentReminder(id: string, title: string, amount: number, dueDate: string) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return false;
  try {
    const [year, month, day] = dueDate.split('-').map(Number);
    const due = new Date(year, month - 1, day, 9, 0, 0, 0);
    if (!Number.isFinite(due.getTime()) || due.getTime() <= Date.now()) return false;
    if (!(await requestNotificationPermissions())) return false;
    const trigger: import('expo-notifications').DateTriggerInput = { type: 'date' as import('expo-notifications').SchedulableTriggerInputTypes.DATE, date: due };
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${title} is due today`,
        body: `Planned amount: ₹${Math.round(amount).toLocaleString('en-IN')}. Open SpenWyse to review your cash flow.`,
        sound: true,
        data: { kind: 'commitment-due', commitmentId: id, path: '/' },
      },
      trigger,
    });
    return true;
  } catch (error) {
    console.log('Error scheduling commitment reminder:', error);
    return false;
  }
}

export async function cancelCommitmentReminder(id: string) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const matching = scheduled.filter((item) => item.content.data?.kind === 'commitment-due' && item.content.data?.commitmentId === id);
    await Promise.all(matching.map((item) => Notifications!.cancelScheduledNotificationAsync(item.identifier)));
  } catch (error) {
    console.log('Error cancelling commitment reminder:', error);
  }
}

export async function scheduleSharedGoalContributionReminder(planId: string, goalId: string, title: string, amount: number, dueDate: string) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return false;
  try {
    const [year, month, day] = dueDate.split('-').map(Number);
    const due = new Date(year, month - 1, day, 9, 0, 0, 0);
    if (!Number.isFinite(due.getTime()) || due.getTime() <= Date.now()) return false;
    if (!(await requestNotificationPermissions())) return false;
    await cancelSharedGoalContributionReminder(planId);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `Contribution due · ${title}`,
        body: `Review your planned ₹${Math.round(amount).toLocaleString('en-IN')} contribution in SpendWise. Nothing is reserved until you confirm.`,
        sound: true,
        data: { kind: 'shared-goal-contribution', sharedGoalId: goalId, planId, path: '/shared-goals' },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: due },
    });
    return true;
  } catch (error) {
    console.log('Error scheduling shared goal reminder:', error);
    return false;
  }
}

export async function cancelSharedGoalContributionReminder(planId: string) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return;
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    const matching = scheduled.filter((item) => item.content.data?.kind === 'shared-goal-contribution' && item.content.data?.planId === planId);
    await Promise.all(matching.map((item) => Notifications!.cancelScheduledNotificationAsync(item.identifier)));
  } catch (error) {
    console.log('Error cancelling shared goal reminder:', error);
  }
}

export function subscribeToNotificationResponses(callback: (data: Record<string, unknown>) => void) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return { remove: () => undefined };
  return Notifications.addNotificationResponseReceivedListener((response) => {
    callback(response.notification.request.content.data as Record<string, unknown>);
  });
}

export async function getLastNotificationData(): Promise<Record<string, unknown> | null> {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return null;
  try {
    const response = await Notifications.getLastNotificationResponseAsync();
    if (response) await Notifications.clearLastNotificationResponseAsync();
    return response?.notification.request.content.data as Record<string, unknown> | undefined || null;
  } catch {
    return null;
  }
}

export async function triggerDailyLimitExceeded(spentToday: number, dailyLimit: number, userName?: string) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return;
  if (!Number.isFinite(spentToday) || !Number.isFinite(dailyLimit) || spentToday <= dailyLimit) return;
  try {
    const hasPermission = await requestNotificationPermissions();
    if (!hasPermission) return;

    const name = userName ? userName.trim().split(' ')[0] : 'buddy';
    const diff = spentToday - dailyLimit;
    const formattedDiff = diff.toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const messages = [
      {
        title: `Control, ${name}, control! 😱`,
        body: `You crossed today's safe-to-spend limit by ₹${formattedDiff}. Let's take it easy on the wallet now!`
      },
      {
        title: "Wallet: 'I'm tired, boss...' 🥲",
        body: `You just went over today's safe-to-spend limit by ₹${formattedDiff}. Time for a budget detox?`
      },
      {
        title: "Budget has left the chat 💀",
        body: `You are ₹${formattedDiff} over today's safe-to-spend limit. Time to lock that card!`
      }
    ];

    const randomMsg = messages[Math.floor(Math.random() * messages.length)];

    await Notifications.scheduleNotificationAsync({
      content: {
        title: randomMsg.title,
        body: randomMsg.body,
        sound: true,
      },
      trigger: null,
    });
  } catch (error) {
    console.log('Error triggering daily limit exceeded notification:', error);
  }
}

export async function triggerBudgetWarning(spentThisMonth: number, monthlyIncome: number) {
  if (Platform.OS === 'web' || isExpoGo || !Notifications) return;
  if (!Number.isFinite(spentThisMonth) || !Number.isFinite(monthlyIncome) || monthlyIncome <= 0) return;
  try {
    const hasPermission = await requestNotificationPermissions();
    if (!hasPermission) return;

    const percent = Math.round((spentThisMonth / monthlyIncome) * 100);
    const messages = [
      {
        title: 'Monthly budget reminder',
        body: `You have spent ${percent}% of your ₹${monthlyIncome.toLocaleString('en-IN')} monthly income (₹${spentThisMonth.toLocaleString('en-IN')}). This is separate from today's safe-to-spend limit.`
      },
      {
        title: 'Monthly budget reminder',
        body: `Monthly spending is at ${percent}% of your ₹${monthlyIncome.toLocaleString('en-IN')} income. This is separate from today's safe-to-spend limit.`
      }
    ];

    const randomMsg = messages[Math.floor(Math.random() * messages.length)];

    await Notifications.scheduleNotificationAsync({
      content: {
        title: randomMsg.title,
        body: randomMsg.body,
        sound: true,
      },
      trigger: null,
    });
  } catch (error) {
    console.log('Error triggering budget warning notification:', error);
  }
}
