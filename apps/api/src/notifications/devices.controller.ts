import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SupabaseAuthGuard } from '../common/guards/supabase-auth.guard';
import { AppType } from './notifications.constants';
import { NotificationsService, RegisterDeviceDto } from './notifications.service';

@Controller('api/devices')
@UseGuards(SupabaseAuthGuard)
export class DevicesController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('register')
  async registerDevice(@Req() req: any, @Body() body: RegisterDeviceDto) {
    if (!body?.pushToken || !body?.deviceId || !body?.platform || !body?.appType) {
      throw new BadRequestException(
        'pushToken, deviceId, platform, and appType are required',
      );
    }

    const device = await this.notificationsService.registerDevice(req.user.id, {
      ...body,
      role: body.appType === 'serv-partner' ? 'partner' : 'customer',
    });
    return { success: true, data: device };
  }

  @Delete(':deviceId')
  async deactivateDevice(
    @Req() req: any,
    @Param('deviceId') deviceId: string,
    @Query('appType') appType: AppType = 'servetnica-app',
  ) {
    return this.notificationsService.deactivateDevice(req.user.id, deviceId, appType);
  }
}
