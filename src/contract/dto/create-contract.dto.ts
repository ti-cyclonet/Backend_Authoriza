import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaymentPlanDto } from './payment-plan.dto';
import { ContractMode } from '../entities/contract.entity';
import { ContractStatus } from '../enums/contract-status.enum';
import { PaymentMode } from '../enums/payment-mode.enum';

export class CreateContractDto {
  @IsUUID()
  userId: string;

  @IsUUID()
  packageId: string;

  @IsNumber()
  value: number;

  @IsEnum(PaymentMode, {
    message:
      'mode must be one of the following values: MONTHLY, SEMIANNUAL, ANNUAL',
  })
  mode: PaymentMode;

  @IsOptional()
  @IsNumber()
  payday?: number;

  // null = sin plan: se factura por la modalidad (mes a mes)
  @IsOptional()
  @ValidateNested()
  @Type(() => PaymentPlanDto)
  paymentPlan?: PaymentPlanDto | null;

  @IsString()
  startDate: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  codePrefix?: string;

  @IsOptional()
  @IsString()
  businessSector?: string;

  /** Código del socio comercial que trajo al cliente. */
  @IsOptional()
  @IsString()
  partnerCode?: string;

  @IsOptional()
  @IsEnum(ContractStatus)
  status?: ContractStatus;
}
