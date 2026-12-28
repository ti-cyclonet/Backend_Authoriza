import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Contract } from '../contract/entities/contract.entity';
import { ContractStatus } from '../contract/enums/contract-status.enum';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import { OnpremInstallerDownload } from './onprem-installer-download.entity';
import { OnpremLicensesService } from './onprem-licenses.service';
import { prettyInstallationCode, validInstallationCode } from './installation-code';

/** Una versión publicada por el workflow onprem-paquete.yml de Backend_Inout. */
export interface InstallerVersion {
  version: string;
  fecha: string;
  notas?: string;
  archivo: string; // key de S3 del .tar.gz
  firmaArchivo?: string;
  sha256: string;
  firma: string;
  bytes: number;
  commits?: Record<string, string>;
}

export interface InstallerCatalog {
  ultima: string | null;
  versiones: InstallerVersion[];
}

/** Dónde están los paquetes (S3 en producción; un doble en las pruebas). */
export interface InstallerStore {
  catalog(): Promise<InstallerCatalog>;
  signedUrl(key: string, seconds: number, downloadName: string): Promise<string>;
}

export const INSTALLER_STORE = Symbol('INSTALLER_STORE');

/** Facturas que significan que el contrato NO está al día. */
const ARREARS: InvoiceStatus[] = [
  InvoiceStatus.IN_ARREARS,
  InvoiceStatus.NOTIFICATION1,
  InvoiceStatus.NOTIFICATION2,
  InvoiceStatus.SUSPENDED,
];

export function installerUrlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const hours = Number(env.ONPREM_INSTALLERS_URL_HOURS || 24);
  return Math.round(Math.min(48, Math.max(24, Number.isFinite(hours) ? hours : 24)) * 3600);
}

/** S3 privado. Credenciales: las de ONPREM_INSTALLERS_AWS_* o, si no hay, las del servidor. */
export class S3InstallerStore implements InstallerStore {
  private readonly bucket = process.env.ONPREM_INSTALLERS_BUCKET || '';
  private readonly prefix = (process.env.ONPREM_INSTALLERS_PREFIX || 'inout').replace(/\/+$/, '');
  private client?: S3Client;

  private s3(): S3Client {
    if (!this.bucket) throw new ServiceUnavailableException('Falta ONPREM_INSTALLERS_BUCKET en este servidor.');
    if (!this.client) {
      const id = process.env.ONPREM_INSTALLERS_AWS_ACCESS_KEY_ID;
      const secret = process.env.ONPREM_INSTALLERS_AWS_SECRET_ACCESS_KEY;
      this.client = new S3Client({
        region: process.env.ONPREM_INSTALLERS_REGION || 'us-east-1',
        ...(id && secret ? { credentials: { accessKeyId: id, secretAccessKey: secret } } : {}),
      });
    }
    return this.client;
  }

  async catalog(): Promise<InstallerCatalog> {
    const res = await this.s3().send(new GetObjectCommand({ Bucket: this.bucket, Key: `${this.prefix}/versiones.json` }));
    const text = await res.Body!.transformToString('utf-8');
    const json = JSON.parse(text);
    return { ultima: json.ultima || null, versiones: Array.isArray(json.versiones) ? json.versiones : [] };
  }

  signedUrl(key: string, seconds: number, downloadName: string): Promise<string> {
    return getSignedUrl(
      this.s3(),
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${downloadName}"`,
      }),
      { expiresIn: seconds },
    );
  }
}

export interface DeliverInstallerDto {
  version?: string;
  /** Fin de la licencia. Sin esta fecha se entrega solo el instalador. */
  validUntil?: string;
  installationCode?: string;
  changeInstallation?: boolean;
}

export interface InstallerRequester {
  email?: string;
  userId?: string;
  ip?: string;
}

/**
 * Entrega del instalador de InOut en sitio. Solo para contratos de InOut
 * ACTIVOS y AL DÍA (sin facturas en mora ni vencidas): da un enlace firmado de
 * S3 que vence en 24–48 h y deja registro. La licencia (.lic) se emite cuando el
 * cliente ya instaló y tiene el código de su servidor, al que queda amarrada.
 */
@Injectable()
export class OnpremInstallersService {
  private readonly logger = new Logger(OnpremInstallersService.name);

  constructor(
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(Invoice) private readonly invoices: Repository<Invoice>,
    @InjectRepository(OnpremInstallerDownload) private readonly downloads: Repository<OnpremInstallerDownload>,
    private readonly licenses: OnpremLicensesService,
    @Inject(INSTALLER_STORE) private readonly store: InstallerStore,
  ) {}

