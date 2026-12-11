import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateComplaintDto {
  @IsUUID()
  serviceId!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(3000)
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  description!: string;
}

export const COMPLAINT_STATUSES = ['open', 'in_review', 'resolved', 'closed'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export class UpdateComplaintDto {
  @IsIn(COMPLAINT_STATUSES)
  status!: ComplaintStatus;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  resolution?: string;
}
