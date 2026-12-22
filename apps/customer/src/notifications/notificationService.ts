import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { supabase } from '../lib/supabase/client';
import { CUSTOMER_CHANNELS, ensureCustomerNotificationChannels } from './notificationChannels';

const DEVICE_ID_STORAGE_KEY = '@serventica/customer_device_id';
const APP_TYPE = 'servetnica-app';

function hasNativePushModules(): boolean {
  return Boolean(NativeModules.RNFBAppModule && NativeModules.NotifeeApiModule);
}

function getNotifee() {
  return require('@notifee/react-native') as typeof import('@notifee/react-native');
}

function getRNFBMessaging() {
  return require('@react-native-firebase/messaging') as typeof import('@react-native-firebase/messaging');
}

export interface ForegroundNotificationPayload {
  id: string;
  title: string;
  body: string;
  category?: string;
  data: Record<string, string>;
}

export type NotificationNavigationHandler = (data: Record<string, string>) => void;
export type ForegroundBannerHandler = (payload: ForegroundNotificationPayload) => void;

const ALLOWED_DESTINATIONS = new Set([
  'home',
  'booking-details',
  'active-tracking',
  'notifications',
  'notification-settings',
  'chat',
]);

async function getOrCreateDeviceId(): Promise<string> {
  const existing = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
  if (existing) return existing;
  const generated = `cust_${Platform.OS}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
  return generated;
}

/**
 * Must be called at app entry point (index.js) outside React component tree.
 */
export function registerCustomerBackgroundNotificationHandler(): void {
  if (!hasNativePushModules()) {
    console.warn('[CustomerNotificationService] Native push modules unavailable (Expo Go); skipping background handler.');
    return;
  }

  void ensureCustomerNotificationChannels();
  const { getMessaging, setBackgroundMessageHandler } = getRNFBMessaging();
  const notifeePkg = getNotifee();
  const notifee = notifeePkg.default;
  const { EventType } = notifeePkg;

  const messagingInstance = getMessaging();

  setBackgroundMessageHandler(messagingInstance, async () => {
    await ensureCustomerNotificationChannels();
  });

  notifee.onBackgroundEvent(async ({ type, detail }) => {
    if (type === EventType.PRESS && detail.notification?.data) {
      const notificationId = detail.notification.data.notificationId as string | undefined;
      if (notificationId) {
        await supabase
          .from('notifications')
          .update({ opened_at: new Date().toISOString(), read_at: new Date().toISOString() })
          .eq('id', notificationId);
      }
    }
  });
}

class CustomerNotificationService {
  private tokenRefreshUnsub: (() => void) | null = null;
  private foregroundMessageUnsub: (() => void) | null = null;
  private openedAppUnsub: (() => void) | null = null;
  private notifeeForegroundUnsub: (() => void) | null = null;
  private pendingNavigationData: Record<string, string> | null = null;
  private navigationHandler: NotificationNavigationHandler | null = null;
  private bannerHandler: ForegroundBannerHandler | null = null;
  private currentUserId: string | null = null;

  public setNavigationHandler(handler: NotificationNavigationHandler | null): void {
    this.navigationHandler = handler;
    if (handler && this.pendingNavigationData) {
      const data = this.pendingNavigationData;
      this.pendingNavigationData = null;
      this.dispatchNavigation(data);
    }
  }

  public setForegroundBannerHandler(handler: ForegroundBannerHandler | null): void {
    this.bannerHandler = handler;
  }

  public async requestPermission(): Promise<'authorized' | 'denied' | 'provisional'> {
    if (!hasNativePushModules()) return 'denied';

    if (Platform.OS === 'android' && Platform.Version >= 33) {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        return 'denied';
      }
    }

    const { AuthorizationStatus, getMessaging, requestPermission } = getRNFBMessaging();
    const authStatus = await requestPermission(getMessaging());
    if (authStatus === AuthorizationStatus.AUTHORIZED) return 'authorized';
    if (authStatus === AuthorizationStatus.PROVISIONAL) return 'provisional';
    return 'denied';
  }

  public async initializeForUser(userId: string): Promise<void> {
    if (!hasNativePushModules()) return;

    this.currentUserId = userId;
    await ensureCustomerNotificationChannels();

    const permissionStatus = await this.requestPermission();
    await this.syncTokenWithBackend(userId, permissionStatus);

    this.cleanupListeners();

    const {
      getInitialNotification,
      getMessaging,
      onMessage,
      onNotificationOpenedApp,
      onTokenRefresh,
    } = getRNFBMessaging();
    const notifeePkg = getNotifee();
    const notifee = notifeePkg.default;
    const { EventType } = notifeePkg;

    const messagingInstance = getMessaging();

    this.tokenRefreshUnsub = onTokenRefresh(messagingInstance, async (newToken) => {
      if (this.currentUserId) {
        await this.registerToken(this.currentUserId, newToken, permissionStatus);
      }
    });

    this.foregroundMessageUnsub = onMessage(messagingInstance, async (remoteMessage) => {
      const title =
        remoteMessage.notification?.title || (remoteMessage.data?.title as string) || 'Serventica';
      const body = remoteMessage.notification?.body || (remoteMessage.data?.body as string) || '';
      const data = this.stringifyData(remoteMessage.data);

      if (this.bannerHandler) {
        this.bannerHandler({
          id: remoteMessage.messageId || String(Date.now()),
          title,
          body,
          category: data.category,
          data,
        });
      } else {
        await notifee.displayNotification({
          title,
          body,
          data,
          android: {
            channelId: data.channelId || CUSTOMER_CHANNELS.BOOKING_UPDATES,
            pressAction: { id: 'default' },
          },
        });
      }
    });

    this.openedAppUnsub = onNotificationOpenedApp(messagingInstance, (remoteMessage) => {
      if (remoteMessage?.data) {
        this.handleNotificationTap(this.stringifyData(remoteMessage.data));
      }
    });

    this.notifeeForegroundUnsub = notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS && detail.notification?.data) {
        this.handleNotificationTap(this.stringifyData(detail.notification.data as Record<string, any>));
      }
    });

    const initialFcm = await getInitialNotification(messagingInstance);
    if (initialFcm?.data) {
      this.handleNotificationTap(this.stringifyData(initialFcm.data));
    } else {
      const initialNotifee = await notifee.getInitialNotification();
      if (initialNotifee?.notification?.data) {
        this.handleNotificationTap(
          this.stringifyData(initialNotifee.notification.data as Record<string, any>),
        );
      }
    }
  }

  public async deactivateOnLogout(userId: string): Promise<void> {
    this.cleanupListeners();
    this.currentUserId = null;
    try {
      const deviceId = await getOrCreateDeviceId();
      await supabase.rpc('deactivate_device_token', {
        p_user_id: userId,
        p_device_id: deviceId,
        p_app_type: APP_TYPE,
      });
    } catch (err) {
      console.warn('[CustomerNotificationService] Failed to deactivate token on logout:', err);
    }
  }

  private async syncTokenWithBackend(
    userId: string,
    permissionStatus: 'authorized' | 'denied' | 'provisional',
  ): Promise<void> {
    try {
      const { getMessaging, getToken, registerDeviceForRemoteMessages } = getRNFBMessaging();
      const messagingInstance = getMessaging();
      if (Platform.OS === 'ios') {
        await registerDeviceForRemoteMessages(messagingInstance);
      }
      const token = await getToken(messagingInstance);
      if (token) {
        await this.registerToken(userId, token, permissionStatus);
      }
    } catch (err) {
      console.warn('[CustomerNotificationService] FCM token sync skipped:', err);
    }
  }

  private async registerToken(
    userId: string,
    token: string,
    permissionStatus: 'authorized' | 'denied' | 'provisional',
  ): Promise<void> {
    try {
      const deviceId = await getOrCreateDeviceId();
      await supabase.rpc('register_or_refresh_device_token', {
        p_user_id: userId,
        p_platform: Platform.OS === 'ios' ? 'ios' : 'android',
        p_push_token: token,
        p_device_id: deviceId,
        p_device_model: `${Platform.OS}-${Platform.Version}`,
        p_app_version: '1.0.0',
        p_app_type: APP_TYPE,
        p_role: 'customer',
        p_environment: __DEV__ ? 'development' : 'production',
        p_permission_status: permissionStatus,
      });
    } catch (err) {
      console.warn('[CustomerNotificationService] Token registration failed:', err);
    }
  }

  private handleNotificationTap(data: Record<string, string>): void {
    if (data.notificationId) {
      void supabase
        .from('notifications')
        .update({ opened_at: new Date().toISOString(), read_at: new Date().toISOString() })
        .eq('id', data.notificationId);
    }

    if (this.navigationHandler) {
      this.dispatchNavigation(data);
    } else {
      this.pendingNavigationData = data;
    }
  }

  private dispatchNavigation(data: Record<string, string>): void {
    const destination = data.destination || 'notifications';
    if (!ALLOWED_DESTINATIONS.has(destination)) {
      this.navigationHandler?.({ ...data, destination: 'notifications' });
      return;
    }
    this.navigationHandler?.(data);
  }

  private stringifyData(raw?: Record<string, any>): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw) return out;
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined && v !== null) {
        out[k] = String(v);
      }
    }
    return out;
  }

  private cleanupListeners(): void {
    this.tokenRefreshUnsub?.();
    this.foregroundMessageUnsub?.();
    this.openedAppUnsub?.();
    this.notifeeForegroundUnsub?.();
    this.tokenRefreshUnsub = null;
    this.foregroundMessageUnsub = null;
    this.openedAppUnsub = null;
    this.notifeeForegroundUnsub = null;
  }
}

export const customerNotificationService = new CustomerNotificationService();
