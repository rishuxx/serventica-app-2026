import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { App, cert, getApps, initializeApp, ServiceAccount } from 'firebase-admin/app';
import { getMessaging, MulticastMessage } from 'firebase-admin/messaging';
import * as fs from 'fs';
import * as path from 'path';

export interface FcmSendResult {
  token: string;
  success: boolean;
  messageId?: string;
  errorCode?: string;
  errorMessage?: string;
  isInvalidToken: boolean;
  isRetryable: boolean;
}

const INVALID_TOKEN_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

const RETRYABLE_ERROR_CODES = new Set([
  'messaging/unavailable',
  'messaging/internal-error',
  'messaging/quota-exceeded',
  'messaging/server-unavailable',
]);

@Injectable()
export class FirebaseAdminService implements OnModuleInit {
  private readonly logger = new Logger(FirebaseAdminService.name);
  private firebaseApp: App | null = null;

  onModuleInit() {
    this.ensureInitialized();
  }

  private ensureInitialized(): boolean {
    if (this.firebaseApp) {
      return true;
    }

    const existingApps = getApps();
    if (existingApps.length > 0) {
      this.firebaseApp = existingApps[0];
      return true;
    }

    try {
      const inlineJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      const filePathEnv = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

      let serviceAccount: ServiceAccount | undefined;

      if (inlineJson) {
        serviceAccount = JSON.parse(inlineJson);
      } else if (filePathEnv) {
        const candidates = [
          path.resolve(process.cwd(), filePathEnv),
          path.resolve(process.cwd(), '..', '..', filePathEnv),
          path.resolve(__dirname, '..', '..', '..', filePathEnv),
        ];
        const foundPath = candidates.find((p) => fs.existsSync(p));
        if (foundPath) {
          serviceAccount = JSON.parse(fs.readFileSync(foundPath, 'utf8'));
        } else {
          this.logger.warn(
            `FIREBASE_SERVICE_ACCOUNT_PATH "${filePathEnv}" not found on disk. FCM dispatch will stay in dry-run mode.`,
          );
        }
      }

      if (serviceAccount) {
        this.firebaseApp = initializeApp({
          credential: cert(serviceAccount),
        });
        this.logger.log(
          `Firebase Admin SDK initialized (project: ${(serviceAccount as any).project_id})`,
        );
        return true;
      }
    } catch (err: any) {
      this.logger.error(`Failed to initialize Firebase Admin SDK: ${err.message}`);
    }

    return false;
  }

  public isReady(): boolean {
    return this.ensureInitialized();
  }

  /**
   * Sends a multicast FCM HTTP v1 message in batches of up to 500 tokens.
   */
  public async sendToTokens(params: {
    tokens: string[];
    title: string;
    body: string;
    data: Record<string, string>;
    channelId: string;
    priority: 'low' | 'default' | 'high';
    sound?: string;
    ttlSeconds?: number;
    collapseKey?: string;
  }): Promise<FcmSendResult[]> {
    if (params.tokens.length === 0) return [];

    if (!this.ensureInitialized() || !this.firebaseApp) {
      this.logger.warn(
        `[FCM Dry-Run] Would send "${params.title}" to ${params.tokens.length} token(s).`,
      );
      return params.tokens.map((token) => ({
        token,
        success: false,
        errorCode: 'firebase/not-initialized',
        errorMessage: 'Firebase Admin SDK not configured',
        isInvalidToken: false,
        isRetryable: false,
      }));
    }

    const messaging = getMessaging(this.firebaseApp);
    const results: FcmSendResult[] = [];
    const BATCH_SIZE = 500;

    for (let i = 0; i < params.tokens.length; i += BATCH_SIZE) {
      const batchTokens = params.tokens.slice(i, i + BATCH_SIZE);

      const message: MulticastMessage = {
        tokens: batchTokens,
        notification: {
          title: params.title,
          body: params.body,
        },
        data: params.data,
        android: {
          priority: params.priority === 'high' ? 'high' : 'normal',
          ttl: params.ttlSeconds ? params.ttlSeconds * 1000 : undefined,
          collapseKey: params.collapseKey,
          notification: {
            channelId: params.channelId,
            sound: params.sound || 'default',
            priority: params.priority === 'high' ? 'max' : 'default',
            defaultSound: !params.sound,
            visibility: 'public',
            ...(params.priority === 'high'
              ? {
                  defaultVibrateTimings: false,
                  vibrateTimingsMillis: [0, 500, 200, 500, 200, 500],
                }
              : {}),
          },
        },
        apns: {
          headers: {
            'apns-priority': params.priority === 'high' ? '10' : '5',
            ...(params.collapseKey ? { 'apns-collapse-id': params.collapseKey } : {}),
          },
          payload: {
            aps: {
              alert: {
                title: params.title,
                body: params.body,
              },
              sound: params.sound ? `${params.sound}.wav` : 'default',
            },
          },
        },
      };

      const response = await messaging.sendEachForMulticast(message);

      response.responses.forEach((resp, idx) => {
        const token = batchTokens[idx];
        if (resp.success) {
          results.push({
            token,
            success: true,
            messageId: resp.messageId,
            isInvalidToken: false,
            isRetryable: false,
          });
        } else {
          const code = resp.error?.code || 'unknown';
          results.push({
            token,
            success: false,
            errorCode: code,
            errorMessage: resp.error?.message || 'FCM send error',
            isInvalidToken: INVALID_TOKEN_ERROR_CODES.has(code),
            isRetryable: RETRYABLE_ERROR_CODES.has(code),
          });
        }
      });
    }

    return results;
  }
}
