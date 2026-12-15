import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API_URL } from '../../../core/api-url';
import { AuthService } from '../../../core/auth.service';
import { WhatsappLink } from '../whatsapp-link/whatsapp-link';
import { ServicePriceChanges } from '../service-price-changes/service-price-changes';
import { ServiceQuotes } from '../service-quotes/service-quotes';

type ServiceStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

// El historial incluye estados y otros eventos (horario, cotizaciones).
interface StatusEvent {
  status: string;
  at: string;
}

const EVENT_LABELS: Record<string, string> = {
  scheduled: 'Servicio contratado',
  schedule_agreed: 'Horario acordado',
  schedule_updated: 'Horario actualizado',
  transport_quote_submitted: 'Costo de transporte informado',
  final_quote_submitted: 'Precio definitivo propuesto',
  final_quote_accepted: 'Precio definitivo aceptado',
  final_quote_rejected: 'Precio definitivo rechazado',
  payment_intent_created: 'Cobro preparado',
  simulated_payment_confirmed: 'Pago simulado confirmado',
  in_progress: 'Servicio iniciado',
  completed: 'Servicio finalizado',
  cancelled: 'Servicio cancelado',
};

interface ServiceItem {
  id: string;
  title: string;
  created_at: string;
  category: string;
  contact_phone: string | null;
  status: ServiceStatus;
  scheduled_start: string | null;
  scheduled_end: string | null;
  final_amount: number | string | null;
  history: StatusEvent[];
  offer: { requires_visit: boolean } | null;
}

// Respuesta de GET /services/:id/summary (resumen compartible).
interface ServiceSummaryResponse {
  text: string;
}

@Component({
  selector: 'app-service-status-list',
  standalone: true,
  imports: [RouterLink, WhatsappLink, ServicePriceChanges, ServiceQuotes],
  templateUrl: './service-status-list.html',
  styleUrl: './service-status-list.css',
})
export class ServiceStatusList implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly isWorker = this.auth.getUser()?.role === 'worker';
  readonly labels: Record<ServiceStatus, string> = {
    scheduled: 'Programado',
    in_progress: 'En curso',
    completed: 'Finalizado',
    cancelled: 'Cancelado',
  };

  eventLabel(type: string): string {
    return EVENT_LABELS[type] ?? type;
  }

  services = signal<ServiceItem[]>([]);
  openId = signal<string | null>(null);
  readonly actionError = signal('');
  readonly busy = signal(false);

  // Resumen compartible: se muestra solo en el servicio donde se pidió.
  readonly summaryFor = signal<string | null>(null);
  readonly summaryText = signal('');
  readonly summaryMessage = signal('');
  readonly summaryError = signal('');
  readonly copyingId = signal<string | null>(null);

  ngOnInit(): void {
    const token = this.auth.getAccessToken();
    if (!token) { this.loading.set(false); this.error.set('Inicia sesión para consultar tus servicios.'); return; }
    this.http.get<ServiceItem[]>(`${API_URL}/services/mine`, { headers: { Authorization: `Bearer ${token}` } }).subscribe({
      next: (services) => { this.services.set(services); this.loading.set(false); },
      error: (error: HttpErrorResponse) => { this.error.set(error.error?.message ?? 'No se pudo cargar el historial.'); this.loading.set(false); },
    });
  }

  refreshApprovedPrice(): void {
    this.ngOnInit();
  }

  toggle(id: string) {
    if (this.busy()) return;
    this.openId.update((current) => (current === id ? null : id));
    this.actionError.set('');
    this.clearSummary();
  }

  copySummary(id: string) {
    if (this.copyingId()) return;
    this.clearSummary();
    this.summaryFor.set(id);
    if (!this.auth.getAccessToken()) {
      this.summaryError.set('Inicia sesión para generar el resumen.');
      return;
    }
    this.copyingId.set(id);
    this.http.get<ServiceSummaryResponse>(`${API_URL}/services/${id}/summary`, { headers: this.headers() }).subscribe({
      next: ({ text }) => {
        if (!text?.trim()) {
          this.copyingId.set(null);
          this.summaryError.set('No hay información disponible para generar el resumen.');
          return;
        }
        this.summaryText.set(text);
        void this.copyToClipboard(text);
      },
      error: (error: HttpErrorResponse) => {
        this.copyingId.set(null);
        this.summaryError.set(error.error?.message ?? 'No se pudo generar el resumen.');
      },
    });
  }

  private async copyToClipboard(text: string) {
    try {
      if (!navigator.clipboard) throw new Error('Portapapeles no disponible');
      await navigator.clipboard.writeText(text);
      this.summaryMessage.set('Resumen copiado. Ya puedes pegarlo en WhatsApp, correo u otra aplicación.');
    } catch {
      // Si el navegador no permite copiar, el texto queda visible para copiarlo a mano.
      this.summaryMessage.set('No se pudo copiar automáticamente. Selecciona el texto de abajo y cópialo.');
    } finally {
      this.copyingId.set(null);
    }
  }

  private clearSummary() {
    this.summaryFor.set(null);
    this.summaryText.set('');
    this.summaryMessage.set('');
    this.summaryError.set('');
  }

  private headers() {
    return { Authorization: `Bearer ${this.auth.getAccessToken() ?? ''}` };
  }

  cancelService(id: string) {
    if (this.busy()) return;
    if (!window.confirm('¿Cancelar este servicio? La solicitud asociada también se cancelará.')) return;
    this.busy.set(true);
    this.actionError.set('');
    this.http.patch(`${API_URL}/services/${id}/cancel`, {}, { headers: this.headers() }).subscribe({
      next: () => { this.busy.set(false); this.ngOnInit(); },
      error: (error: HttpErrorResponse) => { this.busy.set(false); this.showActionError(error); },
    });
  }

  private showActionError(error: HttpErrorResponse) {
    this.actionError.set(error.error?.message ?? 'No se pudo completar la operación.');
    this.busy.set(false);
  }

  lastUpdate(service: ServiceItem): string {
    return service.history[service.history.length - 1]?.at ?? service.created_at ?? '';
  }

  formatDate(value: string) {
    return new Date(value).toLocaleString('es-BO', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
}
