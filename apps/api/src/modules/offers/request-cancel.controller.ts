import {
  Controller,
  Patch,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard.js';
import { OffersService } from './offers.service.js';

interface AuthenticatedRequest extends Request {
  user: { id: string };
}

@Controller('requests')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles('client')
export class RequestCancelController {
  constructor(private readonly offers: OffersService) {}

  @Patch(':requestId/cancel')
  cancelRequest(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.offers.cancelRequest(requestId, request.user.id);
  }
}
