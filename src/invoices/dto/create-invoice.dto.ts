import { IsNotEmpty, IsNumber, IsDateString, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { InvoiceStatus } from '../entities/invoice.entity';

export class CreateInvoiceDto {
  @IsNotEmpty()
  @IsNumber()
  value: number;

  @IsNotEmpty()
  @IsDateString()
  issueDate: string;

  @IsNotEmpty()
  @IsDateString()
  expirationDate: string;

  @IsOptional()
  @IsDateString()
  paymentDate?: string;

  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @IsNotEmpty()
  userId: string;

  /**
   * Contrato al que se liga la factura (p. ej. el contrato de uso de Shotra o
   * Magenta para sus comisiones): con él aplica el ciclo de impago. Debe ser
   * del mismo usuario.
   */
  @IsOptional()
  @IsUUID()
  contractId?: string;

  /** Cargos que no son el plan (adicionales de otras apps): qué se cobra. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  concept?: string;

  /** Periodo del servicio que se cobra (FactoNet lo muestra en la factura). */
  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @IsOptional()
  @IsDateString()
  periodEnd?: string;
}