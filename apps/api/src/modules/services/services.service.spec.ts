import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../database/supabase.service.js';
import { buildServiceSummary, canShareContact, ServicesService } from './services.service.js';
import { createSupabaseMock } from './testing/supabase-mock-spec.js';

const SERVICE_ID = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const CLIENT_ID = '11111111-2222-4333-8444-555555555555';
const WORKER_ID = '66666666-7777-4888-9999-000000000000';

function createService(
  rpcResult: { data: unknown; error: unknown } = { data: null, error: null },
  responses: Record<string, { data: unknown; error: unknown }[]> = {},
) {
  vi.stubEnv('SUPABASE_SECRET_KEY', 'clave-de-prueba');
  const supabase = createSupabaseMock(responses, rpcResult);
  const service = new ServicesService(supabase as unknown as SupabaseService);
  return { service, supabase };
}

describe('canShareContact', () => {
  it('comparte el contacto en servicios vigentes o finalizados', () => {
    expect(canShareContact('scheduled')).toBe(true);
    expect(canShareContact('in_progress')).toBe(true);
    expect(canShareContact('completed')).toBe(true);
  });

  it('no comparte el contacto en servicios cancelados', () => {
    expect(canShareContact('cancelled')).toBe(false);
  });
});

describe('ServicesService.updateStatus', () => {
  it('rechaza estados que el trabajador no puede asignar', async () => {
    const { service, supabase } = createService();

    await expect(service.updateStatus(SERVICE_ID, WORKER_ID, 'cancelled')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('exige el código de 6 dígitos para finalizar', async () => {
    const { service, supabase } = createService();

    await expect(service.updateStatus(SERVICE_ID, WORKER_ID, 'completed', '12')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('inicia el servicio con transition_service_status', async () => {
    const started = { id: SERVICE_ID, status: 'in_progress' };
    const { service, supabase } = createService({ data: started, error: null });

    await expect(service.updateStatus(SERVICE_ID, WORKER_ID, 'in_progress')).resolves.toEqual(started);
    expect(supabase.rpc).toHaveBeenCalledWith('transition_service_status', {
      p_service_id: SERVICE_ID,
      p_actor_id: WORKER_ID,
      p_new_status: 'in_progress',
    });
  });

  it('no permite iniciar un servicio sin horario acordado', async () => {
    const { service } = createService({
      data: null,
      error: { code: 'P0001', message: 'schedule_required' },
    });

    await expect(service.updateStatus(SERVICE_ID, WORKER_ID, 'in_progress')).rejects.toThrow(
      'Antes de iniciar el servicio, el cliente y el trabajador deben acordar el horario.',
    );
  });

  it('rechaza transiciones no permitidas con 409', async () => {
    const { service } = createService({ data: null, error: { code: '22023' } });

    await expect(service.updateStatus(SERVICE_ID, WORKER_ID, 'in_progress')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('informa cuando el código de cierre es incorrecto o venció', async () => {
    const { service } = createService({ data: null, error: null });

    await expect(service.updateStatus(SERVICE_ID, WORKER_ID, 'completed', '123456')).rejects.toThrow(
      'El código no es válido, venció o agotó sus intentos.',
    );
  });
});

describe('ServicesService.listMine', () => {
  it('oculta el teléfono de la otra parte en servicios cancelados', async () => {
    const rows = [
      { id: 'activo', request_id: 'r1', client_id: CLIENT_ID, worker_id: WORKER_ID, status: 'scheduled', created_at: '2026-12-01T10:00:00Z' },
      { id: 'cancelado', request_id: 'r2', client_id: CLIENT_ID, worker_id: WORKER_ID, status: 'cancelled', created_at: '2026-12-02T10:00:00Z' },
    ];
    const { service } = createService(undefined, {
      profiles: [
        { data: { role: 'client' }, error: null },
        { data: [{ id: WORKER_ID, phone: '70000000' }], error: null },
      ],
      services: [{ data: rows, error: null }],
      repair_requests: [{ data: [], error: null }],
      service_events: [{ data: [], error: null }],
    });

    const result = await service.listMine(CLIENT_ID);

    expect(result.find((item) => item.id === 'activo')?.contact_phone).toBe('70000000');
    expect(result.find((item) => item.id === 'cancelado')?.contact_phone).toBe(null);
  });

  it('el historial empieza con la creación del servicio y luego sus eventos', async () => {
    const rows = [
      { id: 'activo', request_id: 'r1', client_id: CLIENT_ID, worker_id: WORKER_ID, status: 'scheduled', created_at: '2026-12-01T10:00:00Z' },
    ];
    const { service } = createService(undefined, {
      profiles: [
        { data: { role: 'client' }, error: null },
        { data: [], error: null },
      ],
      services: [{ data: rows, error: null }],
      repair_requests: [{ data: [], error: null }],
      service_events: [
        { data: [{ service_id: 'activo', event_type: 'schedule_agreed', created_at: '2026-12-02T10:00:00Z' }], error: null },
      ],
    });

    const [item] = await service.listMine(CLIENT_ID);

    expect(item.history).toEqual([
      { status: 'scheduled', at: '2026-12-01T10:00:00Z' },
      { status: 'schedule_agreed', at: '2026-12-02T10:00:00Z' },
    ]);
  });
});

describe('buildServiceSummary', () => {
  it('incluye servicio, estado, fecha y precio cuando hay datos', () => {
    const text = buildServiceSummary({
      title: 'Arreglo de pared',
      category: 'Albañilería',
      status: 'completed',
      scheduledStart: '2026-12-15T14:00:00Z',
      scheduledEnd: '2026-12-15T16:00:00Z',
      finalAmount: '150',
    });

    expect(text).toContain('Servicio: Arreglo de pared (Albañilería)');
    expect(text).toContain('Estado: Finalizado');
    expect(text).toContain('Fecha: 15/12/2026, 10:00 - 12:00');
    expect(text).toContain('Precio: Bs 150.00');
  });

  it('indica "Por acordar" y "Por definir" cuando falta el horario o el precio', () => {
    const text = buildServiceSummary({
      title: 'Cambio de grifo',
      category: 'Plomería',
      status: 'scheduled',
      scheduledStart: null,
      scheduledEnd: null,
      finalAmount: null,
    });

    expect(text).toContain('Estado: Programado');
    expect(text).toContain('Fecha: Por acordar');
    expect(text).toContain('Precio: Por definir');
  });
});

describe('ServicesService.getSummary', () => {
  const serviceRow = {
    id: SERVICE_ID,
    request_id: 'r1',
    client_id: CLIENT_ID,
    worker_id: WORKER_ID,
    status: 'in_progress',
    scheduled_start: null,
    scheduled_end: null,
    final_amount: 80,
  };

  it('genera el resumen para un participante del servicio', async () => {
    const { service } = createService(undefined, {
      services: [{ data: serviceRow, error: null }],
      repair_requests: [{ data: { title: 'Cambio de grifo', category_id: 'c1' }, error: null }],
      categories: [{ data: { name: 'Plomería' }, error: null }],
    });

    const result = await service.getSummary(SERVICE_ID, WORKER_ID);

    expect(result.text).toContain('Servicio: Cambio de grifo (Plomería)');
    expect(result.text).toContain('Estado: En curso');
    expect(result.text).toContain('Precio: Bs 80.00');
    expect(result.text).not.toContain('70000000');
  });

  it('no entrega el resumen a quien no participa en el servicio', async () => {
    const { service } = createService(undefined, {
      services: [{ data: serviceRow, error: null }],
    });

    await expect(service.getSummary(SERVICE_ID, 'otro-usuario')).rejects.toBeInstanceOf(NotFoundException);
  });
});
