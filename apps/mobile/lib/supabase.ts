import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { authStorage } from './auth-storage';
import { env } from './env';

// 앱 전체에서 Supabase 클라이언트는 이것 하나만 써요. (담당: D)
// 처음 부를 때 만들어서, .env가 비어 있어도 앱 화면은 뜨게 했어요.
let client: SupabaseClient | null = null;
let appStateBound = false;

function bindAppStateAutoRefresh(supabase: SupabaseClient) {
  if (appStateBound || Platform.OS === 'web') return;
  appStateBound = true;
  if (AppState.currentState === 'active') {
    void supabase.auth.startAutoRefresh();
  }
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}

export function getSupabase(): SupabaseClient {
  if (!client) {
    if (!env.supabaseUrl || !env.supabaseKey) {
      throw new Error(
        'apps/mobile/.env에 EXPO_PUBLIC_SUPABASE_URL과 EXPO_PUBLIC_SUPABASE_KEY를 채워주세요.',
      );
    }
    client = createClient(env.supabaseUrl, env.supabaseKey, {
      auth: {
        storage: authStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
    bindAppStateAutoRefresh(client);
  }
  return client;
}
