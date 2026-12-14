import { DOCUMENT } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import QRCode from 'qrcode';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { API_URL } from '../../../core/api-url';
import { AuthService } from '../../../core/auth.service';
import {
  PaymentApiService,
  PaymentIntent,
  PaymentMethod,
  PaymentState,
  ServicePayment,
} from '../payment-api.service';

type Tone = 'neutral' | 'info' | 'success' | 'warning';

@Component({
  selector: 'app-payment-confirmation',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './payment-confirmation.html',
  styleUrl: './payment-confirmation.css',
})
export class PaymentConfirmation implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly api = inject(PaymentApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  readonly isWorker = this.auth.getUser()?.role === 'worker';
  readonly methods: { value: PaymentMethod; label: string }[] = [
    { value: 'qr', label: 'QR' },
    { value: 'cash', label: 'Efectivo' },
  ];
  readonly stateInfo: Record<PaymentState, { text: string; tone: Tone }> = {
    not_started: { text: 'Aún no hay declaraciones registradas.', tone: 'neutral' },
    waiting_for_other: {
      text: 'Tu declaración quedó guardada; falta la otra parte.',
      tone: 'info',
    },
    waiting_for_me: {
      text: 'La otra parte declaró el pago; falta tu confirmación.',
      tone: 'info',
    },
    matched: {
      text: 'Ambas declaraciones coinciden en monto y método.',
      tone: 'success',
    },
    mismatch: {
      text: 'Las declaraciones difieren; revisen el monto o método.',
      tone: 'warning',
    },
  };

  services = signal<ServicePayment[]>([]);
  loading = signal(true);
  loadError = signal<string | null>(null);
  selectedId = signal<string | null>(null);
  selected = computed(
    () => this.services().find((service) => service.id === this.selectedId()) ?? null,
  );

  amountText = signal('');
  method = signal<PaymentMethod>('qr');
  saving = signal(false);
  saveError = signal<string | null>(null);
  saveSuccess = signal<string | null>(null);
  qrDataUrl = signal<string | null>(null);
  paymentLink = signal<string | null>(null);
  qrError = signal<string | null>(null);
  completionCode = signal<{ serviceId: string; code: string; expiresAt: string } | null>(null);

  ngOnInit() {
    this.load();
  }

  async load() {
    const token = await this.auth.getAccessToken();
    if (!token) {
      this.loadError.set('Tu sesión expiró. Vuelve a iniciar sesión.');
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.loadError.set(null);
    this.api.listForUser(token).subscribe({
      next: (response) => {
        this.services.set(response.services);
        this.loading.set(false);
        const requestedServiceId = this.route.snapshot.queryParamMap.get('servicio');
        const requestedPaymentId = this.route.snapshot.queryParamMap.get('pago');
        const preselected = response.services.find(
          (service) => service.id === requestedServiceId ||
            service.paymentIntent?.id === requestedPaymentId,
        );
        const service = preselected ?? (response.services.length === 1 ? response.services[0] : null);
        if (service) this.select(service);
        if (requestedPaymentId && !preselected) {
          this.loadError.set('El QR no corresponde a un cobro disponible para tu cuenta.');
        }
      },
      error: () => {
        this.loadError.set('No se pudieron cargar tus servicios. Intenta de nuevo.');
        this.loading.set(false);
      },
    });
  }

  select(service: ServicePayment) {
    this.selectedId.set(service.id);
    this.saveError.set(null);
    this.saveSuccess.set(null);
    this.completionCode.set(null);
    this.amountText.set(String(Number(service.myConfirmation?.declared_amount ?? service.final_amount)));
    this.method.set(service.paymentIntent?.method ?? service.myConfirmation?.method ?? 'qr');
    this.qrDataUrl.set(null);
    this.paymentLink.set(null);
    this.qrError.set(null);
    if (service.paymentIntent?.status === 'pending' && service.paymentIntent.method === 'qr') {
      void this.createQr(service.paymentIntent);
    }
  }

  async preparePayment() {
    const service = this.selected();
    if (!service || !this.isWorker || this.saving() || service.hasPendingPriceChange) return;
    const token = await this.auth.getAccessToken();
    if (!token) {
      this.saveError.set('Tu sesión expiró. Vuelve a iniciar sesión.');
      return;
    }

    this.saving.set(true);
    this.saveError.set(null);
    this.saveSuccess.set(null);
    this.api.createIntent(service.id, this.method(), token).subscribe({
      next: async ({ paymentIntent, message }) => {
        this.updatePaymentIntent(service.id, paymentIntent);
        this.saveSuccess.set(message);
        this.saving.set(false);
        if (paymentIntent.status === 'pending' && paymentIntent.method === 'qr') {
          await this.createQr(paymentIntent);
        }
      },
      error: (error) => this.showError(error, 'No se pudo preparar el cobro.'),
    });
  }

  async confirmSimulatedPayment() {
    const intent = this.selected()?.paymentIntent;
    if (!intent || intent.status !== 'pending' || this.isWorker || this.saving()) return;
    const token = await this.auth.getAccessToken();
    if (!token) {
      this.saveError.set('Tu sesión expiró. Vuelve a iniciar sesión.');
      return;
    }

    this.saving.set(true);
    this.saveError.set(null);
    this.saveSuccess.set(null);
    this.api.confirmSimulatedPayment(intent.id, token).subscribe({
      next: ({ paymentIntent, message }) => {
        this.updatePaymentIntent(intent.service_id, paymentIntent);
        this.saveSuccess.set(message);
        this.saving.set(false);
        this.qrDataUrl.set(null);
      },
      error: (error) => this.showError(error, 'No se pudo confirmar el pago simulado.'),
    });
  }

  issueCompletionCode() {
    const service = this.selected();
    if (!service || this.isWorker || service.status !== 'in_progress' || this.saving()) return;
    const token = this.auth.getAccessToken();
    if (!token) {
      this.saveError.set('Tu sesión expiró. Vuelve a iniciar sesión.');
      return;
    }

    this.saving.set(true);
    this.saveError.set(null);
    this.http.post<{ code: string; expiresAt: string }>(
      `${API_URL}/services/${service.id}/completion-code`,
      {},
      { headers: { Authorization: `Bearer ${token}` } },
    ).subscribe({
      next: (result) => {
        this.completionCode.set({ serviceId: service.id, ...result });
        this.saving.set(false);
      },
      error: (error: HttpErrorResponse) => this.showError(error, 'No se pudo generar el código de cierre.'),
    });
  }

  async onSubmit(event: Event) {
    event.preventDefault();
    const service = this.selected();
    if (!service || service.status !== 'completed' || service.paymentIntent?.status === 'paid') return;

    this.saveError.set(null);
    this.saveSuccess.set(null);
    const value = Number(this.amountText());
    const validAmount = this.amountText().trim() !== '' && Number.isFinite(value) && value >= 0 &&
      Math.abs(value * 100 - Math.round(value * 100)) < 1e-9;
    if (!validAmount) {
      this.saveError.set('Ingresa un monto válido (0 o más, con hasta dos decimales).');
      return;
    }

    const token = await this.auth.getAccessToken();
    if (!token) {
      this.saveError.set('Tu sesión expiró. Vuelve a iniciar sesión.');
      return;
    }

    this.saving.set(true);
    this.api.confirm(service.id, value, this.method(), token).subscribe({
      next: (response) => {
        this.services.update((list) => list.map((item) => item.id === response.serviceId
          ? {
              ...item,
              myConfirmation: response.myConfirmation,
              otherConfirmation: response.otherConfirmation,
              paymentState: response.paymentState,
            }
          : item));
        this.saveSuccess.set('Tu declaración quedó guardada.');
        this.saving.set(false);
      },
      error: (error) => this.showError(error, 'No se pudo guardar la declaración.'),
    });
  }

  methodLabel(method: PaymentMethod) {
    return this.methods.find((item) => item.value === method)?.label ?? method;
  }

  formatAmount(value: number | string) {
    return `Bs ${Number(value).toFixed(2)}`;
  }

  isFree(value: number | string) {
    return Number(value) === 0;
  }

  formatDate(value: string) {
    return new Date(value).toLocaleString('es-BO', { dateStyle: 'medium', timeStyle: 'short' });
  }

  private updatePaymentIntent(serviceId: string, paymentIntent: PaymentIntent) {
    this.services.update((list) => list.map((service) => service.id === serviceId
      ? { ...service, paymentIntent }
      : service));
  }

  private async createQr(paymentIntent: PaymentIntent) {
    try {
      const origin = this.document.location?.origin;
      if (!origin) throw new Error('No se pudo determinar la dirección de la aplicación.');
      const baseHref = this.document.querySelector('base')?.href ?? `${origin}/`;
      const url = new URL('servicios/pagos', baseHref);
      url.searchParams.set('servicio', paymentIntent.service_id);
      url.searchParams.set('pago', paymentIntent.id);
      url.searchParams.set('importe', Number(paymentIntent.amount).toFixed(2));
      this.paymentLink.set(url.toString());
      this.qrDataUrl.set(await QRCode.toDataURL(url.toString(), {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 260,
        color: { dark: '#19372e', light: '#ffffff' },
      }));
    } catch {
      this.qrError.set('No se pudo generar el QR. Actualiza la página e inténtalo de nuevo.');
    }
  }

  private showError(error: HttpErrorResponse, fallback: string) {
    const message = error.error?.message;
    this.saveError.set(Array.isArray(message) ? message.join(' ') : message ?? fallback);
    this.saving.set(false);
  }
}
