import {
  Component,
  DestroyRef,
  EventEmitter,
  Input,
  Output,
  inject,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {
  type CreatedOffer,
  type OfferPricing,
  OffersApiService,
} from './offers-api.service';

const decimalAmount = Validators.pattern(/^\d+(?:\.\d{1,2})?$/);

function amountControl(minimum: number, maximum: number, disabled = false) {
  return new FormControl<number | null>({ value: null, disabled }, [
    Validators.required,
    Validators.min(minimum),
    Validators.max(maximum),
    decimalAmount,
  ]);
}

@Component({
  selector: 'app-offer-form',
  standalone: true,
  imports: [ReactiveFormsModule, DecimalPipe],
  templateUrl: './offer-form.component.html',
  styleUrl: './offer-form.component.css',
})
export class OfferFormComponent {
  @Input({ required: true }) requestId!: string;
  @Input({ required: true }) accessToken!: string;
  @Output() offerReady = new EventEmitter<CreatedOffer>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly offersApi = inject(OffersApiService);

  isSubmitting = false;
  submitError = '';
  submitSuccess = '';

  readonly offerForm = new FormGroup({
    pricingMode: new FormControl<'hourly' | 'direct'>('hourly', { nonNullable: true }),
    hourlyRate: amountControl(0.01, 100_000),
    estimatedHours: amountControl(0.01, 1_000),
    materialCost: new FormControl<number | null>(null, [
      Validators.min(0),
      Validators.max(100_000),
      decimalAmount,
    ]),
    estimatedAmount: amountControl(0, 9_999_999_999.99, true),
    requiresVisit: new FormControl<boolean | null>(null, [
      Validators.required,
    ]),
    message: new FormControl('', { nonNullable: true }),
  });

  constructor() {
    const { pricingMode, hourlyRate, estimatedHours, materialCost, estimatedAmount } = this.offerForm.controls;
    pricingMode.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((mode) => {
      for (const control of [hourlyRate, estimatedHours, materialCost]) {
        if (mode === 'hourly') control.enable();
        else control.disable();
      }
      if (mode === 'direct') estimatedAmount.enable();
      else estimatedAmount.disable();
    });
  }

  get hourlyBreakdown() {
    const { hourlyRate, estimatedHours, materialCost } = this.offerForm.controls;
    if (!hourlyRate.valid || !estimatedHours.valid || !materialCost.valid ||
        hourlyRate.value === null || estimatedHours.value === null) return null;

    const rateInCents = Math.round(hourlyRate.value * 100);
    const hundredthsOfAnHour = Math.round(estimatedHours.value * 100);
    const laborInCents = Math.floor((rateInCents * hundredthsOfAnHour + 50) / 100);
    const materialsInCents = Math.round((materialCost.value ?? 0) * 100);
    return {
      labor: laborInCents / 100,
      materials: materialsInCents / 100,
      total: (laborInCents + materialsInCents) / 100,
    };
  }

  private getPricing(): OfferPricing | null {
    const { pricingMode, estimatedAmount, hourlyRate, estimatedHours, materialCost } = this.offerForm.getRawValue();
    if (pricingMode === 'direct') {
      return estimatedAmount === null ? null : { estimatedAmount };
    }
    if (hourlyRate === null || estimatedHours === null) return null;
    return { hourlyEstimate: { hourlyRate, estimatedHours, materialCost: materialCost ?? 0 } };
  }

  submit(): void {
    if (this.isSubmitting) return;
    this.submitError = '';
    this.submitSuccess = '';

    if (this.offerForm.invalid) {
      this.offerForm.markAllAsTouched();
      return;
    }

    if (!this.requestId || !this.accessToken) {
      this.submitError =
        'Falta la solicitud o la sesión del trabajador.';
      return;
    }

    const { requiresVisit, message } = this.offerForm.getRawValue();
    const pricing = this.getPricing();
    if (!pricing || requiresVisit === null) return;

    this.isSubmitting = true;

    this.offersApi
      .createOffer(this.requestId, this.accessToken, {
        ...pricing,
        requiresVisit,
        message,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (createdOffer) => {
          this.isSubmitting = false;
          this.submitSuccess = 'La oferta se presentó correctamente.';
          this.offerReady.emit(createdOffer);
          this.offerForm.reset();
        },
        error: (error: HttpErrorResponse) => {
          this.isSubmitting = false;
          this.submitError =
            typeof error.error?.message === 'string'
              ? error.error.message
              : Array.isArray(error.error?.message)
                ? error.error.message.join(' ')
                : 'No se pudo enviar la oferta. Inténtalo de nuevo.';
        },
      });
  }
}
