import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { SupabaseService } from '../database/supabase.service.js';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

interface UploadedImage {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

interface CreateRequestInput {
  categoryId: string;
  zoneId: string;
  title: string;
  description: string;
  availableFrom?: string;
  availableUntil?: string;
  expectedAttachmentCount: number;
}

type RequestPriority = 'normal' | 'medium' | 'high' | 'urgent';

interface RequestPriorityRow {
  request_id: string;
  priority: RequestPriority | null;
  has_active_offers: boolean;
}

const PRIORITY_RANK: Record<RequestPriority, number> = {
  normal: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

@Injectable()
export class RequestsService {
  constructor(private readonly supabase: SupabaseService) {}

  async listMine(clientId: string) {
  const { data, error } = await this.supabase.admin
    .from('repair_requests')
    .select(
      'id, title, description, category_id, zone_id, status, available_from, available_until, created_at, expires_at, expected_attachment_count',
    )
    .eq('client_id', clientId)
    .order('created_at', { ascending: false });

  if (error) this.fail('No se pudieron consultar tus solicitudes.');

  const requests = data ?? [];
  const draftIds = requests
    .filter((request) => request.status === 'draft')
    .map((request) => request.id);

  if (draftIds.length === 0) {
    return requests.map((request) => ({
      ...request,
      uploadedPositions: [],
    }));
  }

  const { data: attachments, error: attachmentsError } =
    await this.supabase.admin
      .from('request_attachments')
      .select('request_id, upload_position')
      .in('request_id', draftIds)
      .not('upload_position', 'is', null);

  if (attachmentsError) {
    this.fail('No se pudo consultar el progreso de las fotos.');
  }

  const positionsByRequest = new Map<string, number[]>();

  for (const attachment of attachments ?? []) {
    const positions = positionsByRequest.get(attachment.request_id) ?? [];
    positions.push(attachment.upload_position);
    positionsByRequest.set(attachment.request_id, positions);
  }

  return requests.map((request) => ({
    ...request,
    uploadedPositions: (positionsByRequest.get(request.id) ?? []).sort(
      (left, right) => left - right,
    ),
  }));
}
//-------------------------cambio en .select
  async listCompatible(workerId: string) {
    const profile = await this.getWorkerMatch(workerId);
    if (!profile.profileReady) return { profileReady: false, requests: [] };

    const { data, error } = await this.supabase.admin
      .from('repair_requests')
      .select('id, title, description, category_id, zone_id, available_from, available_until, created_at, published_at, expires_at')
      .eq('status', 'open')
      .in('category_id', profile.categories.map((category) => category.id))
      .in('zone_id', profile.zones.map((zone) => zone.id))
      .order('created_at', { ascending: false });

    if (error) this.fail('No se pudieron consultar las solicitudes compatibles.');

    const requests = data ?? [];
    if (requests.length === 0) {
      return { profileReady: true, requests: [] };
    }

    const priorityByRequest = await this.getCompatiblePriorityMap(
      requests.map((request) => request.id),
    );

    const categories = new Map(profile.categories.map((category) => [category.id, category]));
    const zones = new Map(profile.zones.map((zone) => [zone.id, zone]));

    return {
      profileReady: true,
      requests: requests
        .flatMap((request) => {
          const priority = priorityByRequest.get(request.id);
          if (!priority) return [];

          return [{
            ...request,
            priority,
            category: categories.get(request.category_id) ?? null,
            zone: zones.get(request.zone_id) ?? null,
          }];
        })
        .sort((left, right) =>
          PRIORITY_RANK[right.priority] - PRIORITY_RANK[left.priority] ||
          Date.parse(right.created_at) - Date.parse(left.created_at),
        ),
    };
  }

  async getCompatibleDetail(workerId: string, requestId: string) {
    const profile = await this.getWorkerMatch(workerId);
    if (!profile.profileReady) {
      throw new NotFoundException('No se encontró una solicitud compatible.');
    }

    const { data: request, error: requestError } = await this.supabase.admin
      .from('repair_requests')
      .select('id, title, description, category_id, zone_id, available_from, available_until, created_at, published_at, expires_at')
      .eq('id', requestId)
      .eq('status', 'open')
      .in('category_id', profile.categories.map((category) => category.id))
      .in('zone_id', profile.zones.map((zone) => zone.id))
      .maybeSingle();

    if (requestError) this.fail('No se pudo consultar el detalle de la solicitud.');
    if (!request) throw new NotFoundException('No se encontró una solicitud compatible.');

    const priorityByRequest = await this.getCompatiblePriorityMap([requestId]);
    const priority = priorityByRequest.get(requestId);
    if (!priority) {
      throw new NotFoundException('No se encontró una solicitud compatible.');
    }

    const { data: attachments, error: attachmentsError } = await this.supabase.admin
      .from('request_attachments')
      .select('id, storage_path, uploaded_at')
      .eq('request_id', requestId)
      .order('uploaded_at', { ascending: true });

    if (attachmentsError) this.fail('No se pudieron consultar las fotos de la solicitud.');

    const bucket = process.env.SUPABASE_REQUEST_PHOTOS_BUCKET ?? 'request-photos';
    const storage = this.supabase.admin.storage.from(bucket);
    const signedAttachments = await Promise.all(
      (attachments ?? []).map(async (attachment) => {
        const { data, error } = await storage.createSignedUrl(
          attachment.storage_path,
          SIGNED_URL_TTL_SECONDS,
        );
        if (error) this.fail('No se pudo preparar una foto de la solicitud.');
        return {
          id: attachment.id,
          uploaded_at: attachment.uploaded_at,
          signed_url: data.signedUrl,
        };
      }),
    );

    return {
      ...request,
      priority,
      category: profile.categories.find((category) => category.id === request.category_id) ?? null,
      zone: profile.zones.find((zone) => zone.id === request.zone_id) ?? null,
      attachments: signedAttachments,
    };
  }

  private async getCompatiblePriorityMap(
    requestIds: string[],
  ): Promise<Map<string, RequestPriority>> {
    if (requestIds.length === 0) {
      return new Map();
    }

    const { data, error } = await this.supabase.admin.rpc(
      'get_request_priorities',
      {
        p_request_ids: requestIds,
        p_as_of: new Date().toISOString(),
      },
    );

    if (error) {
      this.fail('No se pudo calcular la prioridad de las solicitudes.');
    }

    const priorityByRequest = new Map<string, RequestPriority>();
    const validPriorities = new Set<RequestPriority>([
      'normal',
      'medium',
      'high',
      'urgent',
    ]);

    for (const row of (data ?? []) as RequestPriorityRow[]) {
      if (row.priority === null) continue;

      if (!validPriorities.has(row.priority)) {
        this.fail('La API de prioridad devolvió un valor no válido.');
      }

      priorityByRequest.set(row.request_id, row.priority);
    }

    return priorityByRequest;
  }

  private async getWorkerMatch(workerId: string) {
    const client = this.supabase.admin;
    const [workerCategories, workerZones] = await Promise.all([
      client.from('worker_categories').select('category_id').eq('worker_id', workerId),
      client.from('worker_zones').select('zone_id').eq('worker_id', workerId),
    ]);

    if (workerCategories.error || workerZones.error) {
      this.fail('No se pudieron consultar las especialidades y zonas del trabajador.');
    }

    const categoryIds = [...new Set((workerCategories.data ?? []).map((row) => row.category_id))];
    const zoneIds = [...new Set((workerZones.data ?? []).map((row) => row.zone_id))];
    if (!categoryIds.length || !zoneIds.length) {
      return { profileReady: false as const, categories: [], zones: [] };
    }

    const [categoriesResult, zonesResult] = await Promise.all([
      client.from('categories').select('id, name').in('id', categoryIds).eq('is_active', true),
      client.from('service_zones').select('id, name, city').in('id', zoneIds).eq('is_active', true),
    ]);

    if (categoriesResult.error || zonesResult.error) {
      this.fail('No se pudieron verificar las categorías y zonas activas.');
    }

    const categories = categoriesResult.data ?? [];
    const zones = zonesResult.data ?? [];
    return {
      profileReady: categories.length > 0 && zones.length > 0,
      categories,
      zones,
    };
  }

  async getClientZone(clientId: string) {
    const { data, error } = await this.supabase.admin
      .from('client_profiles')
      .select('home_zone_id')
      .eq('user_id', clientId)
      .maybeSingle();

    if (error) this.fail('No se pudo consultar la zona del perfil.');
    if (!data) throw new NotFoundException('No se encontró el perfil del cliente.');
    return { homeZoneId: data.home_zone_id };
  }

  async create(clientId: string, value: unknown) {
  const input = parseCreateRequest(value);

  const { data, error } = await this.supabase.admin.rpc(
    'create_repair_request',
    {
      p_client_id: clientId,
      p_category_id: input.categoryId,
      p_zone_id: input.zoneId,
      p_title: input.title,
      p_description: input.description,
      p_available_from: input.availableFrom ?? null,
      p_available_until: input.availableUntil ?? null,
      p_expected_attachment_count: input.expectedAttachmentCount,
    },
  );

  if (error) {
    const message = getSupabaseErrorMessage(error);

    if (message.includes('category_unavailable')) {
      throw new BadRequestException('La categoría no está disponible.');
    }
    if (message.includes('zone_unavailable')) {
      throw new BadRequestException('La zona no está disponible.');
    }
    if (message.includes('client_profile_not_found')) {
      throw new NotFoundException('No se encontró el perfil del cliente.');
    }
    this.fail('No se pudo crear la solicitud.');
  }

  return data;
}

  async addAttachment(
  clientId: string,
  requestId: string,
  position: number,
  file?: UploadedImage,
) {
  if (!file) throw new BadRequestException('Adjunta una imagen.');
  if (!Number.isInteger(position) || position < 1) {
    throw new BadRequestException('La posición de la foto no es válida.');
  }

  const extension = IMAGE_EXTENSIONS[file.mimetype];
  if (!extension || !hasValidImageSignature(file.buffer, file.mimetype)) {
    throw new BadRequestException('El formato debe ser JPEG, PNG o WebP.');
  }
  if (!file.size || file.size > MAX_ATTACHMENT_BYTES) {
    throw new BadRequestException('La imagen debe pesar como máximo 10 MB.');
  }

  const client = this.supabase.admin;

  const { data: request, error: requestError } = await client
    .from('repair_requests')
    .select('id, status, expected_attachment_count')
    .eq('id', requestId)
    .eq('client_id', clientId)
    .maybeSingle();

  if (requestError) this.fail('No se pudo verificar la solicitud.');
  if (!request) throw new NotFoundException('No se encontró la solicitud.');

  if (position > request.expected_attachment_count) {
    throw new BadRequestException('La posición supera el total de fotos esperado.');
  }

  const contentHash = createHash('sha256').update(file.buffer).digest('hex');
  const filename = `${position}-${contentHash}.${extension}`;
  const storagePath = `${requestId}/${filename}`;
  const bucket = process.env.SUPABASE_REQUEST_PHOTOS_BUCKET ?? 'request-photos';
  const storage = client.storage.from(bucket);

  const { data: existing, error: existingError } = await client
    .from('request_attachments')
    .select('id, storage_path, uploaded_at, upload_position')
    .eq('request_id', requestId)
    .eq('upload_position', position)
    .maybeSingle();

  if (existingError) this.fail('No se pudo consultar la foto registrada.');

  if (existing) {
    if (existing.storage_path !== storagePath) {
      throw new ConflictException(
        'Ya existe una foto registrada para esa posición. Actualiza el borrador para consultar el progreso.',
      );
    }

    const publication = await this.tryPublish(clientId, requestId);
    return {
      ...existing,
      published: publication.published,
      status: publication.status,
    };
  }

  if (request.status !== 'draft') {
    throw new ConflictException('La solicitud ya no está en estado borrador.');
  }

  const { error: uploadError } = await storage.upload(storagePath, file.buffer, {
    contentType: file.mimetype,
    upsert: false,
  });

  if (uploadError && !(await this.storageObjectExists(storage, requestId, filename))) {
    this.fail('No se pudo subir la imagen al almacenamiento.');
  }

  const { data: attachment, error: insertError } = await client
    .from('request_attachments')
    .insert({
      request_id: requestId,
      storage_path: storagePath,
      upload_position: position,
    })
    .select('id, storage_path, uploaded_at, upload_position')
    .single();

  let savedAttachment = attachment;

  if (insertError) {
    if (insertError.code !== '23505') {
      this.fail('No se pudo registrar la foto de la solicitud.');
    }

    const { data: concurrentAttachment, error: concurrentError } = await client
      .from('request_attachments')
      .select('id, storage_path, uploaded_at, upload_position')
      .eq('request_id', requestId)
      .eq('upload_position', position)
      .maybeSingle();

    if (concurrentError) {
      this.fail('No se pudo verificar la foto registrada.');
    }

    if (!concurrentAttachment) {
      this.fail('No se pudo confirmar el registro de la foto.');
    }

    if (concurrentAttachment.storage_path !== storagePath) {
      // Solo se retira este objeto si no fue registrado por la solicitud.
      await storage.remove([storagePath]);
      throw new ConflictException(
        'Otra carga registró una foto distinta para esa posición.',
      );
    }

    savedAttachment = concurrentAttachment;
  }

  const publication = await this.tryPublish(clientId, requestId);

  return {
    ...savedAttachment,
    published: publication.published,
    status: publication.status,
  };
}

private async storageObjectExists(
  storage: ReturnType<typeof this.supabase.admin.storage.from>,
  folder: string,
  filename: string,
): Promise<boolean> {
  const { data, error } = await storage.list(folder, {
    search: filename,
    limit: 100,
    offset: 0,
  });

  if (error) return false;
  return (data ?? []).some((item) => item.name === filename);
}

private async tryPublish(clientId: string, requestId: string) {
  const { data, error } = await this.supabase.admin.rpc(
    'publish_repair_request',
    {
      p_client_id: clientId,
      p_request_id: requestId,
    },
  );

  if (error) {
    const message = getSupabaseErrorMessage(error);

    if (message.includes('attachments_incomplete')) {
      return { published: false, status: 'draft' };
    }
    if (message.includes('request_not_found')) {
      throw new NotFoundException('No se encontró la solicitud.');
    }
    if (message.includes('request_not_draft')) {
      throw new ConflictException('La solicitud ya no está en estado borrador.');
    }

    this.fail('No se pudo completar la publicación de la solicitud.');
  }

  return {
    published: true,
    status: 'open',
    request: data,
  };
}

  private fail(message: string): never {
    throw new InternalServerErrorException(message);
  }
}

function parseCreateRequest(value: unknown): CreateRequestInput {
  if (!value || typeof value !== 'object') {
    throw new BadRequestException('El cuerpo de la solicitud no es válido.');
  }

  const input = value as Record<string, unknown>;
  const categoryId =
    typeof input['categoryId'] === 'string' ? input['categoryId'].trim() : '';
  const zoneId =
    typeof input['zoneId'] === 'string' ? input['zoneId'].trim() : '';
  const title =
    typeof input['title'] === 'string' ? input['title'].trim() : '';
  const description =
    typeof input['description'] === 'string'
      ? input['description'].trim()
      : '';
  const availableFrom = optionalDate(input['availableFrom'], 'availableFrom');
  const availableUntil = optionalDate(input['availableUntil'], 'availableUntil');
  const expectedAttachmentCount = input['expectedAttachmentCount'];

  if (!isUuid(categoryId)) {
    throw new BadRequestException('Selecciona una categoría válida.');
  }
  if (!isUuid(zoneId)) {
    throw new BadRequestException('Selecciona una zona válida.');
  }
  if (title.length < 5 || title.length > 120) {
    throw new BadRequestException('El título debe tener entre 5 y 120 caracteres.');
  }
  if (description.length < 20 || description.length > 3000) {
    throw new BadRequestException(
      'La descripción debe tener entre 20 y 3000 caracteres.',
    );
  }
  if (
    !Number.isInteger(expectedAttachmentCount) ||
    (expectedAttachmentCount as number) < 0
  ) {
    throw new BadRequestException('El total de fotos no es válido.');
  }
  if (
    availableFrom &&
    availableUntil &&
    Date.parse(availableUntil) <= Date.parse(availableFrom)
  ) {
    throw new BadRequestException(
      'La fecha final debe ser posterior a la inicial.',
    );
  }

  return {
    categoryId,
    zoneId,
    title,
    description,
    availableFrom,
    availableUntil,
    expectedAttachmentCount: expectedAttachmentCount as number,
  };
}

function optionalDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException(`El campo ${field} debe ser una fecha válida.`);
  }

