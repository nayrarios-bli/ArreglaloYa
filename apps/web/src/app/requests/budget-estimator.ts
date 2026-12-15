import { CurrencyPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { RequestsApiService } from './requests-api.service.js';

const decimal = /^[0-9]+(?:[.,][0-9]{1,2})?$/;
const toNumber = (value: string): number => Number(value.replace(',', '.'));

@Component({
  selector: 'app-budget-estimator',
  imports: [ReactiveFormsModule, CurrencyPipe],
  templateUrl: './budget-estimator.html',
  styleUrl: './budget-estimator.css',
})
export class BudgetEstimator {
  private readonly api = inject(RequestsApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder).nonNullable;

  readonly form = this.fb.group({
    hourlyRate: ['', [Validators.required, Validators.pattern(decimal)]],
    estimatedHours: ['', [Validators.required, Validators.pattern(decimal)]],
  });
  readonly amount = signal<number | null>(null);
  readonly error = signal('');
  readonly calculating = signal(false);

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.amount.set(null);
      this.error.set('');
    });
  }

  calculate(): void {
    if (this.calculating()) return;
    this.amount.set(null);
    this.error.set('');
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    const values = this.form.getRawValue();
    const hourlyRate = toNumber(values.hourlyRate);
    const estimatedHours = toNumber(values.estimatedHours);
    if (hourlyRate < 0.01 || hourlyRate > 100_000 ||
        estimatedHours < 0.01 || estimatedHours > 1_000) {
      this.error.set('Usa un precio entre Bs 0.01 y 100 000 y entre 0.01 y 1 000 horas.');
      return;
    }

    const token = this.auth.getAccessToken();
    if (!token) {
      this.error.set('Inicia sesión nuevamente para calcular.');
      return;
    }

    this.calculating.set(true);
    this.api.estimateBudget({ hourlyRate, estimatedHours }, token).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.calculating.set(false)),
    ).subscribe({
      next: (result) => this.amount.set(result.estimatedAmount),
      error: (error: unknown) => this.error.set(
        error instanceof HttpErrorResponse && error.status === 401
          ? 'Tu sesión expiró. Inicia sesión nuevamente.'
          : 'No pudimos calcular el presupuesto. Inténtalo de nuevo.',
      ),
    });
  }
}