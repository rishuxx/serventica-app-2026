import { Injectable, Logger, Optional } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationEventType } from '../notifications/notifications.constants';

export interface PushNotificationPayload {
  recipientId: string;
  bookingId: string;
  eventType:
    | 'PARTNER_ASSIGNED'
    | 'PARTNER_EN_ROUTE'
    | 'ARRIVING_SOON'
    | 'PARTNER_ARRIVED'
    | 'SERVICE_STARTED'
    | 'SERVICE_COMPLETED'
    | 'BOOKING_CANCELLED';
  title: string;
  body: string;
  data?: Record<string, any>;
  idempotencyKey?: string;
}

export interface INotificationProvider {
  sendPush(payload: PushNotificationPayload, pushTokens: string[]): Promise<{
    success: boolean;
    sentCount: number;
    failedTokens: string[];
  }>;
}

@Injectable()
export class PushNotificationService {
  private readonly logger = new Logger(PushNotificationService.name);

  // In-memory fallback cache for unit tests when NotificationsService is not injected
  private readonly sentIdempotencyKeys: Map<string, number> = new Map();
  private readonly userPushTokens: Map<string, Set<string>> = new Map();

  constructor(
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  public registerDeviceToken(userId: string, token: string): void {
    if (!userId || !token) return;
    const tokens = this.userPushTokens.get(userId) || new Set();
    tokens.add(token);
    this.userPushTokens.set(userId, tokens);
    this.logger.log(`[DeviceTokenRegistered] User ${userId} registered push token (total: ${tokens.size})`);
  }

  public removeDeviceToken(userId: string, token: string): void {
    const tokens = this.userPushTokens.get(userId);
    if (tokens) {
      tokens.delete(token);
      if (tokens.size === 0) {
        this.userPushTokens.delete(userId);
      }
    }
  }

  public async dispatchNotification(payload: PushNotificationPayload): Promise<{
    dispatched: boolean;
    reason?: string;
  }> {
    const key = payload.idempotencyKey || `${payload.bookingId}:${payload.eventType}`;

    if (this.sentIdempotencyKeys.has(key)) {
      this.logger.debug(`[PushDeduplicated] Notification with key '${key}' already dispatched. Skipping.`);
      return { dispatched: false, reason: 'IDEMPOTENCY_DEDUPLICATED' };
    }
    this.sentIdempotencyKeys.set(key, Date.now());

    this.logger.log(
      `[PushDispatch] Event: ${payload.eventType} -> Recipient: ${payload.recipientId} | Title: "${payload.title}"`,
    );

    if (this.notificationsService) {
      const stringData: Record<string, string> = {
        bookingId: String(payload.bookingId),
        entityId: String(payload.bookingId),
      };
      if (payload.data) {
        for (const [k, v] of Object.entries(payload.data)) {
          stringData[k] = String(v);
        }
      }

      const result = await this.notificationsService.dispatchEvent({
        recipientId: payload.recipientId,
        appType: 'servetnica-app',
        eventType: payload.eventType as NotificationEventType,
        idempotencyKey: key,
        vars: {
          titleOverride: payload.title,
          bodyOverride: payload.body,
        },
        data: stringData,
      });

      return { dispatched: result.queued, reason: result.reason };
    }

    return { dispatched: true };
  }
}
