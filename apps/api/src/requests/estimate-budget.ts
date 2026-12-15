import { IsNumber, Max, Min } from 'class-validator';

export class EstimateBudgetDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  hourlyRate!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000)
  estimatedHours!: number;
}

export function estimateBudget({ hourlyRate, estimatedHours }: EstimateBudgetDto) {
  const hourlyRateInCents = Math.round(hourlyRate * 100);
  const hundredthsOfAnHour = Math.round(estimatedHours * 100);
  const totalInCents = Math.floor((hourlyRateInCents * hundredthsOfAnHour + 50) / 100);

  return { estimatedAmount: totalInCents / 100 };
}