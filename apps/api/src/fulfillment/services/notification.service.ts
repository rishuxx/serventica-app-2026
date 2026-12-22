import { Injectable, Logger, Optional } from '@nestjs/common';
import { NotificationsService } from '../../notifications/notifications.service';
import { NOTIFICATION_EVENTS } from '../../notifications/notifications.constants';

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  public async notifyPartnerNewOffer(partnerId: string, offer: any): Promise<void> {
    try {
      this.logger.log(`[PUSH] Dispatched Instant Offer notification to partner ${partnerId} (Offer: ${offer.offerId})`);
      if (this.notificationsService) {
        await this.notificationsService.dispatchEvent({
          recipientId: partnerId,
          appType: 'serv-partner',
          eventType: NOTIFICATION_EVENTS.NEW_SERVICE_REQUEST,
          idempotencyKey: `offer:${offer.offerId || offer.requestId}:${partnerId}`,
          vars: {
            serviceName: offer.serviceName || offer.title,
            payoutAmount: offer.payoutAmount || offer.partnerPayout,
          },
          data: {
            offerId: String(offer.offerId || ''),
            bookingId: String(offer.bookingId || ''),
            entityId: String(offer.offerId || offer.bookingId || ''),
          },
          ttlSeconds: 45,
          collapseKey: `offer_${offer.offerId || offer.bookingId}`,
        });
      }
    } catch (err: any) {
      this.logger.warn(`Failed to deliver push notification to partner ${partnerId}: ${err.message}`);
    }
  }

  public async notifyCustomerPartnerAssigned(customerId: string, booking: any, partner: any): Promise<void> {
    try {
      this.logger.log(`[PUSH] Partner ${partner.fullName} assigned to customer ${customerId} (Booking: ${booking.id})`);
      if (this.notificationsService) {
        await this.notificationsService.dispatchEvent({
          recipientId: customerId,
          appType: 'servetnica-app',
          eventType: NOTIFICATION_EVENTS.PARTNER_ASSIGNED,
          idempotencyKey: `booking:${booking.id}:PARTNER_ASSIGNED:${partner.id || partner.fullName}`,
          vars: {
            partnerName: partner.fullName,
          },
          data: {
            bookingId: String(booking.id),
            entityId: String(booking.id),
          },
        });
      }
    } catch (err: any) {
      this.logger.warn(`Failed to notify customer ${customerId}: ${err.message}`);
    }
  }

  public async notifyCustomerPartnerArrived(customerId: string, bookingId: string): Promise<void> {
    try {
      this.logger.log(`[PUSH] Partner arrived at doorstep for booking ${bookingId}`);
      if (this.notificationsService) {
        await this.notificationsService.dispatchEvent({
          recipientId: customerId,
          appType: 'servetnica-app',
          eventType: NOTIFICATION_EVENTS.PARTNER_ARRIVED,
          idempotencyKey: `booking:${bookingId}:PARTNER_ARRIVED`,
          data: {
            bookingId: String(bookingId),
            entityId: String(bookingId),
          },
        });
      }
    } catch (err: any) {
      this.logger.warn(`Failed to notify arrival for booking ${bookingId}: ${err.message}`);
    }
  }

  public async notifyWeightReconciliationRequired(
    customerId: string,
    bookingId: string,
    reconciliation: any
  ): Promise<void> {
    try {
      this.logger.log(
        `[PUSH] Laundry verified weight requires customer confirmation for booking ${bookingId} (Deviation: ${reconciliation.deviationPercent}%)`
      );
      if (this.notificationsService) {
        await this.notificationsService.dispatchEvent({
          recipientId: customerId,
          appType: 'servetnica-app',
          eventType: NOTIFICATION_EVENTS.WEIGHT_RECONCILIATION_REQUIRED,
          idempotencyKey: `booking:${bookingId}:WEIGHT_RECONCILIATION:${reconciliation.id || reconciliation.deviationPercent}`,
          vars: {
            deviationPercent: reconciliation.deviationPercent,
          },
          data: {
            bookingId: String(bookingId),
            entityId: String(bookingId),
          },
        });
      }
    } catch (err: any) {
      this.logger.warn(`Failed to notify customer of weight deviation: ${err.message}`);
    }
  }
}
