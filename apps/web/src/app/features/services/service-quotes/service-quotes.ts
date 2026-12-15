import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { API_URL } from '../../../core/api-url';
import { AuthService } from '../../../core/auth.service';

interface Quote {
  id: string;
  service_id: string;
  quote_type: 'estimate' | 'transport' | 'final';
  amount: number;
  notes: string | null;
  created_by: string;
  created_at: string;
  decision?: 'accepted' | 'rejected' | null;
}

type QuoteKind = 'transport' | 'final';

@Component({
  selector: 'app-service-quotes',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './service-quotes.html',
  styleUrl: './service-quotes.css',
})
export class ServiceQuotes {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly serviceId = input.required<string>();
  readonly isWorker = input.required<boolean>();
  readonly active = input.required<boolean>();
  readonly requiresVisit = input.required<boolean>();
  readonly discountPercentage = input<number>(0);
  readonly discountAmount = input<number>(0);
  readonly quoteDecided = output<void>();

  readonly quotes = signal<Quote[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly hasTransportQuote = computed(() =>
    this.quotes().some((q) => q.quote_type === 'transport'),
  );
  readonly hasFinalQuote = computed(() =>
    this.quotes().some((q) => q.quote_type === 'final'),
  );
  readonly nextKind = computed<QuoteKind>(() =>
    this.hasTransportQuote() ? 'final' : 'transport',
  );

  readonly labels = { transport: 'Transporte', final: 'Precio definitivo' };

  constructor() {
    effect(() => {
      const sid = this.serviceId();
      if (sid) {
        this.load();
      }
    });
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    const suffix = this.isWorker() ? '/mine' : '';
    this.http
      .get<Quote[]>(
        `${API_URL}/services/${this.serviceId()}/quotes${suffix}`,
        { headers: this.headers() },
      )
      .subscribe({
        next: (quotes) => {
          this.quotes.set(quotes);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          this.error.set(this.message(error));
          this.loading.set(false);
        },
      });
  }

  private headers() {
    return { Authorization: `Bearer ${this.auth.getAccessToken() ?? ''}` };
  }

  submit(kind: QuoteKind, rawAmount: string): void {
    if (!this.active() || this.saving()) return;
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      this.error.set('Ingresa un monto válido.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.http
      .post<Quote>(
        `${API_URL}/services/${this.serviceId()}/quotes/${kind}`,
        { amount },
        { headers: this.headers() },
      )
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.notice.set(
            kind === 'transport'
              ? 'Cotización de transporte enviada.'
              : 'Precio definitivo enviado.',
          );
          this.load();
        },
        error: (error: HttpErrorResponse) => {
          this.saving.set(false);
          this.error.set(this.message(error));
        },
      });
  }

  decide(quoteId: string, decision: 'accepted' | 'rejected'): void {
    if (!this.active() || this.saving()) return;
    if (
      decision === 'rejected' &&
      !window.confirm(
        'Rechazar el precio cancelará el servicio. ¿Quieres continuar?',
      )
    ) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.http
      .post(
        `${API_URL}/services/${this.serviceId()}/quotes/${quoteId}/decision`,
        { decision },
        { headers: this.headers() },
      )
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.notice.set(
            decision === 'accepted'
              ? 'Precio aceptado.'
              : 'Precio rechazado.',
          );
          this.quoteDecided.emit();
          this.load();
        },
        error: (error: HttpErrorResponse) => {
          this.saving.set(false);
          this.error.set(this.message(error));
        },
      });
  }

  private message(error: HttpErrorResponse): string {
    const m = error.error?.message;
    if (Array.isArray(m)) return m.join(' ');
    return typeof m === 'string' ? m : 'No se pudo completar la operación.';
  }

  label(type: Quote['quote_type']): string {
    return this.labels[type as QuoteKind] ?? type;
  }
}
