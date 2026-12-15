import { BadRequestException, ConflictException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service.js';
import { createHmac, randomInt } from 'node:crypto';

const CONTACT_STATUSES = ['scheduled', 'in_progress', 'completed'];

// Regla HU-23: solo se comparte el contacto de servicios vigentes o finalizados
// (para coordinar el trabajo y el pago); nunca de servicios cancelados.
export function canShareContact(status: string): boolean {
  return CONTACT_STATUSES.includes(status);
}

// Resumen compartible del servicio: textos que se muestran en el resumen.
const SUMMARY_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Programado',
  in_progress: 'En curso',
  completed: 'Finalizado',
  cancelled: 'Cancelado',
};

const SUMMARY_DATE = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const SUMMARY_TIME = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface ServiceSummaryData {
  title: string;
  category: string;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  finalAmount: number | string | null;
}

// Regla del resumen: si falta el horario o el precio, se indica en vez de dejarlo vacío.
// No incluye teléfono ni dirección, porque el resumen se comparte fuera de la plataforma.
export function buildServiceSummary(data: ServiceSummaryData): string {
  const status = SUMMARY_STATUS_LABELS[data.status] ?? data.status;
  return [
    'Resumen del servicio - ArreglaloYa',
    `Servicio: ${data.title} (${data.category})`,
    `Estado: ${status}`,
    `Fecha: ${formatSummaryDate(data.scheduledStart, data.scheduledEnd)}`,
    `Precio: ${formatSummaryPrice(data.finalAmount)}`,
  ].join('\n');
}

function formatSummaryDate(start: string | null, end: string | null): string {
  if (!start || !end) return 'Por acordar';
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return 'Por acordar';
  const day = SUMMARY_DATE.format(startDate);
  const endDay = SUMMARY_DATE.format(endDate);
  const range = `${SUMMARY_TIME.format(startDate)} - ${SUMMARY_TIME.format(endDate)}`;
  return day === endDay ? `${day}, ${range}` : `${day} ${SUMMARY_TIME.format(startDate)} - ${endDay} ${SUMMARY_TIME.format(endDate)}`;
}

function formatSummaryPrice(value: number | string | null): string {
  if (value === null || value === '') return 'Por definir';
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return 'Por definir';
  return `Bs ${amount.toFixed(2)}`;
}

@Injectable()
export class ServicesService {
  constructor(private readonly supabase: SupabaseService) {}

