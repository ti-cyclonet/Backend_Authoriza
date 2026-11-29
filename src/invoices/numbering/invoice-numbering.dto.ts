import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class CreateInvoiceNumberingDto {
  @IsIn(['INTERNA', 'DIAN'])
  kind: 'INTERNA' | 'DIAN';

  @IsOptional()
  @Matches(/^[A-Z0-9]{0,4}$/, { message: 'El prefijo admite hasta 4 letras mayúsculas o números.' })
  prefix?: string;

  @IsInt() @Min(1)
  rangeFrom: number;

  @IsInt() @Min(1)
  rangeTo: number;

  /** Si no se envía, arranca en rangeFrom. */
  @IsOptional() @IsInt() @Min(1)
  nextNumber?: number;

  @IsOptional() @IsInt() @Min(0) @Max(10)
  digitLength?: number;

  @IsOptional() @IsString() @MaxLength(40)
  resolutionNumber?: string;

  @IsOptional() @IsDateString()
  resolutionDate?: string;

  @IsOptional() @IsDateString()
  validFrom?: string;

  @IsOptional() @IsDateString()
  validTo?: string;

  @IsOptional() @IsString() @MaxLength(200)
  notes?: string;

  /** Activarla al crearla (desactiva la que estuviera activa). */
  @IsOptional() @IsBoolean()
  activate?: boolean;
}
