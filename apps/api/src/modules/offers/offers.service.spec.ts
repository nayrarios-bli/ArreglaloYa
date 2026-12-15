import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CreateOfferDto } from './dto/create-offer.dto.js';
import { CreatedOffer, OffersRepository, SelectedOfferResult } from './offers.repository.js';
import { OffersService } from './offers.service.js';

const REQUEST_ID = 'b030244f-aa4b-4f56-9749-0aa419e80950';
const WORKER_ID = '898e7a63-1a4e-47f0-951d-e27975a96df5';
const CATEGORY_ID = 'c20a61dc-a903-44a4-94c0-5c7b3de8cab1';
const ZONE_ID = 'ad190525-9d10-46c6-9529-2fed9999ad41';
const CLIENT_ID_FOR_SELECT = '11111111-2222-4333-8444-555555555555';

const createdOffer: CreatedOffer = {
  id: 'offer-id',
  request_id: REQUEST_ID,
  worker_id: WORKER_ID,
  estimated_amount: 250,
  requires_visit: false,
  message: 'Puedo atender el trabajo.',
  status: 'submitted',
  created_at: '2026-11-20T12:00:00.000Z',
};

describe('OffersService', () => {
  it('creates an offer for an approved worker with a matching open request', async () => {
    const { service, repository } = createService();

    await expect(service.createOffer(REQUEST_ID, WORKER_ID, validInput())).resolves.toEqual(createdOffer);
    expect(repository.createOffer).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      workerId: WORKER_ID,
      estimatedAmount: 250,
      requiresVisit: false,
      message: 'Puedo atender el trabajo.',
    });
  });

  it('rejects workers whose profiles are not approved', async () => {
    const { service, repository } = createService({ reviewStatus: 'pending' });

    await expect(service.createOffer(REQUEST_ID, WORKER_ID, validInput())).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.getRequest).not.toHaveBeenCalled();
  });

  it('propagates selected offer conflicts from the repository', async () => {
    const { service, repository } = createService();
    repository.createOffer.mockRejectedValueOnce(
      new ConflictException(
        'La solicitud ya no está disponible para recibir ofertas.',
      ),
    );

    await expect(
      service.createOffer(REQUEST_ID, WORKER_ID, validInput()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects requests that do not match the worker profile', async () => {
    const { service, repository } = createService({ hasCategory: false });

    await expect(service.createOffer(REQUEST_ID, WORKER_ID, validInput())).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.createOffer).not.toHaveBeenCalled();
  });

  describe('selectOfferForClient', () => {
    const OFFER_ID = 'offer-id';
    const CLIENT_ID = 'client-id';

    const selectedOffer: SelectedOfferResult = {
      offer_id: OFFER_ID,
      service_id: 'service-id',
      final_amount: 95,
      requires_visit: false,
      discount_percentage: 5,
      discount_amount: 5,
    };

    it('devuelve el descuento del 5% en primera contratación', async () => {
      const { service, repository } = createService();
      repository.selectOfferAtomically = vi.fn().mockResolvedValue(selectedOffer);

      const result = await service.selectOfferForClient(REQUEST_ID, OFFER_ID, CLIENT_ID_FOR_SELECT);

      expect(result.discount_percentage).toBe(5);
      expect(result.discount_amount).toBe(5);
      expect(result.final_amount).toBe(95);
      expect(repository.selectOfferAtomically).toHaveBeenCalledWith({
        requestId: REQUEST_ID,
        offerId: OFFER_ID,
        clientId: CLIENT_ID_FOR_SELECT,
      });
    });

    it('devuelve 0% de descuento cuando ya hay contratación previa con el mismo prestador', async () => {
      const { service, repository } = createService();
      repository.selectOfferAtomically = vi.fn().mockResolvedValue({
        ...selectedOffer,
        final_amount: 100,
        discount_percentage: 0,
        discount_amount: 0,
      });

      const result = await service.selectOfferForClient(REQUEST_ID, OFFER_ID, CLIENT_ID_FOR_SELECT);

      expect(result.discount_percentage).toBe(0);
      expect(result.discount_amount).toBe(0);
      expect(result.final_amount).toBe(100);
    });

    it('aplica el 5% cuando la contratación previa está cancelada', async () => {
      const { service, repository } = createService();
      repository.selectOfferAtomically = vi.fn().mockResolvedValue(selectedOffer);

      const result = await service.selectOfferForClient(REQUEST_ID, OFFER_ID, CLIENT_ID_FOR_SELECT);

      expect(result.discount_percentage).toBe(5);
      expect(result.discount_amount).toBe(5);
      expect(result.final_amount).toBe(95);
    });
  });
});

function validInput(): CreateOfferDto {
  return {
    estimatedAmount: 250,
    requiresVisit: false,
    message: '  Puedo atender el trabajo.  ',
  };
}

function createService(options: {
  reviewStatus?: string;
  hasCategory?: boolean;
} = {}) {
  const repository = {
    getWorkerReviewStatus: vi.fn().mockResolvedValue(options.reviewStatus ?? 'approved'),
    getRequest: vi.fn().mockResolvedValue({
      id: REQUEST_ID,
      category_id: CATEGORY_ID,
      zone_id: ZONE_ID,
      status: 'open',
      expires_at: '2099-12-31T23:59:59.000Z',
    }),
    getRequestForClient: vi.fn().mockResolvedValue({
      id: REQUEST_ID,
      client_id: CLIENT_ID_FOR_SELECT,
      status: 'open',
    }),
    workerHasCategory: vi.fn().mockResolvedValue(options.hasCategory ?? true),
    workerHasZone: vi.fn().mockResolvedValue(true),
    createOffer: vi.fn().mockResolvedValue(createdOffer),
    selectOfferAtomically: vi.fn(),
  };

  return {
    repository,
    service: new OffersService(repository as unknown as OffersRepository),
  };
}
