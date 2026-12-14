import { Module } from '@nestjs/common';
import { AuthModule } from '../modules/auth/auth.module.js';
import { RequestExpirationScheduler } from './request-expiration.scheduler.js';
import { RequestsController } from './requests.controller.js';
import { RequestsService } from './requests.service.js';

@Module({
  imports: [AuthModule],
  controllers: [RequestsController],
  providers: [RequestsService, RequestExpirationScheduler],
})
export class RequestsModule {}
