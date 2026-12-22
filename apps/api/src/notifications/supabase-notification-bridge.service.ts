import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { NOTIFICATION_EVENTS, NotificationEventType } from './notifications.constants';
import { NotificationsService } from './notifications.service';

/**
 * Automatically listens to Supabase Postgres Changes (bookings, dispatch_offers, payments)
 * and dispatches centralized FCM + inbox notifications without requiring manual token copying
 * or duplicating push logic in mobile clients.
 */
@Injectable()
export class SupabaseNotificationBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SupabaseNotificationBridgeService.name);
  private readonly supabase: SupabaseClient;
  private channel: RealtimeChannel | null = null;

  constructor(private readonly notificationsService: NotificationsService) {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
    const key =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      '';

    this.supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  onModuleInit() {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    if (!url) {
      this.logger.warn('Supabase URL missing — SupabaseNotificationBridgeService disabled.');
      return;
    }

    this.channel = this.supabase
      .channel('central-notification-bridge')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'bookings' },
        (payload) => void this.handleBookingInsert(payload.new),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'bookings' },
        (payload) => void this.handleBookingUpdate(payload.old, payload.new),
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'dispatch_offers' },
        (payload) => void this.handleDispatchOfferInsert(payload.new),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'payments' },
        (payload) => void this.handlePaymentUpdate(payload.old, payload.new),
      )
      .subscribe((status) => {
        this.logger.log(`Supabase Notification Bridge subscription status: ${status}`);
      });
  }

  async onModuleDestroy() {
    if (this.channel) {
      await this.supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }

  private async handleBookingInsert(booking: any) {
    if (!booking?.id || !booking?.customer_id) return;
    if (booking.status === 'DRAFT' || booking.status === 'PENDING_PAYMENT') return;

    await this.notificationsService.dispatchEvent({
      recipientId: booking.customer_id,
      appType: 'servetnica-app',
      eventType: NOTIFICATION_EVENTS.BOOKING_CREATED,
      idempotencyKey: `booking:${booking.id}:BOOKING_CREATED`,
      vars: {
        bookingNumber: booking.booking_number,
      },
      data: {
        bookingId: String(booking.id),
        entityId: String(booking.id),
        bookingNumber: String(booking.booking_number || ''),
      },
    });
  }

  private async handleBookingUpdate(oldRow: any, newRow: any) {
    if (!newRow?.id || !newRow?.customer_id) return;
    const prevStatus = oldRow?.status;
    const nextStatus = newRow.status;

    if (!nextStatus || prevStatus === nextStatus) return;

    const statusToCustomerEvent: Record<string, NotificationEventType> = {
      CONFIRMED: NOTIFICATION_EVENTS.BOOKING_CREATED,
      SEARCHING_PARTNER: NOTIFICATION_EVENTS.BOOKING_CREATED,
      PARTNER_ASSIGNED: NOTIFICATION_EVENTS.PARTNER_ASSIGNED,
      PARTNER_ACCEPTED: NOTIFICATION_EVENTS.BOOKING_ACCEPTED,
      PARTNER_EN_ROUTE: NOTIFICATION_EVENTS.PARTNER_EN_ROUTE,
      PARTNER_ARRIVED: NOTIFICATION_EVENTS.PARTNER_ARRIVED,
      SERVICE_STARTED: NOTIFICATION_EVENTS.SERVICE_STARTED,
      SERVICE_COMPLETED: NOTIFICATION_EVENTS.SERVICE_COMPLETED,
      PAYMENT_FAILED: NOTIFICATION_EVENTS.PAYMENT_FAILED,
      CANCELLED_BY_CUSTOMER: NOTIFICATION_EVENTS.BOOKING_CANCELLED,
      CANCELLED_BY_PARTNER: NOTIFICATION_EVENTS.BOOKING_CANCELLED,
      CANCELLED_BY_SYSTEM: NOTIFICATION_EVENTS.BOOKING_CANCELLED,
      REFUND_PENDING: NOTIFICATION_EVENTS.REFUND_INITIATED,
      REFUNDED: NOTIFICATION_EVENTS.REFUND_COMPLETED,
    };

    const customerEvent = statusToCustomerEvent[nextStatus];
    if (customerEvent) {
      await this.notificationsService.dispatchEvent({
        recipientId: newRow.customer_id,
        appType: 'servetnica-app',
        eventType: customerEvent,
        idempotencyKey: `booking:${newRow.id}:STATUS:${nextStatus}`,
        vars: {
          bookingNumber: newRow.booking_number,
        },
        data: {
          bookingId: String(newRow.id),
          entityId: String(newRow.id),
          bookingNumber: String(newRow.booking_number || ''),
          status: String(nextStatus),
        },
      });
    }

    // Notify assigned partner when customer cancels or booking is assigned directly
    if (newRow.partner_id) {
      if (nextStatus === 'CANCELLED_BY_CUSTOMER') {
        await this.notificationsService.dispatchEvent({
          recipientId: newRow.partner_id,
          appType: 'serv-partner',
          eventType: NOTIFICATION_EVENTS.CUSTOMER_CANCELLED_BOOKING,
          idempotencyKey: `booking:${newRow.id}:PARTNER_CANCEL_ALERT`,
          data: {
            bookingId: String(newRow.id),
            entityId: String(newRow.id),
          },
        });
      } else if (nextStatus === 'PARTNER_ASSIGNED') {
        await this.notificationsService.dispatchEvent({
          recipientId: newRow.partner_id,
          appType: 'serv-partner',
          eventType: NOTIFICATION_EVENTS.BOOKING_ASSIGNED,
          idempotencyKey: `booking:${newRow.id}:PARTNER_ASSIGNED_ALERT:${newRow.partner_id}`,
          data: {
            bookingId: String(newRow.id),
            entityId: String(newRow.id),
          },
        });
      }
    }
  }

  private async handleDispatchOfferInsert(offer: any) {
    if (!offer?.id || !offer?.partner_id) return;

    // Resolve professionals.user_id if partner_id references professionals.id
    let recipientUserId = offer.partner_id;
    const { data: prof } = await this.supabase
      .from('professionals')
      .select('user_id')
      .eq('id', offer.partner_id)
      .maybeSingle();

    if (prof?.user_id) {
      recipientUserId = prof.user_id;
    }

    await this.notificationsService.dispatchEvent({
      recipientId: recipientUserId,
      appType: 'serv-partner',
      eventType: NOTIFICATION_EVENTS.NEW_SERVICE_REQUEST,
      idempotencyKey: `dispatch_offer:${offer.id}:${recipientUserId}`,
      vars: {
        payoutAmount: offer.partner_payout ?? offer.payout_amount,
      },
      data: {
        offerId: String(offer.id),
        dispatchRequestId: String(offer.dispatch_request_id || ''),
        bookingId: String(offer.booking_id || ''),
        entityId: String(offer.id),
      },
      ttlSeconds: 45,
      collapseKey: `offer_${offer.dispatch_request_id || offer.id}`,
    });
  }

  private async handlePaymentUpdate(oldRow: any, newRow: any) {
    if (!newRow?.id || !newRow?.customer_id) return;
    if (oldRow?.status === newRow.status) return;

    if (newRow.status === 'PAID' || newRow.status === 'CAPTURED' || newRow.status === 'SUCCEEDED') {
      await this.notificationsService.dispatchEvent({
        recipientId: newRow.customer_id,
        appType: 'servetnica-app',
        eventType: NOTIFICATION_EVENTS.PAYMENT_SUCCESS,
        idempotencyKey: `payment:${newRow.id}:SUCCESS`,
        vars: { amount: newRow.amount },
        data: {
          bookingId: String(newRow.booking_id || ''),
          entityId: String(newRow.booking_id || newRow.id),
        },
      });
    } else if (newRow.status === 'FAILED') {
      await this.notificationsService.dispatchEvent({
        recipientId: newRow.customer_id,
        appType: 'servetnica-app',
        eventType: NOTIFICATION_EVENTS.PAYMENT_FAILED,
        idempotencyKey: `payment:${newRow.id}:FAILED`,
        data: {
          bookingId: String(newRow.booking_id || ''),
          entityId: String(newRow.booking_id || newRow.id),
        },
      });
    }
  }
}
