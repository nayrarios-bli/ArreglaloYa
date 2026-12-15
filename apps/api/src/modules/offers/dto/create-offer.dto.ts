import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsObject,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class HourlyEstimateDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  hourlyRate!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000)
  estimatedHours!: number;

  @ValidateIf((_estimate, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000)
  materialCost?: number;
}

export class CreateOfferDto {
  @ValidateIf((offer: CreateOfferDto) =>
    offer.hourlyEstimate === undefined || offer.estimatedAmount !== undefined,
  )
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(9_999_999_999.99)
  estimatedAmount?: number;

  @ValidateIf((_offer, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => HourlyEstimateDto)
  hourlyEstimate?: HourlyEstimateDto;

  @IsBoolean()
  requiresVisit!: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(1000)
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  message?: string;
}