  async listMine(userId: string) {
    const db = this.supabase.admin;
    const { data: profile, error: profileError } = await db.from('profiles').select('role').eq('id', userId).single();
    if (profileError || !profile || !['client', 'worker'].includes(profile.role)) throw new NotFoundException('No se encontró el perfil.');
    const ownerColumn = profile.role === 'client' ? 'client_id' : 'worker_id';
    const { data: rows, error } = await db.from('services').select('id, request_id, client_id, worker_id, status, scheduled_start, scheduled_end, final_amount, created_at, started_at, completed_at, offer:offers(requires_visit)').eq(ownerColumn, userId).order('created_at', { ascending: false });
    if (error) throw new InternalServerErrorException('No se pudieron consultar los servicios.');
    const ids = (rows ?? []).map((row) => row.id);
    if (!ids.length) return [];
    const requestIds = (rows ?? []).map((row) => row.request_id);
    const counterpartIds = [...new Set((rows ?? []).map((row) => profile.role === 'client' ? row.worker_id : row.client_id))];
    const [requests, events, counterpartProfiles] = await Promise.all([
      db.from('repair_requests').select('id, title, category_id').in('id', requestIds),
      db.from('service_events').select('service_id, event_type, created_at').in('service_id', ids).order('created_at', { ascending: true }),
      db.from('profiles').select('id, phone').in('id', counterpartIds),
    ]);
    if (requests.error || events.error || counterpartProfiles.error) throw new InternalServerErrorException('No se pudo cargar el historial de servicios.');
    const requestMap = new Map((requests.data ?? []).map((r) => [r.id, r]));
    const categoryIds = [...new Set((requests.data ?? []).map((r) => r.category_id).filter(Boolean))];
    const { data: categories, error: categoriesError } = categoryIds.length
      ? await db.from('categories').select('id, name').in('id', categoryIds)
      : { data: [], error: null };
    if (categoriesError) throw new InternalServerErrorException('No se pudieron consultar las categorías.');
    const categoryMap = new Map((categories ?? []).map((category) => [category.id, category.name]));
    const eventMap = new Map<string, { status: string; at: string }[]>();
    for (const event of events.data ?? []) {
      const list = eventMap.get(event.service_id) ?? [];
      list.push({ status: event.event_type, at: event.created_at });
      eventMap.set(event.service_id, list);
    }
    const contacts = new Map((counterpartProfiles.data ?? []).map((p) => [p.id, p.phone]));
    return (rows ?? []).map((row) => ({
      ...row,
      title: requestMap.get(row.request_id)?.title ?? 'Servicio',
      category: categoryMap.get(requestMap.get(row.request_id)?.category_id ?? '') ?? 'Servicio',
      // HU-23 / HU-NF01: el teléfono de la otra parte solo se comparte
      // mientras el servicio sigue vigente; en un servicio cancelado se oculta.
      contact_phone: canShareContact(row.status)
        ? contacts.get(profile.role === 'client' ? row.worker_id : row.client_id) ?? null
        : null,
      // HU-21: el historial siempre empieza con la creación del servicio,
      // seguida de todos sus eventos (horario, cotizaciones, inicio, cierre).
      history: [{ status: 'scheduled', at: row.created_at }, ...(eventMap.get(row.id) ?? [])],
    }));
  }

  async getWorkerService(serviceId: string, workerId: string) {
    const { data, error } = await this.supabase.admin
      .from('services')
      .select('id, status, started_at, completed_at')
      .eq('id', serviceId)
      .eq('worker_id', workerId)
      .maybeSingle();
    if (error) throw new InternalServerErrorException('No se pudo consultar el servicio.');
    if (!data) throw new NotFoundException('No se encontró el servicio.');
    return data;
  }

