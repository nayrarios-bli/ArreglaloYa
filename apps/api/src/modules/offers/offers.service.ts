import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateOfferDto } from './dto/create-offer.dto.js';
import {
  CreatedOffer,
  OffersRepository,
} from './offers.repository.js';

@Injectable()
export class OffersService {
  constructor(
    private readonly offersRepository: OffersRepository,
  ) {}

  async createOffer(
  requestId: string,
  workerId: string,
  input: CreateOfferDto,
): Promise<CreatedOffer> {
  const pricing = this.resolvePricing(input);
  this.validateOfferData(input);

  const reviewStatus =
    await this.offersRepository.getWorkerReviewStatus(workerId);

  if (reviewStatus !== 'approved') {
    throw new ForbiddenException(
      'El perfil del trabajador debe estar aprobado.',
    );
  }

  const request = await this.offersRepository.getRequest(requestId);

  if (!request) {
    throw new NotFoundException('La solicitud no existe.');
  }

  const categoryMatches =
    await this.offersRepository.workerHasCategory(
      workerId,
      request.category_id,
    );

  const zoneMatches = await this.offersRepository.workerHasZone(
    workerId,
    request.zone_id,
  );

  if (!categoryMatches || !zoneMatches) {
    throw new ForbiddenException(
      'La solicitud no es compatible con tu perfil.',
    );
  }

  return this.offersRepository.createOffer({
    requestId,
    workerId,
    ...pricing,
    requiresVisit: input.requiresVisit,
    message: input.message?.trim() || null,
  });
}

  private resolvePricing(input: CreateOfferDto) {
    if (input.hourlyEstimate) {
      if (input.estimatedAmount !== undefined) {
        throw new BadRequestException('Elige calcular por hora o ingresar un monto directo.');
      }

      const { hourlyRate, estimatedHours, materialCost = 0 } = input.hourlyEstimate;
      const rateInCents = Math.round(hourlyRate * 100);
      const hundredthsOfAnHour = Math.round(estimatedHours * 100);
      const laborInCents = Math.floor((rateInCents * hundredthsOfAnHour + 50) / 100);
      const materialsInCents = Math.round(materialCost * 100);
      return {
        estimatedAmount: (laborInCents + materialsInCents) / 100,
        breakdown: {
          laborAmount: laborInCents / 100,
          materialAmount: materialsInCents / 100,
        },
      };
    }

    if (
      typeof input.estimatedAmount !== 'number' ||
      !Number.isFinite(input.estimatedAmount) ||
      input.estimatedAmount < 0
    ) {
      throw new BadRequestException('Ingresa un monto estimado o calcula el precio por hora.');
    }
    return { estimatedAmount: input.estimatedAmount };
  }

  private validateOfferData(input: CreateOfferDto): void {
    if (typeof input.requiresVisit !== 'boolean') {
      throw new BadRequestException(
        'Indica si la oferta requiere una visita previa.',
      );
    }

    if (
      input.message !== undefined &&
      typeof input.message !== 'string'
    ) {
      throw new BadRequestException('El mensaje debe ser texto.');
    }
  }

  async cancelRequest(requestId: string, clientId: string) {
    return this.offersRepository.cancelRequest(requestId, clientId);
  }

  async listOffersForClient(
  requestId: string,
  clientId: string,
) {
  const request =
    await this.offersRepository.getRequestForClient(requestId);

  if (!request) {
    throw new NotFoundException('La solicitud no existe.');
  }

  if (request.client_id !== clientId) {
    throw new ForbiddenException(
      'No puedes consultar ofertas de otra persona.',
    );
  }

  if (
    request.status !== 'open' &&
    request.status !== 'in_service'
  ) {
    throw new ConflictException(
      'La solicitud ya no está disponible para revisar ofertas.',
    );
  }

  return this.offersRepository.listOffersForRequest(requestId);
}

async selectOfferForClient(
  requestId: string,
  offerId: string,
  clientId: string,
) {
  const request =
    await this.offersRepository.getRequestForClient(requestId);

  if (!request) {
    throw new NotFoundException('La solicitud no existe.');
  }

  if (request.client_id !== clientId) {
    throw new ForbiddenException(
      'No puedes seleccionar ofertas de otra persona.',
    );
  }

  return this.offersRepository.selectOfferAtomically({
    requestId,
    offerId,
    clientId,
  });
}

async getPublicWorkerProfileForOffer(
  requestId: string,
  offerId: string,
  clientId: string,
) {
  const request =
    await this.offersRepository.getRequestForClient(requestId);

  if (!request) {
    throw new NotFoundException('La solicitud no existe.');
  }

  if (request.client_id !== clientId) {
    throw new ForbiddenException(
      'No puedes consultar ofertas de otra persona.',
    );
  }

  const offer =
    await this.offersRepository.getOfferForPublicProfile(
      requestId,
      offerId,
    );

  if (!offer) {
    throw new NotFoundException(
      'La oferta no existe para esta solicitud.',
    );
  }

  return this.offersRepository.getPublicWorkerProfile(
    offer.worker_id,
  );
}

async withdrawOffer(offerId: string, workerId: string) {
  return this.offersRepository.withdrawOfferAtomically(
    offerId,
    workerId,
  );
}

}
