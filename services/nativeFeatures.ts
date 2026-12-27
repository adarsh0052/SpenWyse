import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

type SpenWyseNativeApi = {
  updateWidget: (todayLimit: number, todaySpent: number) => void;
  openNotificationAccessSettings?: () => void;
  hasNotificationAccess?: () => Promise<boolean>;
  getPaymentNotifications?: () => Promise<Array<{key:string;packageName:string;title?:string;text?:string;source?:'notification'|'sms';amount?:number;direction?:'expense'|'income';merchant?:string;receivedAt:number}>>;
  clearPaymentNotification?: (key:string) => void;
  getPaymentCaptureDiagnostics?: () => Promise<PaymentCaptureDiagnostics>;
  clearPaymentCaptureDebugText?: () => void;
  reportPaymentNotificationUpload?: (key: string, packageName: string, status: string, errorText: string | null) => void;
};

export type PaymentCaptureDiagnostics = {
  notificationAccessEnabled: boolean;
  listenerConnected: boolean;
  lastReceivedPackage: string;
  lastReceivedAt: number;
  lastPackageAllowed: boolean;
  lastParseResult: string;
  lastCapturedText: string;
  lastUploadStatus: string;
  lastUploadError: string;
  lastUploadPackage: string;
  lastUploadAt: number;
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

export async function hasSmsCapturePermission() {
  if (Platform.OS !== 'android') return false;
  return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
}

export async function getPaymentNotifications() {
  if (Platform.OS !== 'android' || !native?.getPaymentNotifications) return [];
  return native.getPaymentNotifications();
}

export function clearPaymentNotification(key: string) {
  if (Platform.OS === 'android') native?.clearPaymentNotification?.(key);
}

export function hasNativePaymentCaptureModule() {
  return Platform.OS === 'android' && Boolean(native?.getPaymentCaptureDiagnostics);
}

export async function getPaymentCaptureDiagnostics() {
  if (!hasNativePaymentCaptureModule() || !native?.getPaymentCaptureDiagnostics) return null;
  return native.getPaymentCaptureDiagnostics();
}

export function clearPaymentCaptureDebugText() {
  if (Platform.OS === 'android') native?.clearPaymentCaptureDebugText?.();
}

export function reportPaymentNotificationUpload(key: string, packageName: string, status: string, errorText?: string | null) {
  if (Platform.OS === 'android') native?.reportPaymentNotificationUpload?.(key, packageName, status, errorText ?? null);
}