  async updateStatus(serviceId: string, workerId: string, value: unknown, code?: unknown) {
    if (value !== 'in_progress' && value !== 'completed') {
      throw new BadRequestException('El estado solicitado no es válido.');
    }
    if (value === 'completed') {
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        throw new BadRequestException('Ingresa el código de 6 dígitos que te dio el cliente.');
      }

      const { data, error } = await this.supabase.admin.rpc('complete_service_with_code', {
        p_service_id: serviceId,
        p_worker_id: workerId,
        p_code_digest: this.digestCompletionCode(serviceId, code),
      });
      if (error?.code === 'P0002') throw new NotFoundException('No se encontró el servicio.');
      if (error?.code === '22023') throw new ConflictException('El servicio ya no permite finalizar.');
      if (error?.code === '55000' && error.message?.includes('service_payment_required')) {
        throw new ConflictException('Antes de cerrar, el cliente debe confirmar el pago del importe acordado.');
      }
      if (error?.code === '55000' && error.message?.includes('price_change_pending')) {
        throw new ConflictException('Resuelve el aumento de cotización pendiente antes de cerrar el servicio.');
      }
      if (error) throw new InternalServerErrorException('No se pudo finalizar el servicio.');
      if (!data?.id) {
        throw new BadRequestException('El código no es válido, venció o agotó sus intentos.');
      }
      return data;
    }
    const { data, error } = await this.supabase.admin.rpc('transition_service_status', {
      p_service_id: serviceId,
      p_actor_id: workerId,
      p_new_status: value,
    });
    if (error?.code === 'P0001' && error.message?.includes('schedule_required')) {
      throw new ConflictException('Antes de iniciar el servicio, el cliente y el trabajador deben acordar el horario.');
    }
    if (error?.code === 'P0002') throw new NotFoundException('No se encontró el servicio.');
    if (error?.code === '42501') throw new NotFoundException('No se encontró el servicio.');
    if (error?.code === '22023') throw new ConflictException('El servicio ya no permite ese cambio de estado.');
    if (error) throw new InternalServerErrorException('No se pudo actualizar el estado del servicio.');
    return data;
  }

  async cancelService(serviceId: string, clientId: string) {
    const { data, error } = await this.supabase.admin.rpc('cancel_service', {
      p_service_id: serviceId,
      p_client_id: clientId,
    });

    if (error) {
      const message = error.message ?? '';

      if (message.includes('SERVICE_NOT_FOUND')) {
        throw new NotFoundException('El servicio no existe.');
      }

      if (message.includes('SERVICE_NOT_CANCELLABLE')) {
        throw new ConflictException(
          'El servicio no se puede cancelar en su estado actual.',
        );
      }

      throw new InternalServerErrorException('No se pudo cancelar el servicio.');
    }

    return data;
  }

  async issueCompletionCode(serviceId: string, clientId: string) {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const { data, error } = await this.supabase.admin.rpc('issue_service_completion_code', {
      p_service_id: serviceId,
      p_client_id: clientId,
      p_code_digest: this.digestCompletionCode(serviceId, code),
    });
    if (error?.code === 'P0002') throw new NotFoundException('No se encontró el servicio.');
    if (error?.code === '22023' && error.message?.includes('final_quote_required')) {
      throw new ConflictException('El cliente debe aceptar la cotización definitiva antes de generar el código.');
    }
    if (error?.code === '22023') throw new ConflictException('El servicio debe estar en curso y tener el precio final acordado.');
    if (error?.code === '55000' && error.message?.includes('service_payment_required')) {
      throw new ConflictException('Primero registra el pago simulado para habilitar el código de cierre.');
    }
    if (error?.code === '55000' && error.message?.includes('price_change_pending')) {
      throw new ConflictException('Resuelve el aumento de cotización pendiente antes de generar el código.');
    }
    if (error || !data) throw new InternalServerErrorException('No se pudo generar el código.');
    return { code, expiresAt: data };
  }

  // Resumen compartible: solo el cliente o el trabajador del servicio pueden generarlo.
  async getSummary(serviceId: string, userId: string) {
    const db = this.supabase.admin;
    const { data: service, error } = await db
      .from('services')
      .select('id, request_id, client_id, worker_id, status, scheduled_start, scheduled_end, final_amount')
      .eq('id', serviceId)
      .maybeSingle();
    if (error) throw new InternalServerErrorException('No se pudo consultar el servicio.');
    // Si no existe o no participa, responde lo mismo para no revelar servicios ajenos.
    if (!service || (service.client_id !== userId && service.worker_id !== userId)) {
      throw new NotFoundException('No se encontró el servicio.');
    }

    const { data: request, error: requestError } = await db
      .from('repair_requests')
      .select('title, category_id')
      .eq('id', service.request_id)
      .maybeSingle();
    if (requestError) throw new InternalServerErrorException('No se pudo consultar la solicitud.');

    let category = 'Sin categoría';
    if (request?.category_id) {
      const { data: categoryRow, error: categoryError } = await db
        .from('categories')
        .select('name')
        .eq('id', request.category_id)
        .maybeSingle();
      if (categoryError) throw new InternalServerErrorException('No se pudo consultar la categoría.');
      category = categoryRow?.name ?? category;
    }

    const summary: ServiceSummaryData = {
      title: request?.title?.trim() || 'Servicio',
      category,
      status: service.status,
      scheduledStart: service.scheduled_start,
      scheduledEnd: service.scheduled_end,
      finalAmount: service.final_amount,
    };
    return { serviceId: service.id, ...summary, text: buildServiceSummary(summary) };
  }

  private digestCompletionCode(serviceId: string, code: string): string {
    const secret = process.env.SUPABASE_SECRET_KEY;
    if (!secret) throw new InternalServerErrorException('No se pudo validar el código de cierre.');
    return createHmac('sha256', secret).update(`${serviceId.toLowerCase()}:${code}`).digest('hex');
  }
}