  // datetime-local llega sin zona; se interpreta explícitamente como hora boliviana.
  const localMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);

  if (localMatch) {
    const [, year, month, day, hour, minute, second = '0'] = localMatch;
    return laPazLocalTimeToIso(
      Number(year),
      Number(month),
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
      field,
    );
  }

  // También acepta un ISO con zona explícita.
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    throw new BadRequestException(`El campo ${field} debe ser una fecha válida.`);
  }
  return new Date(timestamp).toISOString();
}

function laPazLocalTimeToIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  field: string,
): string {
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = target;

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const values = Object.fromEntries(
      formatter
        .formatToParts(new Date(guess))
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, Number(part.value)]),
    );

    const represented = Date.UTC(
      values['year'],
      values['month'] - 1,
      values['day'],
      values['hour'],
      values['minute'],
      values['second'],
    );

    const difference = target - represented;
    if (difference === 0) break;
    guess += difference;
  }

  const check = Object.fromEntries(
    formatter
      .formatToParts(new Date(guess))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );

  if (
    check['year'] !== year ||
    check['month'] !== month ||
    check['day'] !== day ||
    check['hour'] !== hour ||
    check['minute'] !== minute ||
    check['second'] !== second
  ) {
    throw new BadRequestException(`El campo ${field} no es una hora válida.`);
  }

  return new Date(guess).toISOString();
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function hasValidImageSignature(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === 'image/png') {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }

  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }

  return false;
}
function getSupabaseErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' ? message : '';
}
