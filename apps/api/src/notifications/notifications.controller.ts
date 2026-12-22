import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { AppType } from './notifications.constants';
import { NotificationsService } from './notifications.service';

@Controller('api/notifications')
@UseGuards(SupabaseAuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  async getHistory(
    @Req() req: any,
    @Query('appType') appType: AppType = 'servetnica-app',
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    const items = await this.notificationsService.getHistory(
      req.user.id,
      appType,
      limit ? parseInt(limit, 10) : 30,
      cursor,
    );
    return { success: true, data: items };
  }

  @Get('unread-count')
  async getUnreadCount(
    @Req() req: any,
    @Query('appType') appType: AppType = 'servetnica-app',
  ) {
    const unreadCount = await this.notificationsService.getUnreadCount(
      req.user.id,
      appType,
    );
    return { success: true, unreadCount };
  }

  @Patch('read-all')
  async markAllRead(
    @Req() req: any,
    @Body('appType') appType: AppType = 'servetnica-app',
  ) {
    return this.notificationsService.markAllRead(req.user.id, appType);
  }

  @Patch(':id/read')
  async markRead(@Req() req: any, @Param('id') id: string) {
    return this.notificationsService.markRead(req.user.id, id);
  }

  @Post(':id/opened')
  async markOpened(@Req() req: any, @Param('id') id: string) {
    return this.notificationsService.markOpened(req.user.id, id);
  }

  @Delete(':id')
  async deleteNotification(@Req() req: any, @Param('id') id: string) {
    return this.notificationsService.deleteNotification(req.user.id, id);
  }

  @Get('preferences')
  async getPreferences(
    @Req() req: any,
    @Query('appType') appType: AppType = 'servetnica-app',
  ) {
    const prefs = await this.notificationsService.getPreferences(
      req.user.id,
      appType,
    );
    return { success: true, data: prefs };
  }

  @Patch('preferences')
  async updatePreferences(
    @Req() req: any,
    @Body() body: { appType?: AppType; [key: string]: any },
  ) {
    const appType: AppType = body.appType ?? 'servetnica-app';
    const prefs = await this.notificationsService.updatePreferences(
      req.user.id,
      appType,
      body,
    );
    return { success: true, data: prefs };
  }
}
