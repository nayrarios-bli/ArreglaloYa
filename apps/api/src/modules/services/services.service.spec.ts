import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { SupabaseService } from '../../database/supabase.service.js';
import { canShareContact, ServicesService } from './services.service.js';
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

  it('expone los campos de descuento del servicio', async () => {
    const rows = [
      {
        id: 'activo',
        request_id: 'r1',
        client_id: CLIENT_ID,
        worker_id: WORKER_ID,
        status: 'scheduled',
        final_amount: 95,
        discount_percentage: 5,
        discount_amount: 5,
        created_at: '2026-12-01T10:00:00Z',
      },
    ];
    const { service } = createService(undefined, {
      profiles: [
        { data: { role: 'client' }, error: null },
        { data: [], error: null },
      ],
      services: [{ data: rows, error: null }],
      repair_requests: [{ data: [], error: null }],
      service_events: [{ data: [], error: null }],
    });

    const [item] = await service.listMine(CLIENT_ID);

    expect(item.discount_percentage).toBe(5);
    expect(item.discount_amount).toBe(5);
    expect(item.final_amount).toBe(95);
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
