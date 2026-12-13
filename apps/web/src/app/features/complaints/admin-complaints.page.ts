import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ComplaintsService, type Complaint, type ComplaintStatus } from './complaints.service';

interface ComplaintDraft {
  status: ComplaintStatus;
  resolution: string;
}

@Component({
  selector: 'app-admin-complaints-page',
  standalone: true,
  imports: [FormsModule, RouterLink, DatePipe],
  templateUrl: './admin-complaints.page.html',
  styleUrl: './admin-complaints.page.css',
})
export class AdminComplaintsPage implements OnInit {
  private readonly complaintsService = inject(ComplaintsService);

  readonly complaints = signal<Complaint[]>([]);
  readonly drafts = signal<Record<string, ComplaintDraft>>({});
  readonly loading = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly rowErrors = signal<Record<string, string>>({});
  readonly savingId = signal<string | null>(null);

  readonly statuses: { value: ComplaintStatus; label: string }[] = [
    { value: 'open', label: 'Abierto' },
    { value: 'in_review', label: 'En revisión' },
    { value: 'resolved', label: 'Resuelto' },
    { value: 'closed', label: 'Cerrado' },
  ];

  ngOnInit(): void {
    this.loadComplaints();
  }

  loadComplaints(): void {
    this.loading.set(true);
    this.errorMessage.set('');

    this.complaintsService.getAllComplaints().subscribe({
      next: (complaints) => {
        this.loading.set(false);
        this.complaints.set(complaints);
        this.drafts.set(Object.fromEntries(complaints.map((complaint) => [complaint.id, {
          status: complaint.status as ComplaintStatus,
          resolution: complaint.resolution ?? '',
        }])));
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.complaints.set([]);
        this.errorMessage.set(this.extractMessage(error));
      },
    });
  }

  draftFor(complaint: Complaint): ComplaintDraft {
    return this.drafts()[complaint.id] ?? {
      status: complaint.status as ComplaintStatus,
      resolution: complaint.resolution ?? '',
    };
  }

  updateDraft(complaint: Complaint, changes: Partial<ComplaintDraft>): void {
    this.drafts.update((drafts) => ({
      ...drafts,
      [complaint.id]: { ...this.draftFor(complaint), ...changes },
    }));
    this.rowErrors.update((errors) => ({ ...errors, [complaint.id]: '' }));
    this.successMessage.set('');
  }

  saveComplaint(complaint: Complaint): void {
    const draft = this.draftFor(complaint);
    if (this.savingId()) return;
    if ((draft.status === 'resolved' || draft.status === 'closed') && !draft.resolution.trim()) {
      this.rowErrors.update((errors) => ({
        ...errors,
        [complaint.id]: 'Escribe la resolución antes de cerrar el reclamo.',
      }));
      return;
    }

    this.savingId.set(complaint.id);
    this.rowErrors.update((errors) => ({ ...errors, [complaint.id]: '' }));
    this.successMessage.set('');
    this.complaintsService.updateComplaint(complaint.id, draft).subscribe({
      next: (updated) => {
        this.complaints.update((items) => items.map((item) => item.id === updated.id ? updated : item));
        this.drafts.update((drafts) => ({
          ...drafts,
          [updated.id]: { status: updated.status as ComplaintStatus, resolution: updated.resolution ?? '' },
        }));
        this.savingId.set(null);
        this.successMessage.set('Se guardó la atención del reclamo.');
      },
      error: (error: unknown) => {
        this.savingId.set(null);
        this.rowErrors.update((errors) => ({ ...errors, [complaint.id]: this.extractMessage(error) }));
      },
    });
  }

  private extractMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 403) {
        return 'No tienes permisos de administrador para ver todos los reclamos.';
      }

      if (error.status === 401) {
        return 'Tu sesión expiró o no es válida. Vuelve a iniciar sesión.';
      }

      if (error.status === 0) {
        return 'No se pudo conectar con la API. Verifica que el servidor esté disponible.';
      }

      const message: unknown = error.error?.message;
      if (Array.isArray(message)) {
        return message.join(' ');
      }

      if (typeof message === 'string' && message.trim()) {
        return message;
      }

      return 'No se pudieron cargar los reclamos.';
    }

    if (error instanceof Error && error.message) {
      return error.message;
    }

    return 'No se pudieron cargar los reclamos.';
  }
}
