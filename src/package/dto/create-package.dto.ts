import {
  IsString,
  IsNotEmpty,
  IsOptional,
  ValidateNested,
  IsArray,
  IsInt,
  IsUUID,
  IsNumber,
  IsIn,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateUsageLimitVariableDto } from '../../usage-limit-variables/dto/create-usage-limit-variable.dto';

export class RoleConfigDto {
  @IsUUID()
  rolId: string;

  @IsNumber()
  totalAccount: number;

  @IsNumber()
  price: number;

  @IsString()
  @IsOptional()
  roleName?: string;
}

class CreateConfigurationDto {
  @IsUUID()
  rolId: string;

  @IsInt()
  totalAccount: number;

  @IsInt()
  price: number;
}

export class CreatePackageDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  description: string;

  @IsNumber()
  @IsOptional()
  price?: number = 0;

  @IsOptional()
  isBillable?: boolean = true;

  /** IVA del plan: GRAVADO, EXCLUIDO o null/'' (sin definir). */
  @IsOptional()
  @ValidateIf((o) => o.taxTreatment !== null && o.taxTreatment !== '')
  @IsIn(['GRAVADO', 'EXCLUIDO'], { message: 'El IVA del plan debe ser GRAVADO o EXCLUIDO.' })
  taxTreatment?: 'GRAVADO' | 'EXCLUIDO' | '' | null;

  /** Fundamento que sale en la factura si es EXCLUIDO. */
  @IsOptional()
  @ValidateIf((o) => o.taxNote !== null)
  @IsString()
  @MaxLength(200)
  taxNote?: string | null;

  // Landing page fields
  @IsOptional()
  showInLanding?: boolean = false;

  @IsString()
  @IsOptional()
  displayName?: string;

  @IsInt()
  @IsOptional()
  displayOrder?: number = 0;

  @IsOptional()
  isHighlighted?: boolean = false;

  @IsString()
  @IsOptional()
  ctaLabel?: string = 'Elegir Plan';

  @IsString()
  @IsOptional()
  ctaType?: string = 'register';

  @IsString()
  @IsOptional()
  badge?: string;

  @IsString()
  @IsOptional()
  targetApplication?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RoleConfigDto)
  configurations?: RoleConfigDto[];

  @IsOptional()
  @IsArray()
  images?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateUsageLimitVariableDto)
  usageLimitVariables?: CreateUsageLimitVariableDto[];
}
