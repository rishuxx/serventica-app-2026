import {
  ANDROID_CHANNELS,
  AllowedDestination,
  AppType,
  NOTIFICATION_EVENTS,
  NotificationCategory,
  NotificationEventType,
  NotificationPriority,
} from './notifications.constants';

export interface NotificationTemplate {
  appType: AppType;
  category: NotificationCategory;
  priority: NotificationPriority;
  channelId: string;
  destination: AllowedDestination;
  sound?: string;
  renderTitle: (vars: Record<string, any>) => string;
  renderBody: (vars: Record<string, any>) => string;
}

const TEMPLATES: Record<NotificationEventType, NotificationTemplate> = {
  [NOTIFICATION_EVENTS.BOOKING_CREATED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'booking-details',
    renderTitle: (v) =>
      v.bookingNumber ? `Service placed (${v.bookingNumber})` : 'Service booking placed',
    renderBody: (v) =>
      `Your ${v.serviceName || 'service'} request is confirmed. We are assigning a verified partner.`,
  },
  [NOTIFICATION_EVENTS.PARTNER_ASSIGNED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'active-tracking',
    renderTitle: () => 'Booking confirmed',
    renderBody: (v) =>
      `${v.partnerName || 'Your service partner'} has accepted your booking and will arrive as scheduled.`,
  },
  [NOTIFICATION_EVENTS.BOOKING_ACCEPTED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'active-tracking',
    renderTitle: () => 'Your booking is confirmed',
    renderBody: (v) =>
      `${v.partnerName || 'Your service partner'} accepted your booking.`,
  },
  [NOTIFICATION_EVENTS.PARTNER_EN_ROUTE]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'active-tracking',
    renderTitle: () => 'Partner is on the way',
    renderBody: (v) =>
      `${v.partnerName || 'Your partner'} is heading to your location${v.etaMinutes ? ` (${v.etaMinutes} min away)` : ''}.`,
  },
  [NOTIFICATION_EVENTS.ARRIVING_SOON]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'active-tracking',
    renderTitle: () => 'Partner arriving soon',
    renderBody: () => 'Your service partner is almost at your doorstep.',
  },
  [NOTIFICATION_EVENTS.PARTNER_ARRIVED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'active-tracking',
    renderTitle: () => 'Partner has arrived',
    renderBody: () =>
      'Your service partner is at your doorstep. Share your start OTP when ready.',
  },
  [NOTIFICATION_EVENTS.SERVICE_STARTED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'default',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'active-tracking',
    renderTitle: () => 'Service started',
    renderBody: (v) =>
      `${v.serviceName || 'Your service'} has started.`,
  },
  [NOTIFICATION_EVENTS.SERVICE_COMPLETED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'booking-details',
    renderTitle: () => 'Service completed successfully',
    renderBody: () =>
      'Thank you for choosing Serventica. Tap to view your summary and rate your experience.',
  },
  [NOTIFICATION_EVENTS.WEIGHT_RECONCILIATION_REQUIRED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'booking-details',
    renderTitle: () => 'Laundry weight confirmation needed',
    renderBody: (v) =>
      `Verified weight differs by ${v.deviationPercent ?? ''}% from estimate. Tap to review and confirm.`,
  },
  [NOTIFICATION_EVENTS.BOOKING_CANCELLED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'booking-details',
    renderTitle: () => 'Booking cancelled',
    renderBody: (v) =>
      v.reason || 'Your booking has been cancelled. Tap for details.',
  },
  [NOTIFICATION_EVENTS.BOOKING_RESCHEDULED]: {
    appType: 'servetnica-app',
    category: 'booking',
    priority: 'default',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'booking-details',
    renderTitle: () => 'Booking rescheduled',
    renderBody: (v) =>
      `Your booking has been updated${v.scheduledSlot ? ` to ${v.scheduledSlot}` : ''}.`,
  },
  [NOTIFICATION_EVENTS.PAYMENT_SUCCESS]: {
    appType: 'servetnica-app',
    category: 'payment',
    priority: 'default',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'booking-details',
    renderTitle: () => 'Payment successful',
    renderBody: (v) =>
      `Payment${v.amount ? ` of Rs. ${v.amount}` : ''} was received successfully.`,
  },
  [NOTIFICATION_EVENTS.PAYMENT_FAILED]: {
    appType: 'servetnica-app',
    category: 'payment',
    priority: 'high',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'booking-details',
    renderTitle: () => 'Payment failed',
    renderBody: () => 'Your payment could not be processed. Tap to retry.',
  },
  [NOTIFICATION_EVENTS.REFUND_INITIATED]: {
    appType: 'servetnica-app',
    category: 'payment',
    priority: 'default',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'booking-details',
    renderTitle: () => 'Refund initiated',
    renderBody: (v) =>
      `Your refund${v.amount ? ` of Rs. ${v.amount}` : ''} has been initiated.`,
  },
  [NOTIFICATION_EVENTS.REFUND_COMPLETED]: {
    appType: 'servetnica-app',
    category: 'payment',
    priority: 'default',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'booking-details',
    renderTitle: () => 'Refund completed',
    renderBody: (v) =>
      `Your refund${v.amount ? ` of Rs. ${v.amount}` : ''} has been credited.`,
  },

  // ── PARTNER EVENTS ──────────────────────────────────────────
  [NOTIFICATION_EVENTS.NEW_SERVICE_REQUEST]: {
    appType: 'serv-partner',
    category: 'request',
    priority: 'high',
    channelId: ANDROID_CHANNELS.SERVICE_REQUESTS,
    destination: 'partner-radar',
    sound: 'dispatch_chime',
    renderTitle: () => 'New service request',
    renderBody: (v) =>
      `${v.serviceName || 'New instant job'}${v.payoutAmount ? ` • Earn Rs. ${v.payoutAmount}` : ''}. Tap to accept before it expires.`,
  },
  [NOTIFICATION_EVENTS.BOOKING_ASSIGNED]: {
    appType: 'serv-partner',
    category: 'request',
    priority: 'high',
    channelId: ANDROID_CHANNELS.SERVICE_REQUESTS,
    destination: 'partner-active-job',
    sound: 'dispatch_chime',
    renderTitle: () => 'New booking assigned',
    renderBody: (v) =>
      `You have been assigned ${v.serviceName || 'a new booking'}. Open the app for details.`,
  },
  [NOTIFICATION_EVENTS.OFFER_EXPIRED]: {
    appType: 'serv-partner',
    category: 'request',
    priority: 'low',
    channelId: ANDROID_CHANNELS.SERVICE_REQUESTS,
    destination: 'partner-radar',
    renderTitle: () => 'Service request closed',
    renderBody: () => 'This service request is no longer available.',
  },
  [NOTIFICATION_EVENTS.CUSTOMER_CANCELLED_BOOKING]: {
    appType: 'serv-partner',
    category: 'booking',
    priority: 'high',
    channelId: ANDROID_CHANNELS.BOOKING_UPDATES,
    destination: 'partner-radar',
    renderTitle: () => 'Booking cancelled by customer',
    renderBody: () => 'The customer has cancelled this booking.',
  },
  [NOTIFICATION_EVENTS.PAYOUT_INITIATED]: {
    appType: 'serv-partner',
    category: 'payment',
    priority: 'default',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'partner-earnings',
    renderTitle: () => 'Payout initiated',
    renderBody: (v) =>
      `Your payout${v.amount ? ` of Rs. ${v.amount}` : ''} is being processed.`,
  },
  [NOTIFICATION_EVENTS.PAYOUT_COMPLETED]: {
    appType: 'serv-partner',
    category: 'payment',
    priority: 'default',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'partner-earnings',
    renderTitle: () => 'Payout completed',
    renderBody: (v) =>
      `Rs. ${v.amount || ''} has been settled to your account.`,
  },
  [NOTIFICATION_EVENTS.PAYOUT_FAILED]: {
    appType: 'serv-partner',
    category: 'payment',
    priority: 'high',
    channelId: ANDROID_CHANNELS.PAYMENTS,
    destination: 'partner-earnings',
    renderTitle: () => 'Payout failed',
    renderBody: () => 'There was an issue with your payout. Please check your bank details.',
  },
  [NOTIFICATION_EVENTS.VERIFICATION_APPROVED]: {
    appType: 'serv-partner',
    category: 'system',
    priority: 'high',
    channelId: ANDROID_CHANNELS.SYSTEM_UPDATES,
    destination: 'partner-radar',
    renderTitle: () => 'Account verified',
    renderBody: () => 'Your Serventica Partner profile is approved. You can now go online and accept jobs.',
  },
  [NOTIFICATION_EVENTS.VERIFICATION_REJECTED]: {
    appType: 'serv-partner',
    category: 'system',
    priority: 'high',
    channelId: ANDROID_CHANNELS.SYSTEM_UPDATES,
    destination: 'partner-verification',
    renderTitle: () => 'Verification update required',
    renderBody: (v) =>
      v.reason || 'Please review and re-upload your verification documents.',
  },

  // ── SHARED EVENTS ───────────────────────────────────────────
  [NOTIFICATION_EVENTS.MESSAGE_RECEIVED]: {
    appType: 'servetnica-app',
    category: 'message',
    priority: 'high',
    channelId: ANDROID_CHANNELS.MESSAGES,
    destination: 'chat',
    renderTitle: (v) => v.senderName || 'New message',
    renderBody: (v) => v.messagePreview || 'You have a new message.',
  },
  [NOTIFICATION_EVENTS.SERVICE_REMINDER]: {
    appType: 'servetnica-app',
    category: 'reminder',
    priority: 'default',
    channelId: ANDROID_CHANNELS.REMINDERS,
    destination: 'booking-details',
    renderTitle: () => 'Upcoming service reminder',
    renderBody: (v) =>
      `Your ${v.serviceName || 'scheduled service'} is coming up soon.`,
  },
  [NOTIFICATION_EVENTS.OFFER_PUBLISHED]: {
    appType: 'servetnica-app',
    category: 'promotion',
    priority: 'low',
    channelId: ANDROID_CHANNELS.PROMOTIONS,
    destination: 'home',
    renderTitle: (v) => v.title || 'New offer from Serventica',
    renderBody: (v) => v.body || 'Check out the latest offers in the app.',
  },
  [NOTIFICATION_EVENTS.SYSTEM_ANNOUNCEMENT]: {
    appType: 'servetnica-app',
    category: 'system',
    priority: 'default',
    channelId: ANDROID_CHANNELS.SYSTEM_UPDATES,
    destination: 'notifications',
    renderTitle: (v) => v.title || 'Serventica Update',
    renderBody: (v) => v.body || 'Open the app to view this update.',
  },
};

export function resolveNotificationTemplate(
  eventType: NotificationEventType,
  vars: Record<string, any> = {},
  overrideAppType?: AppType,
) {
  const tpl = TEMPLATES[eventType];
  return {
    appType: overrideAppType ?? tpl.appType,
    category: tpl.category,
    priority: tpl.priority,
    channelId: tpl.channelId,
    destination: tpl.destination,
    sound: tpl.sound,
    title: vars.titleOverride ?? tpl.renderTitle(vars),
    body: vars.bodyOverride ?? tpl.renderBody(vars),
  };
}
