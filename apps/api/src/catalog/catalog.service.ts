import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../database/supabase.service.js';
import {
  CreateCategoryDto,
  CreateServiceZoneDto,
  UpdateCategoryDto,
  UpdateServiceZoneDto,
} from './dto/catalog.dto.js';

type CatalogTable = 'categories' | 'service_zones';

@Injectable()
export class CatalogService {
  constructor(private readonly supabase: SupabaseService) {}

  async findCategories() {
    const { data, error } = await this.supabase.admin
      .from('categories')
      .select('id, name, description')
      .eq('is_active', true)
      .order('name');

    if (error) {
      throw new InternalServerErrorException(
        'No se pudieron consultar las categorías.',
      );
    }

    return data ?? [];
  }

  async findZones() {
    const { data, error } = await this.supabase.admin
      .from('service_zones')
      .select('id, name, city')
      .eq('is_active', true)
      .order('name');

    if (error) {
      throw new InternalServerErrorException(
        'No se pudieron consultar las zonas.',
      );
    }

    return (data ?? []).filter((zone) => !this.isPlaceholderZone(zone.name));
  }

  async findAllCategoriesForAdmin() {
    const { data, error } = await this.supabase.admin
      .from('categories')
      .select('id, name, description, is_active')
      .order('name');

    if (error) this.throwDatabaseError(error.code);

    return data ?? [];
  }

  async findAllZonesForAdmin() {
    const { data, error } = await this.supabase.admin
      .from('service_zones')
      .select('id, name, city, is_active')
      .order('name');

    if (error) this.throwDatabaseError(error.code);

    return (data ?? []).filter((zone) => !this.isPlaceholderZone(zone.name));
  }

  async createCategory(dto: CreateCategoryDto) {
    await this.ensureUniqueName('categories', dto.name);

    const { data, error } = await this.supabase.admin
      .from('categories')
      .insert({
        name: dto.name,
        description: dto.description ?? null,
      })
      .select('id, name, description, is_active')
      .single();

    if (error) this.throwDatabaseError(error.code);

    return data;
  }

  async createZone(dto: CreateServiceZoneDto) {
    this.ensureSpecificZoneName(dto.name);
    await this.ensureUniqueName('service_zones', dto.name);

    const values: { name: string; city?: string } = { name: dto.name };

    // Omitir city conserva el default del esquema.
    if (dto.city !== undefined) values.city = dto.city;

    const { data, error } = await this.supabase.admin
      .from('service_zones')
      .insert(values)
      .select('id, name, city, is_active')
      .single();

    if (error) this.throwDatabaseError(error.code);

    return data;
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    const values: { name?: string; description?: string | null } = {};

    if (dto.name !== undefined) {
      await this.ensureUniqueName('categories', dto.name, id);
      values.name = dto.name;
    }

    if (dto.description !== undefined) {
      values.description = dto.description;
    }

    this.ensureUpdateHasFields(values);

    const { data, error } = await this.supabase.admin
      .from('categories')
      .update(values)
      .eq('id', id)
      .select('id, name, description, is_active')
      .maybeSingle();

    if (error) this.throwDatabaseError(error.code);
    if (!data) throw new NotFoundException('No se encontró la categoría.');

    return data;
  }

  async updateZone(id: string, dto: UpdateServiceZoneDto) {
    const values: { name?: string; city?: string } = {};

    if (dto.name !== undefined) {
      this.ensureSpecificZoneName(dto.name);
      await this.ensureUniqueName('service_zones', dto.name, id);
      values.name = dto.name;
    }

    if (dto.city !== undefined) values.city = dto.city;

    this.ensureUpdateHasFields(values);

    const { data, error } = await this.supabase.admin
      .from('service_zones')
      .update(values)
      .eq('id', id)
      .select('id, name, city, is_active')
      .maybeSingle();

    if (error) this.throwDatabaseError(error.code);
    if (!data) throw new NotFoundException('No se encontró la zona.');

    return data;
  }

  private async ensureUniqueName(
    table: CatalogTable,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const { data, error } = await this.supabase.admin
      .from(table)
      .select('id, name');

    if (error) this.throwDatabaseError(error.code);

    const normalizedName = this.normalizeName(name);
    const duplicate = (data ?? []).some(
      (row) =>
        row.id !== excludeId &&
        this.normalizeName(row.name) === normalizedName,
    );

    if (duplicate) {
      throw new ConflictException('Ya existe un registro con ese nombre.');
    }
  }

  private normalizeName(name: string): string {
    return name.trim().toLocaleLowerCase();
  }

  private isPlaceholderZone(name: string): boolean {
    return ['sin definir', 'por definir'].includes(this.normalizeName(name));
  }

  private ensureSpecificZoneName(name: string): void {
    if (this.isPlaceholderZone(name)) {
      throw new BadRequestException('Ingresa el nombre de una zona específica.');
    }
  }

  private ensureUpdateHasFields(values: object): void {
    if (Object.keys(values).length === 0) {
      throw new BadRequestException(
        'Debe enviarse al menos un campo para actualizar.',
      );
    }
  }

  private throwDatabaseError(code?: string): never {
    if (code === '23505') {
      throw new ConflictException('Ya existe un registro con ese nombre.');
    }

    throw new InternalServerErrorException(
      'No se pudo completar la operación del catálogo.',
    );
  }
}
