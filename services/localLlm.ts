import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const LOCAL_MODEL = process.env.EXPO_PUBLIC_OLLAMA_MODEL || 'qwen3:1.7b';

export function localLlmBaseUrl() {
  const configured = process.env.EXPO_PUBLIC_OLLAMA_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (Platform.OS === 'web') return 'http://localhost:11434';
  const hostUri = (Constants.expoConfig as any)?.hostUri
    || (Constants as any).manifest2?.extra?.expoClient?.hostUri
    || (Constants as any).manifest?.debuggerHost
    || '';
  let host = '';
  try { host = new URL(String(hostUri).includes('://') ? String(hostUri) : `http://${hostUri}`).hostname; } catch { host = ''; }
  if (host && host !== 'localhost' && host !== '127.0.0.1') return `http://${host}:11434`;
  return 'http://localhost:11434';
}

function unavailableError(baseUrl: string) {
  return new Error(`The local AI model (${LOCAL_MODEL}) is unavailable at ${baseUrl}. Start Ollama on this computer. For a phone, connect it to the same Wi-Fi and allow Ollama access from the local network.`);
}

async function ollamaChat(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, format?: 'json', maxTokens = 220) {
  const baseUrl = localLlmBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LOCAL_MODEL,
        messages,
        stream: false,
        ...(format ? { format } : {}),
        options: { temperature: 0.25, num_ctx: 4096, num_predict: maxTokens },
      }),
    });
  } catch {
    throw unavailableError(baseUrl);
  }
  if (!response.ok) {
    const details = await response.text().catch(() => '');
    if (response.status === 404) throw new Error(`Ollama could not find ${LOCAL_MODEL}. Run “ollama pull ${LOCAL_MODEL}” on this computer.`);
    throw new Error(`The local AI request failed (${response.status}). ${details.slice(0, 180)}`);
  }
  const result = await response.json();
  const content = result?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('The local AI model returned an empty reply. Please try again.');
  return content.trim();
}

export async function localLlmJson<T>(system: string, user: string, maxTokens = 260): Promise<T> {
  const content = await ollamaChat([{ role: 'system', content: system }, { role: 'user', content: user }], 'json', maxTokens);
  try {
    const clean = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    return JSON.parse(clean) as T;
  } catch {
    throw new Error('The local AI returned an unreadable response. Please rephrase your question and try again.');
  }
}

export async function localLlmText(system: string, user: string, maxTokens = 180): Promise<string> {
  return ollamaChat([{ role: 'system', content: system }, { role: 'user', content: user }], undefined, maxTokens);
}
