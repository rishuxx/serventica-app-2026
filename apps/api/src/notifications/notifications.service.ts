import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { FirebaseAdminService } from './firebase-admin.service';
import {
  AppType,
  NotificationCategory,
  NotificationEventType,
} from './notifications.constants';
import { resolveNotificationTemplate } from './notification-templates';

export interface RegisterDeviceDto {
  platform: 'android' | 'ios' | 'web';
  pushToken: string;
  deviceId: string;
  deviceModel?: string;
  appVersion?: string;
  appType: AppType;
  role: 'customer' | 'partner' | 'admin';
  environment?: 'development' | 'staging' | 'production';
  permissionStatus?: 'authorized' | 'denied' | 'provisional' | 'not_determined';
}

export interface DispatchNotificationInput {
  recipientId: string;
  eventType: NotificationEventType;
  appType?: AppType;
  idempotencyKey: string;
  vars?: Record<string, any>;
  data?: Record<string, string>;
  ttlSeconds?: number;
  collapseKey?: string;
  scheduledFor?: string;
  expiresAt?: string;
}

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly supabase: SupabaseClient;
  private retryTimer: NodeJS.Timeout | null = null;
  private isPolling = false;

  constructor(private readonly firebaseAdmin: FirebaseAdminService) {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
    const key =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      '';

    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      this.logger.warn(
        'SUPABASE_SERVICE_ROLE_KEY not set — using anon key. Set SUPABASE_SERVICE_ROLE_KEY in production for full notification job access.',
      );
    }

    this.supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  onModuleInit() {
    // Lightweight database-backed outbox, retry & scheduled-job poller (every 3s)
    this.retryTimer = setInterval(() => {
      void this.processPendingJobs().catch((err) =>
        this.logger.warn(`Notification job worker error: ${err.message}`),
      );
    }, 3_000);
    if (this.retryTimer.unref) {
      this.retryTimer.unref();
    }
  }

  onModuleDestroy() {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
  }

  // ── DEVICE TOKEN LIFECYCLE ───────────────────────────────────────────────────

  async registerDevice(userId: string, dto: RegisterDeviceDto) {
    const now = new Date().toISOString();

    // Deactivate this token on any other user/app record (account switching)
    await this.supabase
      .from('user_devices')
      .update({ is_active: false, updated_at: now })
      .eq('push_token', dto.pushToken)
      .or(`user_id.neq.${userId},app_type.neq.${dto.appType}`);

    const { data, error } = await this.supabase
      .from('user_devices')
      .upsert(
        {
          user_id: userId,
          platform: dto.platform,
          push_token: dto.pushToken,
          device_id: dto.deviceId,
          device_model: dto.deviceModel ?? null,
          app_version: dto.appVersion ?? null,
          app_type: dto.appType,
          role: dto.role,
          environment: dto.environment ?? 'production',
          permission_status: dto.permissionStatus ?? 'authorized',
          is_active: true,
          last_seen_at: now,
          token_updated_at: now,
          updated_at: now,
        },
        { onConflict: 'user_id,device_id,app_type' },
      )
      .select()
      .single();

    if (error) {
      this.logger.error(`Failed to register device for user ${userId}: ${error.message}`);
      throw new Error(error.message);
    }

    return data;
  }

  async deactivateDevice(userId: string, deviceId: string, appType: AppType) {
    const { error } = await this.supabase
      .from('user_devices')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('device_id', deviceId)
      .eq('app_type', appType);

    if (error) {
      this.logger.warn(`Failed to deactivate device ${deviceId}: ${error.message}`);
      return { deactivated: false };
    }
    return { deactivated: true };
  }

  // ── CENTRALIZED EVENT DISPATCH ───────────────────────────────────────────────

  async dispatchEvent(input: DispatchNotificationInput): Promise<{
    queued: boolean;
    jobId?: string;
    reason?: string;
  }> {
    const resolved = resolveNotificationTemplate(
      input.eventType,
      input.vars ?? {},
      input.appType,
    );

    // 1. Check idempotency before creating inbox row or job
    const { data: existingJob } = await this.supabase
      .from('notification_jobs')
      .select('id, status')
      .eq('idempotency_key', input.idempotencyKey)
      .maybeSingle();

    if (existingJob) {
      return { queued: false, jobId: existingJob.id, reason: 'IDEMPOTENCY_DEDUPLICATED' };
    }

    // 2. Check user notification preferences
    const allowedByPrefs = await this.isAllowedByPreferences(
      input.recipientId,
      resolved.appType,
      resolved.category,
    );

    const payloadData: Record<string, string> = {
      eventType: input.eventType,
      appType: resolved.appType,
      destination: resolved.destination,
      channelId: resolved.channelId,
      schemaVersion: '1',
      ...(input.data ?? {}),
    };

    // 3. Always record in user's in-app notification inbox (even if push is muted)
    const { data: inboxRow, error: inboxError } = await this.supabase
      .from('notifications')
      .insert({
        user_id: input.recipientId,
        app_type: resolved.appType,
        type: this.mapLegacyType(resolved.category),
        event_type: input.eventType,
        category: resolved.category,
        priority: resolved.priority,
        title: resolved.title,
        body: resolved.body,
        data: payloadData,
        expires_at: input.expiresAt ?? null,
      })
      .select('id')
      .single();

    if (inboxError) {
      this.logger.warn(`Could not insert inbox notification: ${inboxError.message}`);
    } else if (inboxRow?.id) {
      payloadData.notificationId = inboxRow.id;
    }

    if (!allowedByPrefs) {
      return { queued: false, reason: 'SUPPRESSED_BY_USER_PREFERENCES' };
    }

    // 4. Create durable job record
    const now = new Date().toISOString();
    const scheduledFor = input.scheduledFor ?? now;

    const { data: job, error: jobError } = await this.supabase
      .from('notification_jobs')
      .insert({
        idempotency_key: input.idempotencyKey,
        notification_id: inboxRow?.id ?? null,
        recipient_id: input.recipientId,
        app_type: resolved.appType,
        event_type: input.eventType,
        category: resolved.category,
        priority: resolved.priority,
        title: resolved.title,
        body: resolved.body,
        data: payloadData,
        status: 'PENDING',
        next_retry_at: scheduledFor,
        scheduled_for: scheduledFor,
        expires_at: input.expiresAt ?? null,
      })
      .select()
      .single();

    if (jobError || !job) {
      this.logger.error(`Failed to create notification job: ${jobError?.message}`);
      return { queued: false, reason: 'JOB_INSERT_FAILED' };
    }

    // 5. If due immediately, dispatch right away (non-blocking for caller)
    if (new Date(scheduledFor).getTime() <= Date.now() + 1000) {
      void this.executeJob(job, resolved.channelId, resolved.sound, input.ttlSeconds, input.collapseKey);
    }

    return { queued: true, jobId: job.id };
  }

  private async executeJob(
    job: any,
    channelId?: string,
    sound?: string,
    ttlSeconds?: number,
    collapseKey?: string,
  ) {
    if (job.expires_at && new Date(job.expires_at).getTime() < Date.now()) {
      await this.supabase
        .from('notification_jobs')
        .update({ status: 'EXPIRED', updated_at: new Date().toISOString() })
        .eq('id', job.id);
      return;
    }

    const resolved = resolveNotificationTemplate(
      job.event_type as NotificationEventType,
      {},
      job.app_type as AppType,
    );

    const { data: devices } = await this.supabase
      .from('user_devices')
      .select('id, push_token')
      .eq('user_id', job.recipient_id)
      .eq('app_type', job.app_type)
      .eq('is_active', true);

    if (!devices || devices.length === 0) {
      await this.supabase
        .from('notification_jobs')
        .update({
          status: 'PERMANENTLY_FAILED',
          last_error: 'NO_ACTIVE_DEVICE_TOKENS',
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
      return;
    }

    const tokens = devices.map((d) => d.push_token);
    const tokenToDeviceId = new Map(devices.map((d) => [d.push_token, d.id]));

    const stringData: Record<string, string> = {};
    for (const [k, v] of Object.entries(job.data ?? {})) {
      stringData[k] = String(v);
    }

    const results = await this.firebaseAdmin.sendToTokens({
      tokens,
      title: job.title,
      body: job.body,
      data: stringData,
      channelId: channelId ?? resolved.channelId,
      priority: job.priority,
      sound: sound ?? resolved.sound,
      ttlSeconds,
      collapseKey,
    });

    const attempts = results.map((r) => ({
      job_id: job.id,
      device_id: tokenToDeviceId.get(r.token) ?? null,
      fcm_message_id: r.messageId ?? null,
      status: r.success
        ? 'ACCEPTED_BY_FCM'
        : r.isInvalidToken
        ? 'INVALID_TOKEN'
        : r.isRetryable
        ? 'RETRYABLE_ERROR'
        : 'FAILED',
      error_code: r.errorCode ?? null,
      error_message: r.errorMessage ?? null,
    }));

    if (attempts.length > 0) {
      await this.supabase.from('notification_delivery_attempts').insert(attempts);
    }

    // Deactivate invalid tokens
    const invalidTokens = results.filter((r) => r.isInvalidToken).map((r) => r.token);
    if (invalidTokens.length > 0) {
      await this.supabase
        .from('user_devices')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .in('push_token', invalidTokens);
    }

    const anySuccess = results.some((r) => r.success);
    const anyRetryable = results.some((r) => r.isRetryable);
    const nextAttemptCount = (job.attempt_count ?? 0) + 1;

    if (anySuccess) {
      await this.supabase
        .from('notification_jobs')
        .update({
          status: 'ACCEPTED_BY_FCM',
          attempt_count: nextAttemptCount,
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    } else if (anyRetryable && nextAttemptCount < (job.max_attempts ?? 3)) {
      const backoffMs = Math.min(60_000 * Math.pow(2, nextAttemptCount), 15 * 60_000);
      await this.supabase
        .from('notification_jobs')
        .update({
          status: 'RETRY_SCHEDULED',
          attempt_count: nextAttemptCount,
          next_retry_at: new Date(Date.now() + backoffMs).toISOString(),
          last_error: results.find((r) => !r.success)?.errorCode ?? 'RETRYABLE_ERROR',
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    } else {
      await this.supabase
        .from('notification_jobs')
        .update({
          status: 'PERMANENTLY_FAILED',
          attempt_count: nextAttemptCount,
          last_error: results.find((r) => !r.success)?.errorCode ?? 'SEND_FAILED',
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    }
  }

  private async processPendingJobs() {
    if (this.isPolling) return;
    this.isPolling = true;
    try {
      const now = new Date().toISOString();
      const { data: jobs } = await this.supabase
        .from('notification_jobs')
        .select('*')
        .in('status', ['PENDING', 'RETRY_SCHEDULED'])
        .lte('next_retry_at', now)
        .order('created_at', { ascending: true })
        .limit(25);

      if (!jobs || jobs.length === 0) return;

      for (const job of jobs) {
        await this.executeJob(job);
      }
    } finally {
      this.isPolling = false;
    }
  }

  // ── INBOX & PREFERENCES APIS ─────────────────────────────────────────────────

  async getHistory(userId: string, appType: AppType, limit = 30, cursor?: string) {
    let query = this.supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .eq('app_type', appType)
      .order('created_at', { ascending: false })
      .limit(Math.min(limit, 50));

    if (cursor) {
      query = query.lt('created_at', cursor);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async getUnreadCount(userId: string, appType: AppType): Promise<number> {
    const { count, error } = await this.supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('app_type', appType)
      .is('read_at', null);

    if (error) return 0;
    return count ?? 0;
  }

  async markRead(userId: string, notificationId: string) {
    const { error } = await this.supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', notificationId)
      .eq('user_id', userId);
    return { success: !error };
  }

  async markAllRead(userId: string, appType: AppType) {
    const { error } = await this.supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('app_type', appType)
      .is('read_at', null);
    return { success: !error };
  }

  async markOpened(userId: string, notificationId: string) {
    const now = new Date().toISOString();
    const { error } = await this.supabase
      .from('notifications')
      .update({ opened_at: now, read_at: now })
      .eq('id', notificationId)
      .eq('user_id', userId);
    return { success: !error };
  }

  async deleteNotification(userId: string, notificationId: string) {
    const { error } = await this.supabase
      .from('notifications')
      .delete()
      .eq('id', notificationId)
      .eq('user_id', userId);
    return { success: !error };
  }

  async getPreferences(userId: string, appType: AppType) {
    const { data } = await this.supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', userId)
      .eq('app_type', appType)
      .maybeSingle();

    if (data) return data;

    return {
      user_id: userId,
      app_type: appType,
      booking_updates: true,
      service_requests: true,
      service_reminders: true,
      messages: true,
      payments_and_payouts: true,
      promotions: true,
      account_alerts: true,
      quiet_hours_enabled: false,
      quiet_hours_start: '22:00',
      quiet_hours_end: '07:00',
    };
  }

  async updatePreferences(
    userId: string,
    appType: AppType,
    updates: Record<string, any>,
  ) {
    const allowedFields = [
      'booking_updates',
      'service_requests',
      'service_reminders',
      'messages',
      'payments_and_payouts',
      'promotions',
      'account_alerts',
      'quiet_hours_enabled',
      'quiet_hours_start',
      'quiet_hours_end',
    ];

    const sanitized: Record<string, any> = {
      user_id: userId,
      app_type: appType,
      updated_at: new Date().toISOString(),
    };
    for (const key of allowedFields) {
      if (updates[key] !== undefined) sanitized[key] = updates[key];
    }

    const { data, error } = await this.supabase
      .from('notification_preferences')
      .upsert(sanitized, { onConflict: 'user_id,app_type' })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  }

  private async isAllowedByPreferences(
    userId: string,
    appType: AppType,
    category: NotificationCategory,
  ): Promise<boolean> {
    const prefs = await this.getPreferences(userId, appType);
    switch (category) {
      case 'booking':
        return prefs.booking_updates !== false;
      case 'request':
        return prefs.service_requests !== false;
      case 'reminder':
        return prefs.service_reminders !== false;
      case 'message':
        return prefs.messages !== false;
      case 'payment':
        return prefs.payments_and_payouts !== false;
      case 'promotion':
        return prefs.promotions !== false;
      case 'system':
      default:
        return prefs.account_alerts !== false;
    }
  }

  private mapLegacyType(category: NotificationCategory): string {
    switch (category) {
      case 'booking':
      case 'request':
        return 'BOOKING_UPDATE';
      case 'payment':
        return 'PAYMENT';
      case 'promotion':
        return 'PROMOTION';
      case 'message':
      case 'reminder':
      case 'system':
      default:
        return 'SERVICE_STATUS';
    }
  }
}
