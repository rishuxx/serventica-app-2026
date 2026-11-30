import { Session, User } from '@supabase/supabase-js';
import { Linking } from 'react-native';
import { supabase } from '../lib/supabase/client';
import { AuthErrorMapper, NormalizedAuthError } from '../../../../packages/utils/src';

export interface AuthActionResult<T = any> {
  success: boolean;
  data?: T;
  error?: NormalizedAuthError;
}

/**
 * SERVENTICA — Authentication Service
 * Clean rebuild with Google OAuth, GitHub OAuth, and Twilio OTP.
 */
export class ServenticaAuthService {
  private linkingListenerSub: any = null;

  async getSession(): Promise<Session | null> {
    try {
      const { data } = await supabase.auth.getSession();
      return data?.session || null;
    } catch {
      return null;
    }
  }

  /**
   * Request Phone OTP via Supabase Auth + Twilio
   */
  async requestPhoneOtp(rawPhone: string): Promise<AuthActionResult<{ phone: string }>> {
    try {
      // Normalize to E.164 (+91XXXXXXXXXX)
      const digits = rawPhone.replace(/\D/g, '');
      const cleanDigits = digits.length > 10 ? digits.slice(-10) : digits;
      const formattedPhone = `+91${cleanDigits}`;

      console.log('[authService] Triggering live OTP for:', formattedPhone);

      const { data, error } = await supabase.auth.signInWithOtp({
        phone: formattedPhone,
      });

      if (error) {
        console.error('[authService] signInWithOtp error:', error);
        return {
          success: false,
          error: AuthErrorMapper.map(error),
        };
      }

      return {
        success: true,
        data: { phone: formattedPhone },
      };
    } catch (err: any) {
      console.error('[authService] requestPhoneOtp exception:', err);
      return {
        success: false,
        error: AuthErrorMapper.map(err),
      };
    }
  }

  /**
   * Verify 6-digit Phone OTP via Supabase Auth
   */
  async verifyPhoneOtp(
    rawPhone: string,
    token: string
  ): Promise<AuthActionResult<{ session: Session | null; user: User | null }>> {
    try {
      const digits = rawPhone.replace(/\D/g, '');
      const cleanDigits = digits.length > 10 ? digits.slice(-10) : digits;
      const formattedPhone = `+91${cleanDigits}`;
      const cleanToken = token.trim();

      console.log('[authService] Verifying OTP for:', formattedPhone, 'token:', cleanToken);

      const res = await supabase.auth.verifyOtp({
        phone: formattedPhone,
        token: cleanToken,
        type: 'sms',
      });
      console.log('[authService] Raw verifyOtp response:', JSON.stringify(res));

      const { data, error } = res;

      if (error) {
        console.error('[authService] verifyOtp error:', error);
        return {
          success: false,
          error: AuthErrorMapper.map(error),
        };
      }

      return {
        success: true,
        data: {
          session: data.session,
          user: data.user,
        },
      };
    } catch (err: any) {
      console.error('[authService] verifyPhoneOtp exception:', err);
      return {
        success: false,
        error: AuthErrorMapper.map(err),
      };
    }
  }

  /**
   * Parse auth tokens from redirect URL
   */
  private parseUrlTokens(url: string): { accessToken: string | null; refreshToken: string | null } {
    try {
      const parsedUrl = new URL(url);
      const hash = parsedUrl.hash.startsWith('#') ? parsedUrl.hash.substring(1) : parsedUrl.hash;
      const hashParams = new URLSearchParams(hash);
      const queryParams = parsedUrl.searchParams;

      const accessToken = hashParams.get('access_token') || queryParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token') || queryParams.get('refresh_token');

      return { accessToken, refreshToken };
    } catch {
      return { accessToken: null, refreshToken: null };
    }
  }

  /**
   * Generic OAuth Provider sign-in flow (Google, GitHub, etc.)
   */
  private async signInWithOAuthProvider(
    provider: 'google' | 'github'
  ): Promise<AuthActionResult<{ session: Session | null; user: User | null }>> {
    try {
      const redirectUri = 'serventica://auth/callback';

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: redirectUri,
          skipBrowserRedirect: true,
        },
      });

      if (error || !data?.url) {
        return {
          success: false,
          error: AuthErrorMapper.map(error || `Failed to initiate ${provider} Sign In.`),
        };
      }

      // Set up deep link listener before opening the URL
      const linkPromise = new Promise<{ session: Session | null; user: User | null }>((resolve, reject) => {
        let timeout: any = null;

        const handleUrl = async (event: { url: string }) => {
          if (event.url && event.url.startsWith('serventica://')) {
            if (this.linkingListenerSub) {
              this.linkingListenerSub.remove();
              this.linkingListenerSub = null;
            }
            if (timeout) clearTimeout(timeout);

            const { accessToken, refreshToken } = this.parseUrlTokens(event.url);
            if (accessToken && refreshToken) {
              const { data: sessionData, error: sessionErr } = await supabase.auth.setSession({
                access_token: accessToken,
                refresh_token: refreshToken,
              });

              if (sessionErr) {
                reject(sessionErr);
              } else {
                resolve({ session: sessionData.session, user: sessionData.user });
              }
            } else {
              reject(new Error('No auth tokens found in callback.'));
            }
          }
        };

        this.linkingListenerSub = Linking.addEventListener('url', handleUrl);

        // 2 minute timeout
        timeout = setTimeout(() => {
          if (this.linkingListenerSub) {
            this.linkingListenerSub.remove();
            this.linkingListenerSub = null;
          }
        }, 120000);
      });

      // Open OAuth in system browser
      await Linking.openURL(data.url);

      // Wait for callback
      const result = await linkPromise;
      return {
        success: true,
        data: result,
      };
    } catch (err: any) {
      console.error(`[authService] ${provider} sign in error:`, err);
      return {
        success: false,
        error: AuthErrorMapper.map(err),
      };
    }
  }

  /**
   * Google OAuth sign-in flow
   */
  async signInWithGoogle(): Promise<AuthActionResult<{ session: Session | null; user: User | null }>> {
    return this.signInWithOAuthProvider('google');
  }

  /**
   * GitHub OAuth sign-in flow
   */
  async signInWithGithub(): Promise<AuthActionResult<{ session: Session | null; user: User | null }>> {
    return this.signInWithOAuthProvider('github');
  }

  onAuthStateChange(
    callback: (event: string, session: Session | null) => void
  ): { data: { subscription: { unsubscribe: () => void } } } {
    try {
      return supabase.auth.onAuthStateChange(callback as any);
    } catch {
      return { data: { subscription: { unsubscribe: () => {} } } };
    }
  }

  async signOut(): Promise<void> {
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.warn('[authService] signOut error:', e);
    }
  }
}

export const authService = new ServenticaAuthService();
export default authService;