  /** Por qué no se puede entregar (null = sí se puede). */
  async blockReason(contract: Contract): Promise<string | null> {
    if (String(contract.package?.targetApplication || '').toLowerCase() !== 'inout') return 'El contrato no es de InOut.';
    if (contract.status !== ContractStatus.ACTIVE) return `El contrato está ${contract.status}: solo se entrega a contratos activos.`;
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10); // Colombia
    const inArrears = await this.invoices.count({ where: { contractId: contract.id, status: In(ARREARS) } });
    const overdue = await this.invoices.count({
      where: { contractId: contract.id, status: InvoiceStatus.ISSUED, expirationDate: LessThan(today as any) },
    });
    if (inArrears + overdue > 0) {
      return `El contrato tiene ${inArrears + overdue} factura(s) en mora o vencida(s): no se entrega el instalador hasta que esté al día.`;
    }
    return null;
  }

  /** Fin sugerido de la licencia: el último periodo pagado del contrato (o su fecha de fin). */
  async suggestedValidUntil(contract: Contract): Promise<string | null> {
    const paid = await this.invoices.find({
      where: { contractId: contract.id, status: InvoiceStatus.PAID },
      order: { periodEnd: 'DESC' },
      take: 1,
    });
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
    const candidates = [paid[0]?.periodEnd, contract.endDate]
      .filter(Boolean)
      .map((d) => String(d instanceof Date ? d.toISOString() : d).slice(0, 10))
      .filter((d) => d >= today);
    return candidates[0] || null;
  }

  private async contractOrFail(contractId: string): Promise<Contract> {
    const contract = await this.contracts.findOne({ where: { id: contractId }, relations: ['package'] });
    if (!contract) throw new NotFoundException('Contrato no encontrado.');
    return contract;
  }

  private async catalogOrFail(): Promise<InstallerCatalog> {
    try {
      return await this.store.catalog();
    } catch (e: any) {
      if (e instanceof ServiceUnavailableException) throw e;
      this.logger.error(`No pude leer versiones.json de los instaladores: ${e?.name || ''} ${e?.message || e}`);
      throw new ServiceUnavailableException('No se pudo consultar la lista de instaladores publicados.');
    }
  }

  /** La versión pedida, o la última publicada. */
  async pickPackage(version?: string): Promise<InstallerVersion> {
    const catalog = await this.catalogOrFail();
    const wanted = version || catalog.ultima;
    const pkg = catalog.versiones.find((v) => v.version === wanted);
    if (!pkg) throw new BadRequestException(wanted ? `La versión ${wanted} no está publicada.` : 'Todavía no hay instaladores publicados.');
    return pkg;
  }

  /** Enlaces firmados de S3 del paquete y de su firma (vencen en 24–48 h). */
  async links(pkg: InstallerVersion) {
    const seconds = installerUrlSeconds();
    const fileName = `inout-onprem-${pkg.version}.tar.gz`;
    const url = await this.store.signedUrl(pkg.archivo, seconds, fileName);
    const signatureUrl = pkg.firmaArchivo
      ? await this.store.signedUrl(pkg.firmaArchivo, seconds, `${fileName}.firma`)
      : null;
    return { fileName, url, signatureUrl, urlExpiresAt: new Date(Date.now() + seconds * 1000) };
  }

  /** Lo que la pantalla del contrato necesita para mostrar la opción. */
  async status(contractId: string) {
    const contract = await this.contractOrFail(contractId);
    const reason = await this.blockReason(contract);
    const history = await this.downloads.find({ where: { contractId }, order: { createdAt: 'DESC' }, take: 20 });
    let catalog: InstallerCatalog | null = null;
    let catalogError: string | null = null;
    try {
      catalog = await this.catalogOrFail();
    } catch (e: any) {
      catalogError = e?.message || 'No disponible';
    }
    return {
      contractId,
      contractCode: contract.code,
      available: !reason && !!catalog?.versiones.length,
      reason: reason || catalogError || (catalog && !catalog.versiones.length ? 'Todavía no hay instaladores publicados.' : null),
      latest: catalog?.ultima || null,
      versions: (catalog?.versiones || []).map(({ version, fecha, notas, sha256, bytes }) => ({ version, fecha, notas, sha256, bytes })),
      suggestedValidUntil: reason ? null : await this.suggestedValidUntil(contract),
      installationCode: contract.onpremInstallationCode ? prettyInstallationCode(contract.onpremInstallationCode) : null,
      urlHours: installerUrlSeconds() / 3600,
      history,
    };
  }

  /** Enlace firmado (y la licencia, si se pide con su vigencia), con registro de quién lo pidió. */
  async deliver(contractId: string, dto: DeliverInstallerDto, who: InstallerRequester = {}) {
    const contract = await this.contractOrFail(contractId);
    if (!dto?.validUntil && dto?.installationCode) {
      throw new BadRequestException('Indica hasta cuándo vale la licencia.');
    }
    const reason = await this.blockReason(contract);
    if (reason) throw new ForbiddenException(reason);

    const pkg = await this.pickPackage(dto?.version);

    // Valida fechas y firma la licencia (falla antes de dar el enlace si algo no cuadra)
    const lic = dto?.validUntil
      ? await this.licenses.issue(
          {
            contractId,
            validUntil: dto.validUntil,
            installationCode: dto.installationCode,
            changeInstallation: dto.changeInstallation,
          },
          who.email,
        )
      : null;

    const { fileName, url, signatureUrl, urlExpiresAt } = await this.links(pkg);

    await this.downloads.save(
      this.downloads.create({
        contractId,
        contractCode: contract.code || null,
        version: pkg.version,
        sha256: pkg.sha256,
        licenseId: lic?.license.licenseId ?? null,
        licenseValidUntil: lic ? new Date(lic.license.validUntil) : null,
        installationCode: lic ? validInstallationCode(lic.license.installationCode!) : null,
        requestedBy: who.email || null,
        requestedByUserId: who.userId || null,
        ip: who.ip || null,
        urlExpiresAt,
      }),
    );
    this.logger.log(`Instalador ${pkg.version}${lic ? ' y licencia' : ''} entregado para el contrato ${contract.code}${who.email ? ` a ${who.email}` : ''}`);

    return {
      version: pkg.version,
      fecha: pkg.fecha,
      notas: pkg.notas || '',
      sha256: pkg.sha256,
      firma: pkg.firma,
      bytes: pkg.bytes,
      fileName,
      url,
      signatureUrl,
      urlExpiresAt: urlExpiresAt.toISOString(),
      license: lic
        ? {
            fileName: lic.fileName,
            content: lic.content,
            validUntil: lic.license.validUntil,
            installationCode: lic.license.installationCode,
          }
        : null,
    };
  }
}
