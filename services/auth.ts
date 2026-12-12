import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { Platform } from 'react-native';

import { supabase } from './supabase';

WebBrowser.maybeCompleteAuthSession();

export const ensureProfileExists = async () => {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return;

  const { data: existingProfile } =
    await supabase
      .from('profiles')
      .select('id')
      .eq('id', user.id)
      .maybeSingle();

  if (existingProfile) return;

  const { error } = await supabase
    .from('profiles')
    .insert({
      id: user.id,

      full_name:
        user.user_metadata?.full_name || '',



      avatar_url:
        user.user_metadata?.avatar_url || '',

      email:
        user.email || '',

      last_processed_month:
        new Date().getMonth() + 1,

      last_processed_year:
        new Date().getFullYear(),

      reward_pending: false,
    });

    if (error) {
      console.log(
        'Profile Creation Error Full:',
        JSON.stringify(error, null, 2)
      );
      return;
    } else {
    console.log('Profile Created');
  }
};

const routeUser = async () => {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return;

  const { data: profile } =
    await supabase
      .from('profiles')
      .select(
        'onboarding_completed'
      )
      .eq('id', user.id)
      .single();

  if (
    profile?.onboarding_completed
  ) {
    router.replace('/(tabs)');
  } else {
    router.replace('/user-type');
  }
};

export const signInWithGoogle = async (): Promise<{ error?: string }> => {
  if (Platform.OS === 'web') {
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}/` : undefined;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    return error ? { error: error.message } : {};
  }

  const { data, error } =
    await supabase.auth.signInWithOAuth({
      provider: 'google',

      options: {
        redirectTo: 'spenwyse://auth',

        skipBrowserRedirect: true,
      },
    });

  if (error || !data?.url) {
    console.log('OAuth Error:', error);
    return { error: error?.message || 'Google sign-in could not be started.' };
  }

  const result =
    await WebBrowser.openAuthSessionAsync(
      data.url,
      'spenwyse://auth'
    );

  if (result.type !== 'success') {
    return result.type === 'cancel' ? {} : { error: 'Google sign-in did not complete. Please try again.' };
  }

  const url = result.url;
  const callback = new URL(url);
  const query = new URLSearchParams(callback.search);
  const fragment = new URLSearchParams(callback.hash.replace(/^#/, ''));
  const getParam = (key: string) => query.get(key) || fragment.get(key);
  const providerError = getParam('error_description') || getParam('error');
  if (providerError) return { error: providerError };

  // PKCE FLOW
  const code = getParam('code');

  if (code) {
    const {
      error: exchangeError,
    } =
      await supabase.auth.exchangeCodeForSession(
        code
      );

    if (exchangeError) {
      console.log(
        'Exchange Error:',
        exchangeError
      );
      return { error: exchangeError.message };
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session) return { error: 'Google sign-in completed, but SpenWyse could not save the session. Please try again.' };

    await ensureProfileExists();
    await routeUser();

    return {};
  }

  // TOKEN FALLBACK FLOW
  const accessToken = getParam('access_token');
  const refreshToken = getParam('refresh_token');

  if (!accessToken || !refreshToken) {
    console.log(
      'No tokens or code found in redirect URL'
    );

    return { error: 'Google did not return a sign-in session.' };
  }

  const {
    error: sessionError,
  } = await supabase.auth.setSession({
    access_token: accessToken,

    refresh_token: refreshToken,
  });

  if (sessionError) {
    console.log(
      'Session Error:',
      sessionError
    );

    return { error: sessionError.message };
  }

  await ensureProfileExists();
  await routeUser();
  return {};
};
