import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { MailAttachment, MailService } from '../mail/mail.service';
import { OnpremRequestStatus, OnpremTrialRequest } from './onprem-trial-request.entity';
import { OnpremTrialLicense } from './onprem-trial-license.entity';
import { OnpremTrialsService, TrialRequester, normalizeDocument } from './onprem-trials.service';
import { installerEmailHtml, installerEmailSubject } from './onprem-installer-email';

/** Lo que llega del formulario de contacto de la landing de InOut. */
export interface LandingContact {
  name?: string;
  email?: string;
  phone?: string;
  subject?: string;
  message?: string;
  nit?: string;
  company?: string;
}

export interface ManualRequestDto {
  documentNumber: string;
  customerName: string;
  email: string;
  contactName?: string;
  phone?: string;
  notes?: string;
}

export interface SendInstallerDto {
  /** Nota personal al inicio del correo. */
  note?: string;
  /** Si el administrador corrige el correo del cliente. */
  email?: string;
}

/** Solicitudes abiertas: esperan el instalador o la licencia. */
const OPEN: OnpremRequestStatus[] = ['PENDING', 'INSTALLER_SENT'];
const STATUSES: OnpremRequestStatus[] = ['PENDING', 'INSTALLER_SENT', 'LICENSED', 'DISCARDED'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const INSTRUCTIVO_FILE = 'Instructivo-InOut-en-sitio.pdf';

/** Asunto del formulario que pide la prueba en el servidor del cliente. */
export function isOnpremSubject(subject: unknown): boolean {
  return /en mi servidor/i.test(String(subject || ''));
}

/**
 * NIT y empresa de un mensaje de contacto: primero los campos propios del
 * formulario; si no vienen (versión vieja de la landing), las líneas
 * «NIT: …» y «Empresa: …» que ese formulario antepone al mensaje.
 */
export function parseOnpremContact(c: LandingContact): { documentNumber: string; customerName: string } | null {
  const msg = String(c.message || '');
  const nit = c.nit || msg.match(/NIT[^:\n]*:\s*([0-9.\-\s]{5,20})/i)?.[1] || '';
  const company = c.company || msg.match(/^\s*Empresa\s*:\s*(.+)$/im)?.[1] || '';
  const documentNumber = normalizeDocument(nit);
  const customerName = String(company).trim().slice(0, 200);
  if (documentNumber.length < 5 || !customerName) return null;
  return { documentNumber, customerName };
}

/** Quita las líneas de NIT y empresa del mensaje (ya van en sus columnas). */
function cleanMessage(message: unknown): string | null {
  const m = String(message || '')
    .replace(/^\s*NIT[^:\n]*:.*$/gim, '')
    .replace(/^\s*Empresa\s*:.*$/gim, '')
    .trim();
  return m ? m.slice(0, 5000) : null;
}

@Injectable()
export class OnpremRequestsService {
  private readonly logger = new Logger(OnpremRequestsService.name);
  private instructivo: Buffer | null | undefined;

  constructor(
    @InjectRepository(OnpremTrialRequest) private readonly requests: Repository<OnpremTrialRequest>,
    @InjectRepository(OnpremTrialLicense) private readonly licenses: Repository<OnpremTrialLicense>,
    private readonly trials: OnpremTrialsService,
    @Optional() private readonly mail?: MailService,
  ) {}

  /**
   * Formulario de la landing: si es una solicitud de InOut en sitio con NIT y
   * empresa, la registra (o actualiza la abierta del mismo NIT). Nunca lanza:
   * el correo de contacto sale aunque esto falle.
   */
  async registerFromLanding(c: LandingContact): Promise<OnpremTrialRequest | null> {
    try {
      if (!isOnpremSubject(c.subject) && !c.nit) return null;
      const parsed = parseOnpremContact(c);
      const email = String(c.email || '').trim().toLowerCase().slice(0, 255);
      if (!parsed || !EMAIL_RE.test(email)) return null;

      const fields = {
        ...parsed,
        email,
        contactName: String(c.name || '').trim().slice(0, 120) || null,
        phone: String(c.phone || '').trim().slice(0, 40) || null,
        message: cleanMessage(c.message),
      };
      const open = await this.requests.findOne({ where: { documentNumber: parsed.documentNumber, status: In(OPEN) }, order: { createdAt: 'DESC' } });
      if (open) {
        Object.assign(open, fields);
        return await this.requests.save(open);
      }
      const saved = await this.requests.save(this.requests.create({ ...fields, source: 'landing', status: 'PENDING' }));
      this.logger.log(`Solicitud de InOut en sitio: ${saved.customerName} (${saved.documentNumber})`);
      return saved;
    } catch (e) {
      this.logger.error(`No se pudo registrar la solicitud en sitio: ${(e as Error).message}`);
      return null;
    }
  }

  /** open: pendientes y con instalador enviado (las que esperan algo); all: también licenciadas y descartadas. */
  async list(scope: 'open' | 'all' = 'open', limit = 100) {
    const rows = await this.requests.find({
      where: scope === 'all' ? {} : { status: In(OPEN) },
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 300),
    });
    const docs = [...new Set(rows.map((r) => r.documentNumber))];
    const used = docs.length ? await this.licenses.find({ where: { documentNumber: In(docs) } }) : [];
    const byDoc = new Map(used.map((l) => [l.documentNumber, l]));
    return rows.map((r) => {
      const lic = byDoc.get(r.documentNumber);
      return { ...r, trialUsed: !!lic, trialValidUntil: lic?.validUntil ?? null };
    });
  }

  async counts() {
    const [pending, installerSent] = await Promise.all([
      this.requests.count({ where: { status: 'PENDING' } }),
      this.requests.count({ where: { status: 'INSTALLER_SENT' } }),
    ]);
    return { pending, installerSent };
  }

  /** Solicitud que llegó por otro canal (WhatsApp, llamada, correo directo). */
  async createManual(dto: ManualRequestDto, who: TrialRequester = {}) {
    const documentNumber = normalizeDocument(dto?.documentNumber);
    const customerName = String(dto?.customerName || '').trim().slice(0, 200);
    const email = String(dto?.email || '').trim().toLowerCase().slice(0, 255);
    if (documentNumber.length < 5) throw new BadRequestException('Indica el NIT o documento del cliente.');
    if (!customerName) throw new BadRequestException('Indica el nombre o razón social del cliente.');
    if (!EMAIL_RE.test(email)) throw new BadRequestException('Indica un correo válido: ahí le llega el instalador.');
    const open = await this.requests.findOne({ where: { documentNumber, status: In(OPEN) } });
    if (open) throw new BadRequestException(`Ya hay una solicitud abierta para el documento ${documentNumber}.`);
    return this.requests.save(this.requests.create({
      documentNumber,
      customerName,
      email,
      contactName: String(dto.contactName || '').trim().slice(0, 120) || null,
      phone: String(dto.phone || '').trim().slice(0, 40) || null,
      notes: [String(dto.notes || '').trim(), who.email ? `Registrada por ${who.email}` : ''].filter(Boolean).join(' · ').slice(0, 500) || null,
      source: 'manual',
      status: 'PENDING',
    }));
  }

  async update(id: string, dto: { status?: OnpremRequestStatus; notes?: string }) {
    const r = await this.get(id);
    if (dto.status !== undefined) {
      if (!STATUSES.includes(dto.status)) throw new BadRequestException('Estado no válido.');
      r.status = dto.status;
    }
    if (dto.notes !== undefined) r.notes = String(dto.notes || '').trim().slice(0, 500) || null;
    return this.requests.save(r);
  }

  /** Vista previa del correo (con un enlace de ejemplo): el enlace real se genera al enviar. */
  async emailPreview(id: string, dto: SendInstallerDto = {}) {
    const r = await this.get(id);
    const to = this.recipient(r, dto.email);
    const html = installerEmailHtml({
      customerName: r.customerName,
      contactName: r.contactName,
      url: 'https://enlace-de-descarga.cyclonet.com.co/se-genera-al-enviar',
      signatureUrl: 'https://enlace-de-descarga.cyclonet.com.co/firma',
      urlExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      version: 'última publicada',
      note: dto.note,
      instructivo: this.instructivoPdf() ? INSTRUCTIVO_FILE : null,
    });
    return { to, subject: installerEmailSubject(r.customerName), html, attachments: this.instructivoPdf() ? [INSTRUCTIVO_FILE] : [] };
  }

  /**
   * Genera el enlace del instalador (mismo control que el botón manual: no a
   * quien ya usó su prueba) y se lo envía al cliente con el instructivo
   * adjunto. Si el correo no sale, devuelve el enlace para enviarlo a mano y
   * la solicitud sigue pendiente.
   */
  async sendInstaller(id: string, dto: SendInstallerDto = {}, who: TrialRequester = {}) {
    const r = await this.get(id);
    if (r.status === 'DISCARDED') throw new BadRequestException('La solicitud está descartada. Reábrela para enviarle el instalador.');
    const to = this.recipient(r, dto.email);

    const d = await this.trials.deliverInstaller({ documentNumber: r.documentNumber, customerName: r.customerName, email: to }, who);
    const pdf = this.instructivoPdf();
    const attachments: MailAttachment[] = pdf ? [{ filename: INSTRUCTIVO_FILE, content: pdf, contentType: 'application/pdf' }] : [];
    const html = installerEmailHtml({
      customerName: r.customerName,
      contactName: r.contactName,
      url: d.url,
      signatureUrl: d.signatureUrl,
      urlExpiresAt: d.urlExpiresAt,
      version: d.version,
      bytes: d.bytes,
      sha256: d.sha256,
      note: dto.note,
      instructivo: pdf ? INSTRUCTIVO_FILE : null,
    });
    const emailSent = this.mail
      ? await this.mail.send(to, installerEmailSubject(r.customerName), html, { application: 'Inout' }, attachments, who.email || undefined)
      : false;

    if (emailSent) {
      r.status = 'INSTALLER_SENT';
      r.installerSentAt = new Date();
      r.installerSentBy = who.email || null;
      r.installerVersion = d.version;
      r.installerUrlExpiresAt = new Date(d.urlExpiresAt);
      if (to !== r.email) r.email = to;
      await this.requests.save(r);
    }
    return { emailSent, to, attachments: attachments.map((a) => a.filename), delivery: d, request: r };
  }

  /** Al emitir la licencia de prueba de un documento, su solicitud abierta queda licenciada. */
  async markLicensed(documentNumber: string): Promise<void> {
    try {
      const doc = normalizeDocument(documentNumber);
      await this.requests.update({ documentNumber: doc, status: In(OPEN) }, { status: 'LICENSED', licensedAt: new Date() });
    } catch (e) {
      this.logger.warn(`No se pudo marcar la solicitud de ${documentNumber}: ${(e as Error).message}`);
    }
  }

  private async get(id: string) {
    const r = await this.requests.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Solicitud no encontrada.');
    return r;
  }

  private recipient(r: OnpremTrialRequest, override?: string) {
    const to = String(override || r.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(to)) throw new BadRequestException('El correo del cliente no es válido.');
    return to;
  }

  /** El instructivo viaja con el build (assets del módulo); si falta, el correo sale sin adjunto. */
  private instructivoPdf(): Buffer | null {
    if (this.instructivo !== undefined) return this.instructivo;
    const file = join(__dirname, 'assets', INSTRUCTIVO_FILE);
    this.instructivo = existsSync(file) ? readFileSync(file) : null;
    if (!this.instructivo) this.logger.warn(`No está ${file}: el correo del instalador saldrá sin el instructivo.`);
    return this.instructivo;
  }
}
