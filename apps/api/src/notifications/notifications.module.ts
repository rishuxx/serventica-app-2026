import { Global, Module } from '@nestjs/common';
import { FirebaseAdminService } from './firebase-admin.service';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { DevicesController } from './devices.controller';
import { SupabaseNotificationBridgeService } from './supabase-notification-bridge.service';

@Global()
@Module({
  controllers: [NotificationsController, DevicesController],
  providers: [FirebaseAdminService, NotificationsService, SupabaseNotificationBridgeService],
  exports: [FirebaseAdminService, NotificationsService],
})
export class NotificationsModule {}
