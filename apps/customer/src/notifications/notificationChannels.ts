import { NativeModules, Platform } from 'react-native';

export const CUSTOMER_CHANNELS = {
  BOOKING_UPDATES: 'booking_updates',
  MESSAGES: 'messages',
  PAYMENTS: 'payments',
  REMINDERS: 'reminders',
  PROMOTIONS: 'promotions',
  SYSTEM_UPDATES: 'system_updates',
} as const;

let channelsInitialized = false;

export async function ensureCustomerNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android' || channelsInitialized) return;
  if (!NativeModules.NotifeeApiModule) return;
  channelsInitialized = true;

  const notifeeModule = require('@notifee/react-native');
  const notifee = notifeeModule.default;
  const { AndroidImportance } = notifeeModule;

  await Promise.all([
    notifee.createChannel({
      id: CUSTOMER_CHANNELS.BOOKING_UPDATES,
      name: 'Booking & Service Updates',
      description: 'Partner assignment, arrival, and service status updates',
      importance: AndroidImportance.HIGH,
      vibration: true,
    }),
    notifee.createChannel({
      id: CUSTOMER_CHANNELS.MESSAGES,
      name: 'Partner Messages',
      description: 'Chat messages from your assigned service partner',
      importance: AndroidImportance.HIGH,
      vibration: true,
    }),
    notifee.createChannel({
      id: CUSTOMER_CHANNELS.PAYMENTS,
      name: 'Payments & Refunds',
      description: 'Payment confirmations, failures, and refund updates',
      importance: AndroidImportance.DEFAULT,
    }),
    notifee.createChannel({
      id: CUSTOMER_CHANNELS.REMINDERS,
      name: 'Service Reminders',
      description: 'Upcoming scheduled booking reminders',
      importance: AndroidImportance.DEFAULT,
    }),
    notifee.createChannel({
      id: CUSTOMER_CHANNELS.PROMOTIONS,
      name: 'Offers & Promotions',
      description: 'Discounts, loyalty rewards, and recommendations',
      importance: AndroidImportance.LOW,
    }),
    notifee.createChannel({
      id: CUSTOMER_CHANNELS.SYSTEM_UPDATES,
      name: 'Account & System Updates',
      description: 'Security alerts and important service announcements',
      importance: AndroidImportance.DEFAULT,
    }),
  ]);
}
