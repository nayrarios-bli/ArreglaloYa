import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { SupabaseService } from '../database/supabase.service.js';
import { createSupabaseMock } from '../modules/services/testing/supabase-mock-spec.js';
import { PaymentsService } from './payments.service.js';

const SERVICE_ID = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const PAYMENT_ID = '7a2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
const CLIENT_ID = '11111111-2222-4333-8444-555555555555';
const WORKER_ID = '66666666-7777-4888-9999-000000000000';

function createService(
  responses: Record<string, { data: unknown; error: unknown }[]> = {},
  rpcResult: { data: unknown; error: unknown } = { data: null, error: null },
) {
  const supabase = createSupabaseMock(responses, rpcResult);
  const service = new PaymentsService(supabase as unknown as SupabaseService);
  return { service, supabase };
}

describe('PaymentsService simulated payment intents', () => {
  it('permite al trabajador aprobado preparar un QR con el importe calculado por la BD', async () => {
    const paymentIntent = {
      id: PAYMENT_ID,
      service_id: SERVICE_ID,
      amount: '125.50',
      method: 'qr',
      status: 'pending',
    };
    const { service, supabase } = createService(
      { worker_profiles: [{ data: { review_status: 'approved' }, error: null }] },
      { data: paymentIntent, error: null },
    );

    const result = await service.createIntent(SERVICE_ID, WORKER_ID, 'worker', { method: 'qr' });

    expect(result.paymentIntent).toEqual(paymentIntent);
    expect(result.simulated).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('create_service_payment_intent', {
      p_service_id: SERVICE_ID,
      p_worker_id: WORKER_ID,
      p_method: 'qr',
    });
  });

  it('no permite que el cliente prepare el cobro', async () => {
    const { service, supabase } = createService();

    await expect(service.createIntent(SERVICE_ID, CLIENT_ID, 'client', { method: 'qr' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('solo permite confirmar el pago simulado al cliente', async () => {
    const { service, supabase } = createService();

    await expect(service.confirmSimulatedPayment(PAYMENT_ID, WORKER_ID, 'worker'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('persiste la confirmación simulada mediante una función de negocio de Supabase', async () => {
    const paymentIntent = { id: PAYMENT_ID, service_id: SERVICE_ID, status: 'paid', amount: '125.50' };
    const { service, supabase } = createService({}, { data: paymentIntent, error: null });

    const result = await service.confirmSimulatedPayment(PAYMENT_ID, CLIENT_ID, 'client');

    expect(result.paymentIntent).toEqual(paymentIntent);
    expect(result.simulated).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('confirm_service_payment_simulated', {
      p_payment_id: PAYMENT_ID,
      p_client_id: CLIENT_ID,
    });
  });
});
