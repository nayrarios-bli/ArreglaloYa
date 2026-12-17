import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, computed, signal } from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
} from '@angular/router';

import { AuthService } from '../../../../core/auth.service';
import {
  RequestsApiService,
  type ClientRequestSummary,
} from '../../../../requests/requests-api.service';
import {
  BudgetApiService,
  type MonthlyBudgetSummary,
} from '../../budget-api.service';

const MAX_BUDGET_AMOUNT = 9_999_999_999.99;

@Component({
  selector: 'app-client-dashboard',
  standalone: true,
  imports: [
    RouterLink,
    RouterLinkActive,
  ],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class ClientDashboard implements OnInit {
  readonly requests = signal<ClientRequestSummary[]>([]);
  readonly requestsLoading = signal(true);
  readonly requestsError = signal('');

  readonly budgetSummary = signal<MonthlyBudgetSummary | null>(null);
  readonly budgetLoading = signal(true);
  readonly budgetLoadError = signal('');
  readonly budgetSaveError = signal('');
  readonly budgetSaving = signal(false);
  readonly budgetAmount = signal('');

  readonly budgetMissing = computed(
    () => this.budgetSummary()?.budget === null,
  );

  readonly noMonthlyExpenses = computed(
    () => this.budgetSummary()?.expenses.paidPaymentCount === 0,
  );

  readonly withinBudget = computed(() => {
    const summary = this.budgetSummary();

    return Boolean(
      summary?.budget &&
      summary.expenses.paidPaymentCount > 0 &&
      !summary.exceeded &&
      summary.remaining !== null &&
      summary.remaining !== '0.00',
    );
  });

  readonly budgetLimitReached = computed(() => {
    const summary = this.budgetSummary();

    return Boolean(
      summary?.budget &&
      summary.remaining === '0.00' &&
      !summary.exceeded,
    );
  });

  readonly budgetExceeded = computed(
    () => this.budgetSummary()?.exceeded === true,
  );

  constructor(
    private readonly authService: AuthService,
    private readonly router: Router,
    private readonly requestsApi: RequestsApiService,
    private readonly budgetApi: BudgetApiService,
  ) {}

  ngOnInit(): void {
    const token = this.authService.getAccessToken();

    if (!token) {
      this.requestsError.set(
        'Inicia sesión para consultar tus solicitudes.',
      );
      this.requestsLoading.set(false);
      this.budgetLoadError.set(
        'Inicia sesión para consultar tu presupuesto mensual.',
      );
      this.budgetLoading.set(false);
      return;
    }

    this.requestsApi.getMyRequests(token).subscribe({
      next: (requests) => {
        this.requests.set(requests);
        this.requestsLoading.set(false);
      },
      error: () => {
        this.requestsError.set('No se pudieron cargar tus solicitudes.');
        this.requestsLoading.set(false);
      },
    });

    this.loadBudgetSummary();
  }

  retryBudgetSummary(): void {
    if (this.budgetLoading()) {
      return;
    }

    this.loadBudgetSummary();
  }

  onBudgetAmountInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.budgetAmount.set(input.value);
    this.budgetSaveError.set('');
  }

  saveBudget(event: Event): void {
    event.preventDefault();

    if (this.budgetSaving()) {
      return;
    }

    const amountText = this.budgetAmount().trim();

    if (!/^\d+(?:\.\d{1,2})?$/.test(amountText)) {
      this.budgetSaveError.set(
        'Ingresa un importe numérico con hasta dos decimales.',
      );
      return;
    }

    const amount = Number(amountText);

    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > MAX_BUDGET_AMOUNT
    ) {
      this.budgetSaveError.set(
        'El presupuesto debe ser mayor que cero y no superar Bs 9.999.999.999,99.',
      );
      return;
    }

    this.budgetSaving.set(true);
    this.budgetSaveError.set('');

    this.budgetApi.upsertMyBudget(amount).subscribe({
      next: (summary) => {
        this.budgetSummary.set(summary);
        this.budgetAmount.set(summary.budget?.amount ?? '');
        this.budgetSaving.set(false);
      },
      error: (error: unknown) => {
        this.budgetSaveError.set(
          this.getErrorMessage(
            error,
            'No se pudo guardar el presupuesto mensual.',
          ),
        );
        this.budgetSaving.set(false);
      },
    });
  }

  get firstName(): string {
    const fullName =
      this.authService.getUser()?.fullName ?? 'Cliente';

    return fullName.trim().split(/\s+/).slice(0, 2).join(' ') || 'Cliente';
  }

  logout(): void {
    this.authService.logout();
    this.router.navigate(['/login']);
  }

  private loadBudgetSummary(): void {
    this.budgetLoading.set(true);
    this.budgetLoadError.set('');

    this.budgetApi.getMyBudget().subscribe({
      next: (summary) => {
        this.budgetSummary.set(summary);
        this.budgetAmount.set(summary.budget?.amount ?? '');
        this.budgetLoading.set(false);
      },
      error: (error: unknown) => {
        this.budgetLoadError.set(
          this.getErrorMessage(
            error,
            'No se pudo cargar el resumen del presupuesto mensual.',
          ),
        );
        this.budgetLoading.set(false);
      },
    });
  }

  private getErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const message = error.error?.message;

      if (Array.isArray(message)) {
        return message.join(' ');
      }

      if (typeof message === 'string' && message.trim()) {
        return message;
      }
    }

    if (error instanceof Error && error.message) {
      return error.message;
    }

    return fallback;
  }
}
