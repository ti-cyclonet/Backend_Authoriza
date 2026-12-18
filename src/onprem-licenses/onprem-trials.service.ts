import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { OnpremLicense, normalizeInstallationCode, signLicense } from './license-format';
import { privateKeyFromEnv } from './onprem-licenses.service';
import { OnpremTrialLicense } from './onprem-trial-license.entity';
import { OnpremTrialInstallerDownload } from './onprem-trial-installer-download.entity';
import { OnpremInstallersService } from './onprem-installers.service';

export const TRIAL_DAYS = 30;

export interface IssueTrialDto {
  /** NIT o documento del cliente (con o sin dígito de verificación). */
  documentNumber: string;
  customerName: string;
  /** Código que muestra la instalación (instalar.sh, licencia.sh o /licencia). */
  installationCode: string;
  email?: string;
}

export interface TrialInstallerDto {
  documentNumber: string;
  customerName: string;
  email?: string;
  version?: string;
}

export interface TrialRequester {
  email?: string;
  userId?: string;
  ip?: string;
}

/** "900.123.456-7" → "900123456"; "CC 1.020.304" → "CC1020304". */
export function normalizeDocument(doc: string): string {
  let d = String(doc || '').toUpperCase().replace(/[.\s]/g, '');
  d = d.replace(/-[0-9K]$/, ''); // dígito de verificación del NIT
  return d.replace(/[^0-9A-Z]/g, '');
}

/** El código de instalación es base32 de Crockford: 16 caracteres sin I, L, O, U. */
export function validInstallationCode(code: string): string | null {
  const n = normalizeInstallationCode(code);
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(n) ? n : null;
}

const pretty = (n: string) => n.match(/.{4}/g)!.join('-');

function slug(text: string): string {
  return (text || 'cliente').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'cliente';
}

/**
 * Licencia de prueba de InOut en sitio para un cliente nuevo: 30 días, todas
 * las funciones (la licencia no define límites: lo no definido cuenta como
 * incluido y sin tope), sin sector (vale el que el cliente eligió al crear su
 * empresa) y amarrada al código de UNA instalación. Una sola por documento del
 * cliente y una sola por instalación.
 */
@Injectable()
export class OnpremTrialsService {
  private readonly logger = new Logger(OnpremTrialsService.name);

  constructor(
    @InjectRepository(OnpremTrialLicense) private readonly trials: Repository<OnpremTrialLicense>,
    private readonly installers?: OnpremInstallersService,
    @InjectRepository(OnpremTrialInstallerDownload) private readonly downloads?: Repository<OnpremTrialInstallerDownload>,
  ) {}

  list(limit = 50) {
    return this.trials.find({ order: { createdAt: 'DESC' }, take: Math.min(Math.max(limit, 1), 200) });
  }

  listInstallerDownloads(limit = 50) {
    return this.downloads!.find({ order: { createdAt: 'DESC' }, take: Math.min(Math.max(limit, 1), 200) });
  }

  /**
   * Enlace del instalador para un cliente que va a probar InOut en sitio y aún
   * no tiene contrato. Es el primer paso: con el paquete instala, obtiene el
   * código de su instalación y con ese código se emite la licencia de prueba.
   * El paquete solo no sirve sin licencia; aun así, se niega a quien ya usó su
   * prueba (ese cliente lo recibe desde su contrato) y queda registro.
   */
  async deliverInstaller(dto: TrialInstallerDto, who: TrialRequester = {}) {
    const documentNumber = normalizeDocument(dto?.documentNumber);
    const customerName = String(dto?.customerName || '').trim().slice(0, 200);
    const email = String(dto?.email || '').trim().slice(0, 255) || null;
    if (documentNumber.length < 5) throw new BadRequestException('Indica el NIT o documento del cliente.');
    if (!customerName) throw new BadRequestException('Indica el nombre o razón social del cliente.');

    const used = await this.trials.findOne({ where: [{ documentNumber }] });
    if (used) {
      throw new ConflictException(
        `El cliente con documento ${documentNumber} ya tuvo su licencia de prueba (emitida el ${new Date(used.createdAt).toISOString().slice(0, 10)}). ` +
          'Si ya contrató, entrégale el instalador desde su contrato.',
      );
    }

    const pkg = await this.installers!.pickPackage(dto?.version);
    const { fileName, url, signatureUrl, urlExpiresAt } = await this.installers!.links(pkg);
    await this.downloads!.insert({
      documentNumber,
      customerName,
      email,
      version: pkg.version,
      sha256: pkg.sha256,
      requestedBy: who.email || null,
      requestedByUserId: who.userId || null,
      ip: who.ip || null,
      urlExpiresAt,
    });
    this.logger.log(`Instalador ${pkg.version} (prueba) para ${customerName} (${documentNumber})${who.email ? ` por ${who.email}` : ''}`);

    return {
      version: pkg.version,
      fecha: pkg.fecha,
      notas: pkg.notas || '',
      sha256: pkg.sha256,
      bytes: pkg.bytes,
      fileName,
      url,
      signatureUrl,
      urlExpiresAt: urlExpiresAt.toISOString(),
    };
  }

