import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { Contract } from '../contract/entities/contract.entity';
import { ContractStatus } from '../contract/enums/contract-status.enum';
import { OnpremLicense, signLicense } from './license-format';
import { INVALID_INSTALLATION_CODE, prettyInstallationCode, validInstallationCode } from './installation-code';

export interface IssueLicenseDto {
  contractId: string;
  /** Fin de la vigencia (YYYY-MM-DD, inclusive). */
  validUntil: string;
  /** Inicio (YYYY-MM-DD); por defecto hoy. */
  validFrom?: string;
  /** Código que muestra la instalación; por defecto, el que ya tiene el contrato. */
  installationCode?: string;
  /** Confirma que el cliente cambió de servidor (el código es distinto al del contrato). */
  changeInstallation?: boolean;
}

/** Clave privada Ed25519 en PEM; en .env puede venir en una sola línea con "\n". */
export function privateKeyFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.ONPREM_LICENSE_PRIVATE_KEY || '').trim();
  return raw ? raw.replace(/\\n/g, '\n') : null;
}

function slug(text: string): string {
  return (text || 'cliente').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'cliente';
}

/**
 * Licencias de InOut en sitio. La gestión comercial va en la nube (contrato
 * aquí, facturas en FactoNet); al entregar el instalable se emite un archivo
 * firmado con el plan del contrato (sector, funciones f*, cantidades n*), su
 * vigencia y el código del servidor autorizado: en otro equipo no sirve. El servidor del cliente solo lo verifica (clave pública). Cambiar
 * de plan o renovar = emitir otro archivo e instalarlo allá.
 */
@Injectable()
export class OnpremLicensesService {
  private readonly logger = new Logger(OnpremLicensesService.name);

  constructor(@InjectRepository(Contract) private readonly contracts: Repository<Contract>) {}

  async issue(dto: IssueLicenseDto, issuedBy?: string) {
    const key = privateKeyFromEnv();
    if (!key) throw new ServiceUnavailableException('Falta ONPREM_LICENSE_PRIVATE_KEY en este servidor.');

    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!dto?.contractId) throw new BadRequestException('contractId es obligatorio.');
    if (!day.test(dto.validUntil || '')) throw new BadRequestException('validUntil debe ser una fecha YYYY-MM-DD.');
    if (dto.validFrom && !day.test(dto.validFrom)) throw new BadRequestException('validFrom debe ser una fecha YYYY-MM-DD.');

    const contract = await this.contracts.findOne({
      where: { id: dto.contractId },
      relations: ['user', 'user.basicData', 'user.basicData.legalEntityData', 'user.basicData.naturalPersonData', 'package', 'package.usageLimitVariables'],
    });
    if (!contract) throw new NotFoundException('Contrato no encontrado.');
    if (String(contract.package?.targetApplication || '').toLowerCase() !== 'inout') {
      throw new BadRequestException('El contrato no es de InOut.');
    }
    if (contract.status !== ContractStatus.ACTIVE) {
      throw new BadRequestException(`El contrato está ${contract.status}: solo se emiten licencias de contratos activos.`);
    }

    const installationCode = this.installationFor(contract, dto);

    // Vigencia en hora de Colombia: desde el inicio del primer día hasta el final del último.
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
    const validFrom = new Date(`${dto.validFrom || today}T00:00:00-05:00`);
    const validUntil = new Date(`${dto.validUntil}T23:59:59-05:00`);
    if (!(validUntil > validFrom) || validUntil.getTime() < Date.now()) {
      throw new BadRequestException('La vigencia debe terminar después de hoy y después del inicio.');
    }

    const bd: any = contract.user?.basicData;
    const customerName =
      bd?.legalEntityData?.businessName ||
      [bd?.naturalPersonData?.firstName, bd?.naturalPersonData?.firstSurname].filter(Boolean).join(' ') ||
      contract.user?.strUserName || '';

    const license: OnpremLicense = {
      v: 1,
      licenseId: randomUUID(),
      issuedAt: new Date().toISOString(),
      validFrom: validFrom.toISOString(),
      validUntil: validUntil.toISOString(),
      contractId: contract.id,
      contractCode: contract.code,
      tenantId: contract.user?.id,
      customerName,
      packageName: contract.package.name,
      businessSector: contract.businessSector || 'general',
      // nDiasUso no aplica: la vigencia la da la licencia
      limits: (contract.package.usageLimitVariables || [])
        .filter((v) => v.variableName !== 'nDiasUso' && String(v.targetApplication || 'Inout').toLowerCase() === 'inout')
        .map((v) => ({ variableName: v.variableName, displayName: v.displayName, maxValue: Number(v.maxValue) || 0, limitType: v.limitType })),
      installationCode: prettyInstallationCode(installationCode),
    };

    const content = signLicense(license, key);
    if (contract.onpremInstallationCode !== installationCode) {
      await this.contracts.update(contract.id, { onpremInstallationCode: installationCode });
    }
    this.logger.log(`Licencia en sitio ${license.licenseId} emitida para el contrato ${contract.code} en ${license.installationCode} hasta ${dto.validUntil}${issuedBy ? ` por ${issuedBy}` : ''}`);
    return {
      fileName: `inout-${slug(customerName)}-${dto.validUntil}.lic`,
      content,
      license,
    };
  }

  /** Servidor al que se amarra la licencia; cambiarlo exige confirmación. */
  private installationFor(contract: Contract, dto: IssueLicenseDto): string {
    const saved = contract.onpremInstallationCode || null;
    const typed = String(dto.installationCode || '').trim();
    if (!typed) {
      if (saved) return saved;
      throw new BadRequestException(
        'Falta el código de la instalación. Lo muestran instalar.sh, sh scripts/licencia.sh y la pantalla Licencia de InOut.',
      );
    }
    const code = validInstallationCode(typed);
    if (!code) throw new BadRequestException(INVALID_INSTALLATION_CODE);
    if (saved && saved !== code && dto.changeInstallation !== true) {
      throw new ConflictException(
        `El contrato está autorizado para la instalación ${prettyInstallationCode(saved)}. Confirma el cambio de servidor para emitir la licencia en ${prettyInstallationCode(code)}.`,
      );
    }
    return code;
  }
}
