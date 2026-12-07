import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { Roles } from '../modules/auth/decorators/roles.decorator.js';
import { RolesGuard } from '../modules/auth/guards/roles.guard.js';
import { SupabaseAuthGuard } from '../modules/auth/guards/supabase-auth.guard.js';
import {
  CreateCategoryDto,
  CreateServiceZoneDto,
  UpdateCategoryDto,
  UpdateServiceZoneDto,
} from './dto/catalog.dto.js';
import { CatalogService } from './catalog.service.js';


@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  // Endpoints públicos existentes; mantienen comportamiento y respuesta.
  @Get('categories')
  findCategories() {
    return this.catalog.findCategories();
  }

  @Get('zones')
  findZones() {
    return this.catalog.findZones();
  }

  @Get('admin/categories')
  @UseGuards(SupabaseAuthGuard, RolesGuard)
  @Roles('admin', 'superadmin')
  findAllCategoriesForAdmin() {
    return this.catalog.findAllCategoriesForAdmin();
  }

  @Get('admin/zones')
  @UseGuards(SupabaseAuthGuard, RolesGuard)
  @Roles('admin', 'superadmin')
  findAllZonesForAdmin() {
    return this.catalog.findAllZonesForAdmin();
  }

  @Post('admin/categories')
  @UseGuards(SupabaseAuthGuard, RolesGuard)
  @Roles('admin', 'superadmin')
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.catalog.createCategory(dto);
  }

  @Post('admin/zones')
  @UseGuards(SupabaseAuthGuard, RolesGuard)
  @Roles('admin', 'superadmin')
  createZone(@Body() dto: CreateServiceZoneDto) {
    return this.catalog.createZone(dto);
  }

  @Patch('admin/categories/:id')
  @UseGuards(SupabaseAuthGuard, RolesGuard)
  @Roles('admin', 'superadmin')
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.catalog.updateCategory(id, dto);
  }

  @Patch('admin/zones/:id')
  @UseGuards(SupabaseAuthGuard, RolesGuard)
  @Roles('admin', 'superadmin')
  updateZone(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceZoneDto,
  ) {
    return this.catalog.updateZone(id, dto);
  }
}
