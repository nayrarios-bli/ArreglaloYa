import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SupabaseService } from '../database/supabase.service.js';

interface ExpirationResult {
  lockAcquired: boolean;
  expiredCount: number;
}

@Injectable()
export class RequestExpirationScheduler
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(
    RequestExpirationScheduler.name,
  );

  constructor(private readonly supabase: SupabaseService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.runExpiration('startup');
  }

  @Cron('0 0 0 * * *', {
    name: 'request-expiration-daily',
    timeZone: 'America/La_Paz',
    waitForCompletion: true,
  })
  async runDailyExpiration(): Promise<void> {
    await this.runExpiration('daily');
  }

  private async runExpiration(
    trigger: 'startup' | 'daily',
  ): Promise<void> {
    const { data, error } = await this.supabase.admin.rpc(
      'expire_stale_repair_requests',
    );

    if (error) {
      this.logger.error(
        `No se pudo ejecutar la expiración (${trigger}): ${error.message}`,
      );
      return;
    }

    if (!data || typeof data !== 'object') {
      this.logger.error(
        `La función de expiración devolvió una respuesta inválida (${trigger}).`,
      );
      return;
    }

    const result = data as ExpirationResult;

    if (!result.lockAcquired) {
      this.logger.debug(
        `La expiración (${trigger}) ya está siendo ejecutada por otra instancia.`,
      );
      return;
    }

    this.logger.log(
      `Revisión de expiración (${trigger}) completada. ` +
        `Solicitudes expiradas: ${result.expiredCount}.`,
    );
  }
}
