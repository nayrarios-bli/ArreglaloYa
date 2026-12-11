import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { SupabaseService } from '../../database/supabase.service.js';
import { parseSchedule, ScheduleService } from './schedule.service.js';
import { createSupabaseMock } from './testing/supabase-mock-spec.js';

const SERVICE_ID = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const CLIENT_ID = '11111111-2222-4333-8444-555555555555';
const WORKER_ID = '66666666-7777-4888-9999-000000000000';
const OTHER_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

const scheduledService = {
  id: SERVICE_ID,
  client_id: CLIENT_ID,
  worker_id: WORKER_ID,
  status: 'scheduled',
};

function createService(options: {
  service?: Record<string, unknown> | null;
  overlap?: Record<string, unknown> | null;
  rpcResult?: { data: unknown; error: unknown };
} = {}) {
  const supabase = createSupabaseMock(
    {
      services: [
        { data: options.service === undefined ? scheduledService : options.service, error: null },
        { data: options.overlap ?? null, error: null },
      ],
    },
    options.rpcResult ?? {
      data: { ...scheduledService, request_id: 'request-id', scheduled_start: 'start', scheduled_end: 'end' },
      error: null,
    },
  );
  const service = new ScheduleService(supabase as unknown as SupabaseService);
  return { service, supabase };
}

describe('parseSchedule', () => {
  it('acepta un horario futuro con zona horaria y lo normaliza a UTC', () => {
    const startsAt = hoursFromNow(24);
    const endsAt = hoursFromNow(26);

    expect(parseSchedule({ startsAt, endsAt })).toEqual({ startsAt, endsAt });
  });

  it('rechaza fechas sin zona horaria', () => {
    expect(() => parseSchedule({ startsAt: '2030-01-01T10:00', endsAt: '2030-01-01T12:00' })).toThrow(
      'La fecha de inicio debe incluir zona horaria.',
    );
  });

  it('rechaza horarios en el pasado', () => {
    expect(() => parseSchedule({ startsAt: hoursFromNow(-2), endsAt: hoursFromNow(1) })).toThrow(
      'El horario no puede estar en el pasado.',
    );
  });

  it('rechaza un fin igual o anterior al inicio', () => {
    const startsAt = hoursFromNow(24);

    expect(() => parseSchedule({ startsAt, endsAt: startsAt })).toThrow(BadRequestException);
  });
});

describe('ScheduleService.updateSchedule', () => {
  it('guarda el horario y su evento con agree_service_schedule', async () => {
    const { service, supabase } = createService();
    const startsAt = hoursFromNow(24);
    const endsAt = hoursFromNow(26);

    await expect(
      service.updateSchedule(SERVICE_ID, CLIENT_ID, 'client', { startsAt, endsAt }),
    ).resolves.toMatchObject({ id: SERVICE_ID, status: 'scheduled' });

    expect(supabase.rpc).toHaveBeenCalledWith('agree_service_schedule', {
      p_service_id: SERVICE_ID,
      p_actor_id: CLIENT_ID,
      p_starts_at: startsAt,
      p_ends_at: endsAt,
    });
  });

  it('responde 409 si el trabajador ya tiene otro servicio en ese horario', async () => {
    const { service, supabase } = createService({ overlap: { id: 'otro-servicio' } });

    await expect(
      service.updateSchedule(SERVICE_ID, CLIENT_ID, 'client', {
        startsAt: hoursFromNow(24),
        endsAt: hoursFromNow(26),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('responde 409 cuando la base de datos detecta la superposición (23P01)', async () => {
    const { service } = createService({ rpcResult: { data: null, error: { code: '23P01' } } });

    await expect(
      service.updateSchedule(SERVICE_ID, CLIENT_ID, 'client', {
        startsAt: hoursFromNow(24),
        endsAt: hoursFromNow(26),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('no permite coordinar el horario a quien no participa en el servicio', async () => {
    const { service } = createService();

    await expect(
      service.updateSchedule(SERVICE_ID, OTHER_ID, 'client', {
        startsAt: hoursFromNow(24),
        endsAt: hoursFromNow(26),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('no permite cambiar el horario de un servicio que ya empezó', async () => {
    const { service } = createService({ service: { ...scheduledService, status: 'in_progress' } });

    await expect(
      service.updateSchedule(SERVICE_ID, CLIENT_ID, 'client', {
        startsAt: hoursFromNow(24),
        endsAt: hoursFromNow(26),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
