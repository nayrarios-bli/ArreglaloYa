import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { estimateBudget, EstimateBudgetDto } from './estimate-budget.js';
import { Roles } from '../modules/auth/decorators/roles.decorator.js';
import { RolesGuard } from '../modules/auth/guards/roles.guard.js';
import { SupabaseAuthGuard } from '../modules/auth/guards/supabase-auth.guard.js';
import { WorkerStatusGuard } from '../modules/auth/guards/worker-status.guard.js';
import { RequestsService } from './requests.service.js';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
  };
}

interface UploadedImage {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

@Controller('requests')
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Post('budget-estimate')
  @HttpCode(HttpStatus.OK)
  @Roles('client')
  calculateBudget(@Body() dto: EstimateBudgetDto) {
    return estimateBudget(dto);
  }

  @Get('mine')
  @Roles('client')
  listMine(@Req() request: AuthenticatedRequest) {
    return this.requests.listMine(request.user.id);
  }

  @Get('compatible')
  @Roles('worker')
  @UseGuards(WorkerStatusGuard)
  listCompatible(@Req() request: AuthenticatedRequest) {
    return this.requests.listCompatible(request.user.id);
  }

  @Get('compatible/:requestId')
  @Roles('worker')
  @UseGuards(WorkerStatusGuard)
  getCompatibleDetail(
    @Req() request: AuthenticatedRequest,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.requests.getCompatibleDetail(request.user.id, requestId);
  }

  @Get('profile-zone')
  @Roles('client')
  getProfileZone(@Req() request: AuthenticatedRequest) {
    return this.requests.getClientZone(request.user.id);
  }

  @Post()
  @Roles('client')
  create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.requests.create(request.user.id, body);
  }

  @Post(':requestId/attachments')
  @Roles('client')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  uploadAttachment(
    @Req() request: AuthenticatedRequest,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Query('position', ParseIntPipe) position: number,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    if (!Number.isInteger(position) || position < 1) {
      throw new BadRequestException('La posición de la foto no es válida.');
    }

    return this.requests.addAttachment(
      request.user.id,
      requestId,
      position,
      file,
    );
  }
}
