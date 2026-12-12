import { NativeModules, Platform } from 'react-native';

export async function extractReceiptText(uri: string) {
  if (Platform.OS === 'android') {
    const native = NativeModules.SpenWyseNative as { extractReceiptText?: (value: string) => Promise<string> } | undefined;
    if (!native?.extractReceiptText) throw new Error('Receipt OCR is unavailable in this Android build. Rebuild the app to enable it.');
    return native.extractReceiptText(uri);
  }
  if (Platform.OS === 'web') {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try { const { data } = await worker.recognize(uri); return data.text; }
    finally { await worker.terminate(); }
  }
  throw new Error('Receipt OCR is available on Android and web. You can still add this transaction manually.');
}
