export type AppType = 'servetnica-app' | 'serv-partner';

export type NotificationCategory =
  | 'booking'
  | 'request'
  | 'message'
  | 'payment'
  | 'reminder'
  | 'promotion'
  | 'system';

export type NotificationPriority = 'low' | 'default' | 'high';

export const NOTIFICATION_EVENTS = {
  // Customer events
  BOOKING_CREATED: 'BOOKING_CREATED',
  PARTNER_ASSIGNED: 'PARTNER_ASSIGNED',
  BOOKING_ACCEPTED: 'BOOKING_ACCEPTED',
  PARTNER_EN_ROUTE: 'PARTNER_EN_ROUTE',
  ARRIVING_SOON: 'ARRIVING_SOON',
  PARTNER_ARRIVED: 'PARTNER_ARRIVED',
  SERVICE_STARTED: 'SERVICE_STARTED',
  SERVICE_COMPLETED: 'SERVICE_COMPLETED',
  WEIGHT_RECONCILIATION_REQUIRED: 'WEIGHT_RECONCILIATION_REQUIRED',
  BOOKING_CANCELLED: 'BOOKING_CANCELLED',
  BOOKING_RESCHEDULED: 'BOOKING_RESCHEDULED',
  PAYMENT_SUCCESS: 'PAYMENT_SUCCESS',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  REFUND_INITIATED: 'REFUND_INITIATED',
  REFUND_COMPLETED: 'REFUND_COMPLETED',

  // Partner events
  NEW_SERVICE_REQUEST: 'NEW_SERVICE_REQUEST',
  BOOKING_ASSIGNED: 'BOOKING_ASSIGNED',
  OFFER_EXPIRED: 'OFFER_EXPIRED',
  CUSTOMER_CANCELLED_BOOKING: 'CUSTOMER_CANCELLED_BOOKING',
  PAYOUT_INITIATED: 'PAYOUT_INITIATED',
  PAYOUT_COMPLETED: 'PAYOUT_COMPLETED',
  PAYOUT_FAILED: 'PAYOUT_FAILED',
  VERIFICATION_APPROVED: 'VERIFICATION_APPROVED',
  VERIFICATION_REJECTED: 'VERIFICATION_REJECTED',

  // Shared events
  MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
  SERVICE_REMINDER: 'SERVICE_REMINDER',
  OFFER_PUBLISHED: 'OFFER_PUBLISHED',
  SYSTEM_ANNOUNCEMENT: 'SYSTEM_ANNOUNCEMENT',
} as const;

export type NotificationEventType =
  (typeof NOTIFICATION_EVENTS)[keyof typeof NOTIFICATION_EVENTS];

export const ANDROID_CHANNELS = {
  BOOKING_UPDATES: 'booking_updates',
  SERVICE_REQUESTS: 'service_requests_v2',
  MESSAGES: 'messages',
  PAYMENTS: 'payments',
  REMINDERS: 'reminders',
  PROMOTIONS: 'promotions',
  SYSTEM_UPDATES: 'system_updates',
} as const;

export const ALLOWED_DESTINATIONS = [
  'home',
  'booking-details',
  'active-tracking',
  'notifications',
  'notification-settings',
  'partner-radar',
  'partner-active-job',
  'partner-earnings',
  'partner-verification',
  'chat',
] as const;

export type AllowedDestination = (typeof ALLOWED_DESTINATIONS)[number];
