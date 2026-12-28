import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';
import { MAX_INSTALLMENTS, PAYMENT_PLAN_TYPES, PaymentPlanType } from '../payment-plan';

export class PaymentInstallmentDto {
  // Lo asigna el servidor según el orden; se acepta para poder reenviar el plan guardado
  @IsOptional()
  @IsNumber()
  number?: number;

  @IsString()
  dueDate: string;

  @IsNumber()
  amount: number;
}

export class PaymentPlanDto {
  @IsIn(PAYMENT_PLAN_TYPES as unknown as string[])
  type: PaymentPlanType;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_INSTALLMENTS)
  @ValidateNested({ each: true })
  @Type(() => PaymentInstallmentDto)
  installments: PaymentInstallmentDto[];
}
