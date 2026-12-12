import { NativeModules, Platform } from 'react-native';

type SpenWyseNativeApi = {
  updateWidget: (todayLimit: number, todaySpent: number) => void;
  openNotificationAccessSettings?: () => void;
  hasNotificationAccess?: () => Promise<boolean>;
  getPaymentNotifications?: () => Promise<Array<{key:string;packageName:string;title?:string;text?:string;source?:'notification'|'sms';amount?:number;direction?:'expense'|'income';merchant?:string;receivedAt:number}>>;
  clearPaymentNotification?: (key:string) => void;
};

const native = NativeModules.SpenWyseNative as SpenWyseNativeApi | undefined;

export function updateHomeWidget(dailyLimit: number, todaySpent: number) {
  if (Platform.OS !== 'android' || !native) return;
  native.updateWidget(dailyLimit, todaySpent);
}

export function openNotificationAccessSettings() {
  if (Platform.OS === 'android') native?.openNotificationAccessSettings?.();
}

export async function hasPaymentNotificationAccess() {
  if (Platform.OS !== 'android' || !native?.hasNotificationAccess) return false;
  return native.hasNotificationAccess();
}

export async function getPaymentNotifications() {
  if (Platform.OS !== 'android' || !native?.getPaymentNotifications) return [];
  return native.getPaymentNotifications();
}

export function clearPaymentNotification(key: string) {
  if (Platform.OS === 'android') native?.clearPaymentNotification?.(key);
}