  async issue(dto: IssueTrialDto, who: TrialRequester = {}) {
    const key = privateKeyFromEnv();
    if (!key) throw new ServiceUnavailableException('Falta ONPREM_LICENSE_PRIVATE_KEY en este servidor.');

    const documentNumber = normalizeDocument(dto?.documentNumber);
    const customerName = String(dto?.customerName || '').trim().slice(0, 200);
    const code = validInstallationCode(dto?.installationCode);
    const email = String(dto?.email || '').trim().slice(0, 255) || null;
    if (documentNumber.length < 5) throw new BadRequestException('Indica el NIT o documento del cliente.');
    if (!customerName) throw new BadRequestException('Indica el nombre o razón social del cliente.');
    if (!code) throw new BadRequestException('El código de instalación no es válido: son 16 caracteres, como 7K2M-QX9D-4HVA-R8TN.');

    const previous = await this.trials.findOne({ where: [{ documentNumber }, { installationCode: code }] });
    if (previous) throw new ConflictException(this.alreadyUsed(previous, documentNumber));

    const now = new Date();
    const todayCo = new Date(now.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
    const until = new Date(`${todayCo}T23:59:59-05:00`);
    until.setUTCDate(until.getUTCDate() + TRIAL_DAYS);

    const id = randomUUID();
    const license: OnpremLicense = {
      v: 1,
      licenseId: randomUUID(),
      issuedAt: now.toISOString(),
      validFrom: now.toISOString(),
      validUntil: until.toISOString(),
      contractId: id,
      contractCode: `PRUEBA-${code.slice(0, 8)}`,
      tenantId: '',
      customerName,
      packageName: `INOUT EN SITIO · PRUEBA ${TRIAL_DAYS} DÍAS`,
      businessSector: '',
      limits: [],
      installationCode: pretty(code),
      trial: true,
    };
    const content = signLicense(license, key);

    try {
      await this.trials.insert({
        id,
        documentNumber,
        installationCode: code,
        customerName,
        email,
        licenseId: license.licenseId,
        validFrom: now,
        validUntil: until,
        issuedBy: who.email || null,
        issuedByUserId: who.userId || null,
        ip: who.ip || null,
      });
    } catch (e: any) {
      // Dos solicitudes a la vez: el índice único deja pasar solo una
      if (e?.code === '23505') {
        const winner = await this.trials.findOne({ where: [{ documentNumber }, { installationCode: code }] });
        throw new ConflictException(winner ? this.alreadyUsed(winner, documentNumber) : 'Ya se emitió una prueba para este cliente o esta instalación.');
      }
      throw e;
    }

    this.logger.log(`Licencia de prueba ${license.licenseId} para ${customerName} (${documentNumber}) en ${pretty(code)}${who.email ? ` por ${who.email}` : ''}`);
    return {
      fileName: `inout-prueba-${slug(customerName)}-${license.validUntil.slice(0, 10)}.lic`,
      content,
      license,
    };
  }

  private alreadyUsed(t: OnpremTrialLicense, documentNumber: string): string {
    const when = new Date(t.createdAt).toISOString().slice(0, 10);
    return t.documentNumber === documentNumber
      ? `El cliente con documento ${documentNumber} ya tuvo su licencia de prueba (emitida el ${when} para la instalación ${pretty(t.installationCode)}). La prueba es una sola por cliente.`
      : `La instalación ${pretty(t.installationCode)} ya tuvo una licencia de prueba (emitida el ${when} para ${t.customerName}). La prueba es una sola por instalación.`;
  }
}
