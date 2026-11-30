import 'react-native-url-polyfill/auto';
import { SafeAsyncStorage } from '../../../../../packages/utils/src/storage/safe-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { ServenticaEnvironment } from '../../../../../packages/config/src';

/**
 * Custom fetch wrapper for React Native:
 * Some endpoints (like /auth/v1/otp returning 200 OK with empty body or Content-Length: 0/2)
 * cause React Native's XMLHttpRequest / fetch polyfill to return an empty string,
 * triggering "JSON Parse error: Unexpected end of input" in supabase-js.
 * This wrapper intercepts empty responses and guarantees valid JSON `{}`.
 */
const customFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : (input && 'url' in input) ? (input as any).url : '';
  const response = await fetch(input, init);
  
  // Only intercept empty auth OTP responses where React Native's fetch returns empty body
  if (url && typeof url === 'string' && url.includes('/auth/v1/otp')) {
    response.json = async () => {
      try {
        const text = await response.text();
        if (!text || text.trim() === '') {
          return {};
        }
        return JSON.parse(text);
      } catch {
        return {};
      }
    };
  }

  return response;
};

/**
 * SERVENTICA — Centralized Supabase Client for React Native
 * Configured with AsyncStorage for persistent sessions, token refreshing,
 * OAuth redirect detection, and mobile diagnostic headers.
 */
export const supabase = createClient(
  ServenticaEnvironment.supabase.url,
  ServenticaEnvironment.supabase.anonKey,
  {
    auth: {
      storage: SafeAsyncStorage as any,
      autoRefreshToken: process.env.NODE_ENV !== 'test',
      persistSession: process.env.NODE_ENV !== 'test',
      detectSessionInUrl: false, // Handled manually via React Native Linking
    },
    global: {
      fetch: customFetch,
      headers: {
        'X-Client-Info': 'serventica-customer-mobile',
        'X-Platform': Platform.OS,
        'X-App-Version': '0.0.1',
      },
    },
  }
);
