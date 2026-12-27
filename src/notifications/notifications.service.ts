import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmailTemplate } from './entities/email-template.entity';
import { MailAttachment, MailService } from '../mail/mail.service';
import {
  CreateEmailTemplateDto,
  UpdateEmailTemplateDto,
  SendEmailDto,
} from './dto/notification.dto';
import { PLANTILLAS_FACTURACION } from './plantillas-facturacion';
import { PLANTILLA_TIQUETE_VENTA } from './plantilla-tiquete';
import { PLANTILLA_PAGOS_EN_LINEA } from './plantilla-pagos-en-linea';
import { PLANTILLAS_FACTURACION_ELECTRONICA } from './plantillas-facturacion-electronica';
import { PLANTILLA_CITA_KOTIZA } from './plantilla-cita-kotiza';
import { JobApplicationDto, QuoteRequestDto } from './dto/notification.dto';

/** Buzón comercial que recibe las solicitudes del cotizador (el de contacto general es otro). */
/**
 * Encabezado del recordatorio de cartera de InOut: logo y nombre de la tienda,
 * para que el cliente reconozca quién le cobra. InOut envía {{logoBlock}} (la
 * etiqueta <img>, o vacío si la tienda no tiene logo) y {{businessName}}.
 */
const CREDIT_REMINDER_HEADER = `      <td style="background:#ffffff;padding:26px 32px 20px;text-align:center;border-bottom:4px solid #1f2a44;">
        {{logoBlock}}
        <h1 style="color:#1f2a44;margin:0;font-size:21px;font-weight:800;">{{businessName}}</h1>
        <p style="color:#6b7280;margin:6px 0 0;font-size:13px;">Recordatorio de pago</p>
      </td>`;
/** Párrafo final del recordatorio: el botón de pago se inserta antes. */
const CREDIT_REMINDER_PAY_ANCHOR = '<p style="color:#777;font-size:13px;line-height:1.6;margin:20px 0 0;">Si ya realizaste el pago';
/** Encabezado de la versión anterior, para actualizar la plantilla ya sembrada. */
const CREDIT_REMINDER_OLD_HEADER = `      <td style="background:#1f2a44;padding:24px 32px;text-align:center;">
        <h1 style="color:#ffffff;margin:0;font-size:20px;font-weight:800;">{{businessName}}</h1>
        <p style="color:rgba(255,255,255,0.7);margin:6px 0 0;font-size:13px;">Recordatorio de pago</p>
      </td>`;

export const QUOTE_REQUEST_INBOX = 'ti.cyclonet.sas@gmail.com';
/** Buzón de selección (hojas de vida de «Trabaja con nosotros»). */
export const JOBS_INBOX = 'ti.cyclonet@hotmail.com';
/** Tamaño máximo de la hoja de vida en PDF. */
export const CV_MAX_BYTES = 5 * 1024 * 1024;

/** Logo de CycloNet publicado en la landing, para los correos de cotización. */
const CYCLONET_LOGO_URL = 'https://www.cyclonet.com.co/assets/img/cyclonet.png';

/**
 * ¿El asunto es una solicitud de cotización? Cotizador («Cotizador CN-…»),
 * temas de la landing («Quiero cotizar: …») o un asunto escrito por el cliente
 * con cotizar, cotización, cotizador, presupuesto o precio.
 */
export function isQuoteRequestSubject(subject: unknown): boolean {
  const s = String(subject ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\bcotiza|\bpresupuest|\bprecios?\b/.test(s);
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(EmailTemplate)
    private readonly templateRepo: Repository<EmailTemplate>,
    private readonly mailService: MailService,
  ) {}

  // ── Plantillas CRUD ──

  async createTemplate(dto: CreateEmailTemplateDto): Promise<EmailTemplate> {
    return this.templateRepo.save(this.templateRepo.create(dto));
  }

  async findAllTemplates(): Promise<EmailTemplate[]> {
    return this.templateRepo.find({ order: { code: 'ASC' } });
  }

  async findTemplateByCode(code: string): Promise<EmailTemplate> {
    const tpl = await this.templateRepo.findOne({ where: { code, isActive: true } });
    if (!tpl) throw new NotFoundException(`Template "${code}" not found`);
    return tpl;
  }

  async updateTemplate(id: string, dto: UpdateEmailTemplateDto): Promise<EmailTemplate> {
    const tpl = await this.templateRepo.findOne({ where: { id } });
    if (!tpl) throw new NotFoundException('Template not found');
    Object.assign(tpl, dto);
    return this.templateRepo.save(tpl);
  }

  async deleteTemplate(id: string): Promise<void> {
    const result = await this.templateRepo.delete(id);
    if (result.affected === 0) throw new NotFoundException('Template not found');
  }

  // ── Envío de correo ──

  async sendEmail(dto: SendEmailDto): Promise<{ success: boolean; message: string }> {
    const template = await this.findTemplateByCode(dto.templateCode);
    // Variables opcionales de las plantillas: vacías si quien envía no las manda
    const variables = { logoBlock: '', payButton: '', receiptNote: '', ...(dto.variables || {}) };
    const html = this.replaceVariables(template.htmlBody, variables);
    const subject = this.replaceVariables(template.subject, variables);

    const success = await this.mailService.send(dto.to, subject, html, {
      application: this.applicationOf(dto.templateCode),
      tenantId: dto.tenantId,
    }, this.pdfAttachments(dto.attachments));
    return {
      success,
      message: success ? 'Email sent successfully' : 'Failed to send email',
    };
  }

  /** Adjuntos en base64 → Buffer; solo PDF real (cabecera %PDF-) de hasta 2 MB. */
  private pdfAttachments(list?: { filename: string; contentBase64: string; contentType: string }[]): MailAttachment[] | undefined {
    if (!list?.length) return undefined;
    return list.map((a) => {
      const content = Buffer.from(String(a.contentBase64 || ''), 'base64');
      if (content.length > 2 * 1024 * 1024) throw new BadRequestException('El adjunto supera 2 MB.');
      if (content.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('El adjunto debe ser un PDF.');
      const filename = String(a.filename || 'documento.pdf').replace(/[^\p{L}\p{N} .,()_-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'documento.pdf';
      return { filename: /\.pdf$/i.test(filename) ? filename : `${filename}.pdf`, content, contentType: 'application/pdf' };
    });
  }

  /** App que origina el correo según el prefijo de la plantilla. */
  private applicationOf(templateCode: string): string {
    const code = (templateCode || '').toUpperCase();
    if (code.startsWith('SHOTRA_')) return 'Shotra';
    if (code.startsWith('KIRI_')) return 'Kiri';
    if (code.startsWith('FACTONET_')) return 'FactoNet';
    if (code.startsWith('MAGENTA_')) return 'Magenta';
    if (code.startsWith('KOTIZA_')) return 'Kotiza';
    if (code.startsWith('INOUT_') || code.startsWith('MARKETPLACE_') || code.startsWith('CREDIT_')) return 'Inout';
    return 'Authoriza';
  }

  async sendByTemplate(
    templateCode: string,
    to: string,
    variables: Record<string, string>,
  ): Promise<void> {
    const result = await this.sendEmail({ to, templateCode, variables });
    if (!result.success) {
      this.logger.warn(`Notification "${templateCode}" to ${to} failed`);
    }
  }

  // ── Seed de plantillas iniciales ──

  /**
   * Plantillas del ciclo de cobro (ver plantillas-facturacion.ts). Crea las que
   * falten y reemplaza una versión vieja solo si nadie la editó (conserva el
   * asunto con que se sembró).
   */
  async sembrarPlantillasFacturacion(): Promise<void> {
    for (const p of [...PLANTILLAS_FACTURACION, PLANTILLA_TIQUETE_VENTA, PLANTILLA_PAGOS_EN_LINEA, PLANTILLA_CITA_KOTIZA, ...PLANTILLAS_FACTURACION_ELECTRONICA]) {
      const actual = await this.templateRepo.findOne({ where: { code: p.code } });
      if (!actual) {
        await this.templateRepo.save(this.templateRepo.create({ code: p.code, subject: p.subject, htmlBody: p.htmlBody, isActive: true }));
        this.logger.log(`${p.code} template seeded`);
      } else if (p.reemplazaHtml && actual.htmlBody === p.reemplazaHtml) {
        await this.templateRepo.update(actual.id, { htmlBody: p.htmlBody });
        this.logger.log(`${p.code} template updated`);
      } else if (p.reemplazaAsunto && actual.subject === p.reemplazaAsunto) {
        await this.templateRepo.update(actual.id, { subject: p.subject, htmlBody: p.htmlBody });
        this.logger.log(`${p.code} template updated to Spanish`);
      }
    }
  }


  async seedDefaultTemplates(): Promise<void> {
    await this.sembrarPlantillasFacturacion();

    const contractTpl = await this.templateRepo.findOne({ where: { code: 'CONTRACT_ACTIVATED' } });
    if (!contractTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'CONTRACT_ACTIVATED',
          subject: '¡Tu contrato {{contractCode}} ha sido activado! - CycloNet S.A.S.',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:180px;margin-bottom:10px;" />
        <p style="color:#bbdefb;margin:5px 0 0;font-size:14px;">Soluciones tecnológicas a tu medida</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#1a237e;margin:0 0 15px;">¡Contrato Activado!</h2>
        <p style="color:#333;line-height:1.6;">Estimado(a) <strong>{{customerName}}</strong>,</p>
        <p style="color:#333;line-height:1.6;">Nos complace informarle que su contrato <strong>{{contractCode}}</strong> ha sido <span style="color:#2e7d32;font-weight:bold;">activado exitosamente</span>.</p>
        <table width="100%" style="margin:20px 0;border-collapse:collapse;">
          <tr><td style="padding:8px 12px;background:#e3f2fd;font-weight:bold;color:#1a237e;">Paquete</td><td style="padding:8px 12px;background:#e3f2fd;">{{packageName}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Fecha de inicio</td><td style="padding:8px 12px;">{{startDate}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#1a237e;">Fecha de fin</td><td style="padding:8px 12px;background:#f5f5f5;">{{endDate}}</td></tr>
        </table>
        <p style="color:#333;line-height:1.6;">Ya puede hacer uso de todos los servicios contratados con <strong>CycloNet S.A.S.</strong></p>
      </td>
    </tr>
    <tr>
      <td style="background:#1a237e;padding:20px;text-align:center;">
        <p style="color:#bbdefb;margin:0;font-size:12px;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
        <p style="color:#bbdefb;margin:5px 0 0;font-size:12px;">www.cyclonet.com.co</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('CONTRACT_ACTIVATED template seeded');
    }

    const contractReadyTpl = await this.templateRepo.findOne({ where: { code: 'CONTRACT_READY' } });
    if (!contractReadyTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'CONTRACT_READY',
          subject: 'Tu contrato {{contractCode}} está listo para revisión - CycloNet S.A.S.',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:180px;margin-bottom:10px;" />
        <p style="color:#bbdefb;margin:5px 0 0;font-size:14px;">Soluciones tecnológicas a tu medida</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#1a237e;margin:0 0 15px;">Tu contrato está listo</h2>
        <p style="color:#333;line-height:1.6;">Estimado(a) <strong>{{customerName}}</strong>,</p>
        <p style="color:#333;line-height:1.6;">Tu contrato <strong>{{contractCode}}</strong> ha sido preparado y está disponible para tu revisión y firma.</p>
        <table width="100%" style="margin:20px 0;border-collapse:collapse;">
          <tr><td style="padding:8px 12px;background:#e3f2fd;font-weight:bold;color:#1a237e;">Paquete</td><td style="padding:8px 12px;background:#e3f2fd;">{{packageName}}</td></tr>
        </table>
        <div style="text-align:center;margin:28px 0;">
          <a href="{{factonetUrl}}" style="display:inline-block;background-color:#1565c0;color:#ffffff;text-decoration:none;padding:14px 44px;border-radius:8px;font-size:16px;font-weight:700;mso-padding-alt:14px 44px;">Ver y firmar contrato</a>
        </div>
        <p style="color:#888;font-size:12px;text-align:center;margin:0;">Inicia sesión en FactoNet para revisar y firmar tu contrato. Tu cuenta será activada una vez ambas partes firmen.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#1a237e;padding:20px;text-align:center;">
        <p style="color:#bbdefb;margin:0;font-size:12px;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
        <p style="color:#bbdefb;margin:5px 0 0;font-size:12px;">www.cyclonet.com.co</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('CONTRACT_READY template seeded');
    }

    const verifyTpl = await this.templateRepo.findOne({ where: { code: 'USER_VERIFICATION' } });
    if (!verifyTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'USER_VERIFICATION',
          subject: 'Confirma tu correo electrónico - {{applicationName}} by CycloNet',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(12,79,202,0.08);">
    <!-- Header -->
    <tr>
      <td style="background:linear-gradient(135deg,#0c4fca,#3b82f6);padding:32px 32px 28px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:140px;margin-bottom:12px;" />
        <p style="color:rgba(255,255,255,0.9);margin:0;font-size:13px;letter-spacing:0.5px;">Plataforma de gestión empresarial</p>
      </td>
    </tr>
    <!-- Body -->
    <tr>
      <td style="padding:40px 36px 32px;">
        <h2 style="color:#0c4fca;margin:0 0 20px;font-size:22px;font-weight:700;">Confirma tu correo electrónico</h2>
        <p style="color:#374151;line-height:1.7;margin:0 0 12px;font-size:15px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#374151;line-height:1.7;margin:0 0 28px;font-size:15px;">Tu correo electrónico ha sido registrado en <strong>CycloNet S.A.S.</strong> para acceder a <strong>{{applicationName}}</strong>. Para activar tu cuenta, haz clic en el botón:</p>
        <div style="text-align:center;margin:32px 0;">
          <a href="{{verificationUrl}}" style="display:inline-block;background:linear-gradient(135deg,#0c4fca,#3b82f6);color:#ffffff;text-decoration:none;padding:14px 48px;border-radius:50px;font-size:15px;font-weight:700;box-shadow:0 4px 15px rgba(12,79,202,0.3);">Verificar mi correo</a>
        </div>
        <p style="color:#9ca3af;font-size:12px;text-align:center;margin:24px 0 8px;">Este enlace es válido por <strong>24 horas</strong>.</p>
        <p style="color:#d1d5db;font-size:12px;text-align:center;margin:0;">Si no solicitaste este registro, puedes ignorar este mensaje.</p>
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="background:#f8fafc;padding:20px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
        <p style="color:#9ca3af;margin:6px 0 0;font-size:11px;text-align:center;">www.cyclonet.com.co</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('USER_VERIFICATION template seeded');
    }

    // Aviso de contraseña restablecida. Las variables son texto plano (se
    // arman en UsersService): {{resetMessage}} explica quién la restableció y
    // {{nextStep}} qué hacer ahora (p. ej. la contraseña temporal).
    const passwordResetTpl = await this.templateRepo.findOne({ where: { code: 'PASSWORD_RESET' } });
    if (!passwordResetTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'PASSWORD_RESET',
          subject: 'Tu contraseña fue restablecida - CycloNet',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(12,79,202,0.08);">
    <!-- Header -->
    <tr>
      <td style="background:linear-gradient(135deg,#0c4fca,#3b82f6);padding:32px 32px 28px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:140px;margin-bottom:12px;" />
        <p style="color:rgba(255,255,255,0.9);margin:0;font-size:13px;letter-spacing:0.5px;">Plataforma de gestión empresarial</p>
      </td>
    </tr>
    <!-- Body -->
    <tr>
      <td style="padding:40px 36px 32px;">
        <h2 style="color:#0c4fca;margin:0 0 20px;font-size:22px;font-weight:700;">Tu contraseña fue restablecida</h2>
        <p style="color:#374151;line-height:1.7;margin:0 0 12px;font-size:15px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#374151;line-height:1.7;margin:0 0 20px;font-size:15px;">{{resetMessage}}</p>
        <div style="background:#eff6ff;border-left:4px solid #0c4fca;border-radius:8px;padding:16px 18px;margin:0 0 24px;">
          <p style="color:#1e3a8a;line-height:1.6;margin:0;font-size:14px;">{{nextStep}}</p>
        </div>
        <p style="color:#374151;line-height:1.7;margin:0 0 8px;font-size:14px;">Cuenta: <strong>{{email}}</strong></p>
        <p style="color:#374151;line-height:1.7;margin:0 0 24px;font-size:14px;">Fecha: <strong>{{resetDate}}</strong></p>
        <p style="color:#9ca3af;font-size:12px;text-align:center;margin:0;">Si no reconoces este cambio, escríbenos de inmediato a <strong>ti.cyclonet@hotmail.com</strong>.</p>
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="background:#f8fafc;padding:20px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
        <p style="color:#9ca3af;margin:6px 0 0;font-size:11px;text-align:center;">www.cyclonet.com.co</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('PASSWORD_RESET template seeded');
    }

    // Pedidos del MarketPlace (InOut): recordatorio de plan separe, cancelación
    // automática y resumen diario de programados. Los valores llegan escapados
    // desde InOut; {{ordersTable}} es HTML armado allá.
    if (!(await this.templateRepo.findOne({ where: { code: 'MARKETPLACE_LAYAWAY_REMINDER' } }))) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'MARKETPLACE_LAYAWAY_REMINDER',
          subject: 'Tu plan separe {{orderCode}} vence en {{daysLeft}} día(s) - {{businessName}}',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,0.08);">
    <tr>
      <td style="background:linear-gradient(135deg,#e65c00,#f59e0b);padding:26px 32px;text-align:center;">
        <p style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">{{businessName}}</p>
        <p style="color:rgba(255,255,255,0.9);margin:4px 0 0;font-size:13px;">Recordatorio de plan separe</p>
      </td>
    </tr>
    <tr>
      <td style="padding:32px 34px 26px;color:#374151;font-size:15px;line-height:1.65;">
        <p style="margin:0 0 12px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="margin:0 0 16px;">Tu plan separe del pedido <strong>{{orderCode}}</strong> vence el <strong>{{deadline}}</strong> (en {{daysLeft}} día(s)).</p>
        <table width="100%" style="border-collapse:collapse;margin:0 0 18px;font-size:14px;">
          <tr><td style="padding:8px 10px;background:#fff7ed;">Abonado</td><td style="padding:8px 10px;background:#fff7ed;text-align:right;"><strong>{{amountPaid}}</strong></td></tr>
          <tr><td style="padding:8px 10px;">Saldo por pagar</td><td style="padding:8px 10px;text-align:right;color:#b45309;"><strong>{{balance}}</strong></td></tr>
        </table>
        <p style="margin:0 0 22px;">Completa el pago antes de esa fecha para recibir tu pedido. Si el plazo vence sin completarlo, el pedido se cancela.</p>
        <div style="text-align:center;margin:0 0 8px;">
          <a href="{{trackingUrl}}" style="display:inline-block;background:#e65c00;color:#ffffff;text-decoration:none;padding:12px 36px;border-radius:50px;font-weight:700;">Ver mi pedido y subir un pago</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:18px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">Enviado con InOut by CycloNet &copy; {{year}}</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('MARKETPLACE_LAYAWAY_REMINDER template seeded');
    }
    if (!(await this.templateRepo.findOne({ where: { code: 'MARKETPLACE_ORDER_RECEIVED' } }))) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'MARKETPLACE_ORDER_RECEIVED',
          subject: 'Recibimos tu pedido {{orderCode}} - {{businessName}}',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,0.08);">
    <tr>
      <td style="background:linear-gradient(135deg,#e65c00,#f59e0b);padding:26px 32px;text-align:center;">
        <p style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">{{businessName}}</p>
        <p style="color:rgba(255,255,255,0.9);margin:4px 0 0;font-size:13px;">Pedido recibido</p>
      </td>
    </tr>
    <tr>
      <td style="padding:32px 34px 26px;color:#374151;font-size:15px;line-height:1.65;">
        <p style="margin:0 0 12px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="margin:0 0 16px;">Recibimos tu pedido <strong>{{orderCode}}</strong>. {{scheduleText}}</p>
        <table width="100%" style="border-collapse:collapse;margin:0 0 16px;font-size:14px;">
          {{itemsTable}}
          <tr><td style="padding:10px;background:#fff7ed;"><strong>Total</strong></td><td style="padding:10px;background:#fff7ed;text-align:right;white-space:nowrap;"><strong>{{total}}</strong></td></tr>
        </table>
        <p style="margin:0 0 20px;color:#b45309;">{{paymentText}}</p>
        <div style="text-align:center;margin:0 0 16px;">
          <a href="{{trackingUrl}}" style="display:inline-block;background:#e65c00;color:#ffffff;text-decoration:none;padding:12px 36px;border-radius:50px;font-weight:700;">Ver mi pedido</a>
        </div>
        <p style="margin:0;color:#6b7280;font-size:13px;">Guarda este correo: con ese botón vuelves a tu pedido cuando quieras. No compartas el enlace, porque quien lo tenga puede verlo.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:18px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">Enviado con InOut by CycloNet &copy; {{year}}</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('MARKETPLACE_ORDER_RECEIVED template seeded');
    }
    if (!(await this.templateRepo.findOne({ where: { code: 'MARKETPLACE_ORDER_CANCELLED' } }))) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'MARKETPLACE_ORDER_CANCELLED',
          subject: 'Tu pedido {{orderCode}} fue cancelado - {{businessName}}',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,0.08);">
    <tr>
      <td style="background:linear-gradient(135deg,#e65c00,#f59e0b);padding:26px 32px;text-align:center;">
        <p style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">{{businessName}}</p>
        <p style="color:rgba(255,255,255,0.9);margin:4px 0 0;font-size:13px;">Pedido cancelado</p>
      </td>
    </tr>
    <tr>
      <td style="padding:32px 34px 26px;color:#374151;font-size:15px;line-height:1.65;">
        <p style="margin:0 0 12px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="margin:0 0 12px;">Tu pedido <strong>{{orderCode}}</strong> fue cancelado: {{reason}}</p>
        <p style="margin:0 0 12px;">{{refundText}}</p>
        <p style="margin:0;color:#6b7280;font-size:13px;">Si crees que es un error, responde a este correo o escríbele a la tienda.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:18px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">Enviado con InOut by CycloNet &copy; {{year}}</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('MARKETPLACE_ORDER_CANCELLED template seeded');
    }
    if (!(await this.templateRepo.findOne({ where: { code: 'INOUT_SCHEDULED_ORDERS_SUMMARY' } }))) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'INOUT_SCHEDULED_ORDERS_SUMMARY',
          subject: 'Mañana tienes {{count}} pedido(s) programado(s) - {{businessName}}',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f7fa;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,0.08);">
    <tr>
      <td style="background:linear-gradient(135deg,#e65c00,#f59e0b);padding:26px 32px;text-align:center;">
        <p style="color:#ffffff;margin:0;font-size:20px;font-weight:700;">{{businessName}}</p>
        <p style="color:rgba(255,255,255,0.9);margin:4px 0 0;font-size:13px;">Pedidos programados para mañana</p>
      </td>
    </tr>
    <tr>
      <td style="padding:32px 34px 26px;color:#374151;font-size:15px;line-height:1.65;">
        <p style="margin:0 0 14px;">Estos son los pedidos programados para el <strong>{{date}}</strong>:</p>
        <table width="100%" style="border-collapse:collapse;font-size:14px;margin:0 0 20px;">
          {{ordersTable}}
        </table>
        <div style="text-align:center;">
          <a href="{{panelUrl}}" style="display:inline-block;background:#e65c00;color:#ffffff;text-decoration:none;padding:12px 36px;border-radius:50px;font-weight:700;">Ver en InOut</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:18px 32px;border-top:1px solid #e5e7eb;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">Enviado con InOut by CycloNet &copy; {{year}}</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('INOUT_SCHEDULED_ORDERS_SUMMARY template seeded');
    }

    const invoiceIssuedTpl = await this.templateRepo.findOne({ where: { code: 'INVOICE_ISSUED' } });
    if (!invoiceIssuedTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'INVOICE_ISSUED',
          subject: 'Factura {{invoiceCode}} disponible - FactoNet by CycloNet',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:160px;margin-bottom:10px;" />
        <p style="color:#bbdefb;margin:5px 0 0;font-size:14px;">Sistema de Facturación</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#1a237e;margin:0 0 15px;">Nueva factura disponible</h2>
        <p style="color:#333;line-height:1.6;">Estimado(a) <strong>{{customerName}}</strong>,</p>
        <p style="color:#333;line-height:1.6;">La factura <strong>{{invoiceCode}}</strong> ya está disponible en la plataforma FactoNet para su autogestión.</p>
        <p style="color:#333;line-height:1.6;">Puede consultar los detalles, realizar el pago y descargar su factura en formato PDF accediendo a la plataforma.</p>
        <div style="text-align:center;margin:28px 0;">
          <a href="{{factonetUrl}}" style="display:inline-block;background-color:#1565c0;color:#ffffff;text-decoration:none;padding:14px 44px;border-radius:8px;font-size:16px;font-weight:700;mso-padding-alt:14px 44px;">Ir a FactoNet</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#1a237e;padding:20px;text-align:center;">
        <p style="color:#bbdefb;margin:0;font-size:12px;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('INVOICE_ISSUED template seeded');
    }

    // Template for admin notification when a new contract is created
    const newContractAdminTpl = await this.templateRepo.findOne({ where: { code: 'NEW_CONTRACT_ADMIN' } });
    if (!newContractAdminTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'NEW_CONTRACT_ADMIN',
          subject: 'Nuevo contrato {{contractCode}} pendiente de gestión - CycloNet',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:180px;margin-bottom:10px;" />
        <p style="color:#bbdefb;margin:5px 0 0;font-size:14px;">Gestión de Contratos</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#1a237e;margin:0 0 15px;">Nuevo contrato para gestión</h2>
        <p style="color:#333;line-height:1.6;">Se ha generado un nuevo contrato que requiere tu gestión:</p>
        <table width="100%" style="margin:20px 0;border-collapse:collapse;border:1px solid #e0e0e0;border-radius:6px;">
          <tr><td colspan="2" style="padding:10px 12px;background:#1a237e;color:#fff;font-weight:bold;">Datos del Cliente</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;width:40%;">Cliente</td><td style="padding:8px 12px;">{{customerName}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#1a237e;">Email</td><td style="padding:8px 12px;background:#f5f5f5;">{{customerEmail}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Documento</td><td style="padding:8px 12px;">{{documentNumber}}</td></tr>
          <tr><td colspan="2" style="padding:10px 12px;background:#1a237e;color:#fff;font-weight:bold;">Paquete Contratado</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Paquete</td><td style="padding:8px 12px;">{{packageName}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#1a237e;">Valor mensual</td><td style="padding:8px 12px;background:#f5f5f5;">{{monthlyValue}}</td></tr>
          <tr><td colspan="2" style="padding:10px 12px;background:#1a237e;color:#fff;font-weight:bold;">Contrato</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Código</td><td style="padding:8px 12px;">{{contractCode}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#1a237e;">Modalidad</td><td style="padding:8px 12px;background:#f5f5f5;">{{mode}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Fecha inicio</td><td style="padding:8px 12px;">{{startDate}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#1a237e;">Fecha fin</td><td style="padding:8px 12px;background:#f5f5f5;">{{endDate}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Estado</td><td style="padding:8px 12px;"><span style="background:#ffc107;color:#000;padding:3px 10px;border-radius:4px;font-weight:bold;">{{status}}</span></td></tr>
        </table>
        <div style="text-align:center;margin:28px 0;">
          <a href="{{factonetUrl}}" style="display:inline-block;background-color:#1565c0;color:#ffffff;text-decoration:none;padding:14px 44px;border-radius:8px;font-size:16px;font-weight:700;mso-padding-alt:0;text-align:center;">
            <!--[if mso]><i style="mso-font-width:300%;mso-text-raise:30pt;" hidden>&emsp;</i><span style="mso-text-raise:15pt;"><![endif]-->
            Ir a FactoNet
            <!--[if mso]></span><i style="mso-font-width:300%;" hidden>&emsp;&#8203;</i><![endif]-->
          </a>
        </div>
        <p style="color:#888;font-size:12px;text-align:center;">Ingresa a FactoNet para generar el PDF, emitir y activar el contrato.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#1a237e;padding:20px;text-align:center;">
        <p style="color:#bbdefb;margin:0;font-size:12px;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('NEW_CONTRACT_ADMIN template seeded');
    }

    // Template for admin notification when a free contract is auto-activated
    const freeContractTpl = await this.templateRepo.findOne({ where: { code: 'FREE_CONTRACT_ACTIVATED' } });
    if (!freeContractTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'FREE_CONTRACT_ACTIVATED',
          subject: 'Nuevo contrato FREE activado: {{contractCode}} - CycloNet',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#2e7d32,#43a047);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:180px;margin-bottom:10px;" />
        <p style="color:#c8e6c9;margin:5px 0 0;font-size:14px;">Gestión de Contratos</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#2e7d32;margin:0 0 15px;">Nuevo contrato FREE activado</h2>
        <p style="color:#333;line-height:1.6;">Se ha activado automáticamente un nuevo contrato de plan gratuito:</p>
        <table width="100%" style="margin:20px 0;border-collapse:collapse;border:1px solid #e0e0e0;border-radius:6px;">
          <tr><td colspan="2" style="padding:10px 12px;background:#2e7d32;color:#fff;font-weight:bold;">Datos del Cliente</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#2e7d32;width:40%;">Cliente</td><td style="padding:8px 12px;">{{customerName}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#2e7d32;">Email</td><td style="padding:8px 12px;background:#f5f5f5;">{{customerEmail}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#2e7d32;">Documento</td><td style="padding:8px 12px;">{{documentNumber}}</td></tr>
          <tr><td colspan="2" style="padding:10px 12px;background:#2e7d32;color:#fff;font-weight:bold;">Contrato</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#2e7d32;">Código</td><td style="padding:8px 12px;">{{contractCode}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#2e7d32;">Paquete</td><td style="padding:8px 12px;background:#f5f5f5;">{{packageName}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#2e7d32;">Fecha inicio</td><td style="padding:8px 12px;">{{startDate}}</td></tr>
          <tr><td style="padding:8px 12px;background:#f5f5f5;font-weight:bold;color:#2e7d32;">Fecha fin</td><td style="padding:8px 12px;background:#f5f5f5;">{{endDate}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#2e7d32;">Estado</td><td style="padding:8px 12px;"><span style="background:#4caf50;color:#fff;padding:3px 10px;border-radius:4px;font-weight:bold;">ACTIVE</span></td></tr>
        </table>
        <p style="color:#555;line-height:1.6;">Este contrato fue activado automáticamente tras la verificación de correo de ambos usuarios. No requiere gestión adicional.</p>
        <div style="text-align:center;margin:28px 0;">
          <a href="{{factonetUrl}}" style="display:inline-block;background-color:#2e7d32;color:#ffffff;text-decoration:none;padding:14px 44px;border-radius:8px;font-size:16px;font-weight:700;">Ver en FactoNet</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background:#2e7d32;padding:20px;text-align:center;">
        <p style="color:#c8e6c9;margin:0;font-size:12px;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('FREE_CONTRACT_ACTIVATED template seeded');
    }

    // Template for notifying authorized admin when client signs
    const pendingSignTpl = await this.templateRepo.findOne({ where: { code: 'CONTRACT_PENDING_ADMIN_SIGNATURE' } });
    if (!pendingSignTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'CONTRACT_PENDING_ADMIN_SIGNATURE',
          subject: 'Contrato {{contractCode}} firmado por el cliente - Pendiente tu firma',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:180px;margin-bottom:10px;" />
        <p style="color:#bbdefb;margin:5px 0 0;font-size:14px;">Gestión de Contratos</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#1a237e;margin:0 0 15px;">Contrato pendiente de tu firma</h2>
        <p style="color:#333;line-height:1.6;">Hola <strong>{{adminName}}</strong>,</p>
        <p style="color:#333;line-height:1.6;">El cliente <strong>{{customerName}}</strong> ha firmado el contrato <strong>{{contractCode}}</strong>. El contrato está pendiente de tu firma como administrador autorizado para activarse.</p>
        <table width="100%" style="margin:20px 0;border-collapse:collapse;">
          <tr><td style="padding:8px 12px;background:#e3f2fd;font-weight:bold;color:#1a237e;">Contrato</td><td style="padding:8px 12px;background:#e3f2fd;">{{contractCode}}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;color:#1a237e;">Paquete</td><td style="padding:8px 12px;">{{packageName}}</td></tr>
          <tr><td style="padding:8px 12px;background:#e3f2fd;font-weight:bold;color:#1a237e;">Cliente</td><td style="padding:8px 12px;background:#e3f2fd;">{{customerName}}</td></tr>
        </table>
        <div style="text-align:center;margin:28px 0;">
          <a href="{{factonetUrl}}" style="display:inline-block;background-color:#198754;color:#ffffff;text-decoration:none;padding:14px 44px;border-radius:8px;font-size:16px;font-weight:700;mso-padding-alt:14px 44px;">Ir a FactoNet y firmar</a>
        </div>
        <p style="color:#888;font-size:12px;text-align:center;margin:0;">Una vez firmes, el contrato se activará automáticamente.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#0d47a1;padding:20px 32px;">
        <p style="color:#bbdefb;margin:0;font-size:12px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
          isActive: true,
        }),
      );
      this.logger.log('CONTRACT_PENDING_ADMIN_SIGNATURE template seeded');
    }

    // PAYMENT_REJECTED: ahora en español, en sembrarPlantillasFacturacion()

    // Kiri Finance verification template
    const kiriVerificationTpl = await this.templateRepo.findOne({ where: { code: 'KIRI_VERIFICATION' } });
    if (!kiriVerificationTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'KIRI_VERIFICATION',
          subject: 'Confirma tu correo - Kiri Finance',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f0f4f0;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(27,67,50,0.12);">
    <!-- Header -->
    <tr>
      <td style="background:linear-gradient(135deg,#1b4332,#2d6a4f);padding:40px 32px;text-align:center;">
        <div style="display:inline-block;width:64px;height:64px;background:rgba(255,255,255,0.15);border-radius:18px;line-height:64px;font-size:32px;">🌱</div>
        <h1 style="color:#ffffff;margin:16px 0 4px;font-size:24px;font-weight:800;">Kiri Finance</h1>
        <p style="color:rgba(255,255,255,0.6);margin:0;font-size:13px;">Tu dinero, tu futuro, tu control</p>
      </td>
    </tr>
    <!-- Body -->
    <tr>
      <td style="padding:40px 36px 32px;">
        <h2 style="color:#1b4332;margin:0 0 20px;font-size:22px;font-weight:700;">¡Bienvenido a Kiri! 🎉</h2>
        <p style="color:#374151;line-height:1.7;margin:0 0 12px;font-size:15px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#374151;line-height:1.7;margin:0 0 28px;font-size:15px;">Gracias por unirte a <strong>Kiri Finance</strong>. Para activar tu cuenta y empezar a organizar tus finanzas, confirma tu correo electrónico:</p>
        <div style="text-align:center;margin:32px 0;">
          <a href="{{verificationUrl}}" style="display:inline-block;background:linear-gradient(135deg,#2d6a4f,#40916c);color:#ffffff;text-decoration:none;padding:15px 52px;border-radius:50px;font-size:15px;font-weight:700;box-shadow:0 4px 15px rgba(45,106,79,0.35);">Verificar mi correo</a>
        </div>
        <p style="color:#9ca3af;font-size:12px;text-align:center;margin:24px 0 8px;">Este enlace es válido por <strong>24 horas</strong>.</p>
        <p style="color:#d1d5db;font-size:12px;text-align:center;margin:0;">Si no creaste esta cuenta, puedes ignorar este mensaje.</p>
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="background:#f0f4f0;padding:20px 32px;border-top:1px solid #d8e3d8;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Kiri Finance</p>
        <p style="color:#9ca3af;margin:6px 0 0;font-size:11px;text-align:center;">kiri.cyclonet.com.co</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('KIRI_VERIFICATION template seeded');
    }

    // SHOTRA verification template
    const shotraVerificationTpl = await this.templateRepo.findOne({ where: { code: 'SHOTRA_VERIFICATION' } });
    if (!shotraVerificationTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'SHOTRA_VERIFICATION',
          subject: 'Confirma tu correo - SHOTRA',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#0e0f11;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#161616;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(0,0,0,0.5);border:1px solid #262626;">
    <tr>
      <td style="background:#0e0f11;padding:40px 32px;text-align:center;border-bottom:1px solid #262626;">
        <div style="display:inline-block;width:64px;height:64px;background:rgba(78,205,196,0.15);border-radius:18px;line-height:64px;font-size:32px;">🤝</div>
        <h1 style="color:#ffffff;margin:16px 0 4px;font-size:24px;font-weight:800;">SHOTRA</h1>
        <p style="color:rgba(255,255,255,0.5);margin:0;font-size:13px;">Conectamos soluciones con quienes las necesitan</p>
      </td>
    </tr>
    <tr>
      <td style="padding:40px 36px 32px;">
        <h2 style="color:#ffffff;margin:0 0 20px;font-size:22px;font-weight:700;">¡Bienvenido a SHOTRA! 🎉</h2>
        <p style="color:#cccccc;line-height:1.7;margin:0 0 12px;font-size:15px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#cccccc;line-height:1.7;margin:0 0 28px;font-size:15px;">Gracias por unirte a <strong>SHOTRA</strong>. Para activar tu cuenta y empezar a ofrecer o solicitar servicios, confirma tu correo electrónico:</p>
        <div style="text-align:center;margin:32px 0;">
          <a href="{{verificationUrl}}" style="display:inline-block;background:#4ecdc4;color:#04211f;text-decoration:none;padding:15px 52px;border-radius:50px;font-size:15px;font-weight:800;">Verificar mi correo</a>
        </div>
        <p style="color:#888;font-size:12px;text-align:center;margin:24px 0 8px;">Este enlace es válido por <strong>24 horas</strong>.</p>
        <p style="color:#666;font-size:12px;text-align:center;margin:0;">Si no creaste esta cuenta, puedes ignorar este mensaje.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#0e0f11;padding:20px 32px;border-top:1px solid #262626;">
        <p style="color:#888;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — SHOTRA</p>
        <p style="color:#666;margin:6px 0 0;font-size:11px;text-align:center;">shotra.cyclonet.com.co</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('SHOTRA_VERIFICATION template seeded');
    }

    // MAGENTA verification template (trato de usted; azul de marca solo decorativo)
    const magentaVerificationTpl = await this.templateRepo.findOne({ where: { code: 'MAGENTA_VERIFICATION' } });
    if (!magentaVerificationTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'MAGENTA_VERIFICATION',
          subject: 'Confirme su correo - Magenta',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#F4F8FC;font-family:'Nunito Sans','Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(29,116,174,0.12);border-top:6px solid #2E90DB;">
    <tr>
      <td style="padding:36px 32px 8px;text-align:center;">
        <h1 style="color:#1F2A37;margin:0 0 4px;font-size:26px;font-weight:700;">Magenta</h1>
        <p style="color:#6B7280;margin:0;font-size:13px;">Maintenance General Tasks</p>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 36px 32px;">
        <p style="color:#374151;line-height:1.7;margin:0 0 12px;font-size:16px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#374151;line-height:1.7;margin:0 0 28px;font-size:16px;">Gracias por registrarse en <strong>Magenta</strong>. Para activar su cuenta y empezar a organizar sus trabajos, confirme su correo:</p>
        <div style="text-align:center;margin:32px 0;">
          <a href="{{verificationUrl}}" style="display:inline-block;background:#1D74AE;color:#ffffff;text-decoration:none;padding:15px 52px;border-radius:50px;font-size:16px;font-weight:700;">Verificar mi correo</a>
        </div>
        <p style="color:#6B7280;font-size:13px;text-align:center;margin:24px 0 8px;">Este enlace es válido por <strong>24 horas</strong>.</p>
        <p style="color:#9CA3AF;font-size:12px;text-align:center;margin:0;">Si usted no creó esta cuenta, puede ignorar este mensaje.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#F4F8FC;padding:18px 32px;">
        <p style="color:#6B7280;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Magenta</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('MAGENTA_VERIFICATION template seeded');
    }

    // KOTIZA verification template (trato de tú; tinta #132D46, cian #08B4D6)
    const kotizaVerificationTpl = await this.templateRepo.findOne({ where: { code: 'KOTIZA_VERIFICATION' } });
    if (!kotizaVerificationTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'KOTIZA_VERIFICATION',
          subject: 'Confirma tu correo - Kotiza',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#F4F7FB;font-family:'Plus Jakarta Sans','Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:24px;overflow:hidden;box-shadow:0 24px 48px -20px rgba(19,45,70,0.28);">
    <tr>
      <td style="padding:36px 32px 8px;text-align:center;">
        <h1 style="color:#132D46;margin:0 0 4px;font-size:30px;font-weight:800;letter-spacing:-0.5px;"><span style="color:#08B4D6;">K</span>otiza</h1>
        <p style="color:#5B6B80;margin:0;font-size:11px;font-weight:700;letter-spacing:3px;">COTIZADOR INTELIGENTE</p>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 36px 32px;">
        <p style="color:#132D46;line-height:1.7;margin:0 0 12px;font-size:16px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#5B6B80;line-height:1.7;margin:0 0 28px;font-size:16px;">Gracias por registrarte en <strong style="color:#132D46;">Kotiza</strong>. Confirma tu correo para activar tu cuenta y empezar a recibir cotizaciones:</p>
        <div style="text-align:center;margin:32px 0;">
          <a href="{{verificationUrl}}" style="display:inline-block;background:#132D46;color:#ffffff;text-decoration:none;padding:15px 48px;border-radius:16px;font-size:16px;font-weight:700;">Verificar mi correo</a>
        </div>
        <p style="color:#5B6B80;font-size:13px;text-align:center;margin:24px 0 8px;">Este enlace es válido por <strong>24 horas</strong>.</p>
        <p style="color:#94A3B8;font-size:12px;text-align:center;margin:0;">Si no creaste esta cuenta, puedes ignorar este mensaje.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#F4F7FB;padding:18px 32px;">
        <p style="color:#5B6B80;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Kotiza</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('KOTIZA_VERIFICATION template seeded');
    }

    // Código de confirmación de correo para clientes del MarketPlace de InOut
    const marketplaceClientTpl = await this.templateRepo.findOne({ where: { code: 'MARKETPLACE_CLIENT_VERIFICATION' } });
    if (!marketplaceClientTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'MARKETPLACE_CLIENT_VERIFICATION',
          subject: '{{verificationCode}} es tu código para confirmar tu correo - {{businessName}}',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 4px 18px rgba(0,0,0,0.08);">
    <tr>
      <td style="background:#1f2a44;padding:28px 32px;text-align:center;">
        <h1 style="color:#ffffff;margin:0;font-size:22px;font-weight:800;">CycloNet <span style="color:#e04e39;">Market</span></h1>
        <p style="color:rgba(255,255,255,0.7);margin:6px 0 0;font-size:13px;">{{businessName}}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:36px 36px 28px;">
        <p style="color:#333;line-height:1.7;margin:0 0 12px;font-size:15px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#333;line-height:1.7;margin:0 0 24px;font-size:15px;">Usa este código para confirmar tu correo y activar tu cuenta de cliente en <strong>{{businessName}}</strong>:</p>
        <div style="text-align:center;margin:28px 0;">
          <span style="display:inline-block;background:#fff4e5;color:#b45309;letter-spacing:10px;padding:16px 28px;border-radius:12px;font-size:32px;font-weight:800;font-family:Consolas,monospace;">{{verificationCode}}</span>
        </div>
        <p style="color:#777;font-size:12px;text-align:center;margin:20px 0 6px;">El código vence en <strong>30 minutos</strong>.</p>
        <p style="color:#999;font-size:12px;text-align:center;margin:0;">Si no solicitaste esta cuenta, ignora este mensaje.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#f4f5f7;padding:16px 32px;">
        <p style="color:#999;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — CycloNet Market</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('MARKETPLACE_CLIENT_VERIFICATION template seeded');
    }

    // Recordatorio de vencimiento de cartera (InOut: ventas a crédito)
    const creditReminderTpl = await this.templateRepo.findOne({ where: { code: 'CREDIT_PAYMENT_REMINDER' } });
    if (!creditReminderTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'CREDIT_PAYMENT_REMINDER',
          subject: 'Tu factura {{documentCode}} {{statusText}} - {{businessName}}',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 4px 18px rgba(0,0,0,0.08);">
    <tr>
${CREDIT_REMINDER_HEADER}
    </tr>
    <tr>
      <td style="padding:32px 36px 24px;">
        <p style="color:#333;line-height:1.7;margin:0 0 12px;font-size:15px;">Hola <strong>{{customerName}}</strong>,</p>
        <p style="color:#333;line-height:1.7;margin:0 0 20px;font-size:15px;">Te recordamos que tu factura <strong>{{documentCode}}</strong> <strong style="color:{{statusColor}};">{{statusText}}</strong> (fecha de vencimiento: {{dueDate}}).</p>
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;">
          <tr><td style="padding:14px 18px;font-size:14px;color:#4b5563;">Saldo pendiente</td><td style="padding:14px 18px;font-size:14px;text-align:right;font-weight:700;color:#1f2937;">{{balance}}</td></tr>
          <tr><td colspan="2" style="padding:0 18px;font-size:13px;color:#b91c1c;">{{interest}}</td></tr>
          <tr><td style="padding:14px 18px;font-size:15px;color:#1f2937;font-weight:700;border-top:1px solid #e5e7eb;">Total a pagar</td><td style="padding:14px 18px;font-size:16px;text-align:right;font-weight:800;color:#1f2937;border-top:1px solid #e5e7eb;">{{totalDue}}</td></tr>
        </table>
        {{payButton}}
        <p style="color:#777;font-size:13px;line-height:1.6;margin:20px 0 0;">Si ya realizaste el pago, ignora este mensaje. Para cualquier duda comunícate directamente con {{businessName}}.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#f4f5f7;padding:16px 32px;">
        <p style="color:#999;margin:0;font-size:11px;text-align:center;">Enviado por InOut &middot; &copy; {{year}} CycloNet S.A.S.</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('CREDIT_PAYMENT_REMINDER template seeded');
    } else {
      // Versiones anteriores: se cambian solo las partes nuevas; si un
      // administrador editó esas partes, no se tocan
      let html = creditReminderTpl.htmlBody;
      if (!html.includes('{{logoBlock}}') && html.includes(CREDIT_REMINDER_OLD_HEADER)) {
        html = html.replace(CREDIT_REMINDER_OLD_HEADER, CREDIT_REMINDER_HEADER);
      }
      // Botón «Pagar o subir comprobante» (InOut envía {{payButton}} con el enlace)
      if (!html.includes('{{payButton}}') && html.includes(CREDIT_REMINDER_PAY_ANCHOR)) {
        html = html.replace(CREDIT_REMINDER_PAY_ANCHOR, `{{payButton}}\n        ${CREDIT_REMINDER_PAY_ANCHOR}`);
      }
      if (html !== creditReminderTpl.htmlBody) {
        await this.templateRepo.update(creditReminderTpl.id, { htmlBody: html });
        this.logger.log('CREDIT_PAYMENT_REMINDER template updated (store logo / pay button)');
      }
    }

    // Kiri Plus welcome (paid plan activated)
    const kiriPlusWelcomeTpl = await this.templateRepo.findOne({ where: { code: 'KIRI_PLUS_WELCOME' } });
    if (!kiriPlusWelcomeTpl) {
      await this.templateRepo.save(
        this.templateRepo.create({
          code: 'KIRI_PLUS_WELCOME',
          subject: '🎉 ¡Bienvenido a {{packageName}}! Tu control financiero sube de nivel',
          htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f0f4f0;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(27,67,50,0.12);">
    <!-- Header -->
    <tr>
      <td style="background:linear-gradient(135deg,#1b4332,#2d6a4f,#40916c);padding:44px 32px;text-align:center;">
        <div style="display:inline-block;width:72px;height:72px;background:rgba(255,255,255,0.15);border-radius:20px;line-height:72px;font-size:38px;">🌟</div>
        <h1 style="color:#ffffff;margin:18px 0 4px;font-size:26px;font-weight:800;">¡Bienvenido a {{packageName}}!</h1>
        <p style="color:rgba(255,255,255,0.7);margin:0;font-size:13px;">Kiri Finance — Tu dinero, tu futuro, tu control</p>
      </td>
    </tr>
    <!-- Body -->
    <tr>
      <td style="padding:40px 36px 28px;">
        <h2 style="color:#1b4332;margin:0 0 18px;font-size:20px;font-weight:700;">¡En hora buena, {{customerName}}! 🎉</h2>
        <p style="color:#374151;line-height:1.7;margin:0 0 16px;font-size:15px;">
          Acabas de dar un paso enorme hacia el control total de tus finanzas. Tu plan <strong>{{packageName}}</strong> ya está <span style="color:#2d6a4f;font-weight:700;">activo</span> y listo para acompañarte.
        </p>
        <p style="color:#374151;line-height:1.7;margin:0 0 16px;font-size:15px;">
          Admiramos tu decisión de invertir en ti y en tu futuro financiero. A partir de hoy tienes acceso a todas las herramientas premium de Kiri para ahorrar más, gastar mejor y alcanzar tus metas más rápido.
        </p>
        <div style="background:#f0f9f2;border-left:4px solid #2d6a4f;border-radius:8px;padding:16px 20px;margin:24px 0;">
          <p style="color:#1b4332;margin:0;font-size:14px;line-height:1.6;">
            💚 <strong>Recuerda:</strong> las mejores decisiones financieras no son las más grandes, sino las más constantes. Estamos aquí para acompañarte en cada paso.
          </p>
        </div>
        <div style="text-align:center;margin:32px 0 8px;">
          <a href="https://kiri.cyclonet.com.co" style="display:inline-block;background:linear-gradient(135deg,#2d6a4f,#40916c);color:#ffffff;text-decoration:none;padding:15px 52px;border-radius:50px;font-size:15px;font-weight:700;box-shadow:0 4px 15px rgba(45,106,79,0.35);">Empezar ahora →</a>
        </div>
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="background:#f0f4f0;padding:20px 32px;border-top:1px solid #d8e3d8;">
        <p style="color:#6b7280;margin:0;font-size:11px;text-align:center;">&copy; {{year}} CycloNet S.A.S. — Kiri Finance</p>
        <p style="color:#9ca3af;margin:6px 0 0;font-size:11px;text-align:center;">Gracias por confiar en nosotros para cuidar lo que más importa.</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
        }),
      );
      this.logger.log('KIRI_PLUS_WELCOME template seeded');
    }
  }

  async seedContactConfirmationTemplate(): Promise<void> {
    const exists = await this.templateRepo.findOne({ where: { code: 'CONTACT_CONFIRMATION' } });
    if (exists) return;

    await this.templateRepo.save(
      this.templateRepo.create({
        code: 'CONTACT_CONFIRMATION',
        subject: '¡Gracias por contactarnos! - CycloNet S.A.S.',
        htmlBody: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:20px auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
    <tr>
      <td style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:30px;text-align:center;">
        <img src="https://res.cloudinary.com/dn8ki4idz/image/upload/v1783997360/cyclonet_nit_utsq85.png" alt="CycloNet" style="max-width:180px;margin-bottom:10px;" />
        <p style="color:#bbdefb;margin:5px 0 0;font-size:14px;">Soluciones tecnológicas a tu medida</p>
      </td>
    </tr>
    <tr>
      <td style="padding:30px;">
        <h2 style="color:#1a237e;margin:0 0 15px;">¡Gracias por preferirnos!</h2>
        <p style="color:#333;line-height:1.6;">Hola <strong>{{name}}</strong>,</p>
        <p style="color:#333;line-height:1.6;">Hemos recibido tu mensaje y queremos agradecerte por ponerte en contacto con nosotros. Tu interés en <strong>CycloNet S.A.S.</strong> es muy importante para nuestro equipo.</p>
        <table width="100%" style="margin:20px 0;border-collapse:collapse;">
          <tr><td style="padding:10px 12px;background:#e3f2fd;border-radius:4px 4px 0 0;font-weight:bold;color:#1a237e;">Asunto</td><td style="padding:10px 12px;background:#e3f2fd;border-radius:4px 4px 0 0;">{{subject}}</td></tr>
          <tr><td style="padding:10px 12px;font-weight:bold;color:#1a237e;">Tu mensaje</td><td style="padding:10px 12px;color:#555;">{{message}}</td></tr>
        </table>
        <p style="color:#333;line-height:1.6;">Nuestro equipo revisará tu solicitud y te responderá a la brevedad posible. El tiempo estimado de respuesta es de <strong>24 a 48 horas hábiles</strong>.</p>
        <p style="color:#333;line-height:1.6;">Mientras tanto, te invitamos a conocer más sobre nuestras soluciones visitando <a href="https://www.cyclonet.com.co" style="color:#0d47a1;text-decoration:none;font-weight:bold;">www.cyclonet.com.co</a></p>
        <hr style="border:none;border-top:1px solid #e0e0e0;margin:20px 0;">
        <p style="color:#666;font-size:13px;line-height:1.5;">Si necesitas comunicarte con nosotros de forma inmediata, puedes escribirnos a <a href="mailto:ti.cyclonet@hotmail.com" style="color:#0d47a1;">ti.cyclonet@hotmail.com</a> o llamarnos al <strong>+57 314 414 4986</strong>.</p>
      </td>
    </tr>
    <tr>
      <td style="background:#1a237e;padding:20px;text-align:center;">
        <p style="color:#bbdefb;margin:0;font-size:12px;">&copy; {{year}} CycloNet S.A.S. — Todos los derechos reservados</p>
        <p style="color:#bbdefb;margin:5px 0 0;font-size:12px;">Turbaco, Bolívar — Colombia</p>
      </td>
    </tr>
  </table>
</body>
</html>`,
      }),
    );

    this.logger.log('Contact confirmation template seeded');
  }

  private replaceVariables(text: string, variables: Record<string, string>): string {
    return Object.entries(variables).reduce(
      (result, [key, value]) => result.replace(new RegExp(`{{${key}}}`, 'g'), value),
      text,
    );
  }

  async sendContactForm(name: string, email: string, subject: string, message: string): Promise<{ success: boolean; message: string }> {
    // Solicitudes del cotizador que llegan por esta ruta (versiones viejas de la
    // landing, copias locales o pestañas abiertas antes del cambio) van al buzón
    // comercial, no al de contacto general.
    // También las solicitudes de cotización del formulario de contacto: los temas
    // de la landing arman «Quiero cotizar: …» y el cliente puede escribir el suyo.
    const fromQuoter = isQuoteRequestSubject(subject);
    const to = fromQuoter ? QUOTE_REQUEST_INBOX : 'ti.cyclonet@hotmail.com';
    // Datos de un formulario público: se escapan antes de insertarlos en el
    // HTML del correo (evita enlaces/HTML engañosos en el buzón de CycloNet).
    const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
    )[c]);
    name = esc(String(name ?? '').slice(0, 120));
    email = esc(String(email ?? '').slice(0, 255));
    const plainSubject = String(subject ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200);
    subject = esc(plainSubject);
    message = esc(String(message ?? '').slice(0, 5000)).replace(/\n/g, '<br>');

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:20px;text-align:center;">
          <h2 style="color:#fff;margin:0;">Nuevo mensaje de contacto</h2>
          <p style="color:#bbdefb;margin:5px 0 0;font-size:13px;">CycloNet Landing Page</p>
        </div>
        <div style="padding:24px;">
          <p><strong>Nombre:</strong> ${name}</p>
          <p><strong>Correo:</strong> ${email}</p>
          <p><strong>Asunto:</strong> ${subject}</p>
          <hr style="border:none;border-top:1px solid #e0e0e0;margin:16px 0;">
          <p><strong>Mensaje:</strong></p>
          <p style="background:#f5f5f5;padding:12px;border-radius:6px;">${message}</p>
        </div>
        <div style="background:#f5f5f5;padding:12px;text-align:center;font-size:12px;color:#888;">
          Enviado desde el formulario de contacto de cyclonet.com.co
        </div>
      </div>`;

    const success = await this.mailService.send(to, `${fromQuoter ? '[Cotización]' : '[Contacto Web]'} ${plainSubject}`, html);
    // Si el correo no sale, se responde con error: antes salía un 201 con
    // success:false y la landing de InOut mostraba «¡Mensaje enviado!» igual,
    // así que los mensajes se perdían sin que nadie se enterara. El motivo
    // queda en el log de MailService («Failed to send email to …»).
    if (!success) throw new ServiceUnavailableException('No pudimos enviar tu mensaje en este momento. Intenta de nuevo en unos minutos o escríbenos por WhatsApp.');
    this.logger.log(`Contact form email sent from ${email}`);
    return { success, message: 'Email sent successfully' };
  }

  /**
   * Postulación de «Trabaja con nosotros»: llega al buzón de selección con la
   * hoja de vida en PDF adjunta. Formulario público: se escapa todo y el
   * adjunto solo pasa si de verdad es un PDF (tipo y firma «%PDF-»).
   */
  async sendJobApplication(dto: JobApplicationDto, cv?: Express.Multer.File): Promise<{ success: boolean; attached: boolean; confirmationSent: boolean; message: string }> {
    if (cv) {
      const isPdf = cv.mimetype === 'application/pdf' && cv.buffer?.subarray(0, 5).toString('latin1') === '%PDF-';
      if (!isPdf) throw new BadRequestException('La hoja de vida debe ser un archivo PDF.');
      if (cv.size > CV_MAX_BYTES) throw new BadRequestException('La hoja de vida no puede pesar más de 5 MB.');
    }
    const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
    )[c]);
    const oneLine = (v: any) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
    const nombre = oneLine(dto.nombre), area = oneLine(dto.area);
    // Solo enlaces http(s) se vuelven clicables
    const enlace = /^https?:\/\/\S+$/i.test(dto.enlace || '') ? dto.enlace! : '';
    const row = (k: string, v: string) => `<tr><td style="padding:6px 12px 6px 0;color:#666;white-space:nowrap;">${k}</td><td style="padding:6px 0;"><strong>${v || '—'}</strong></td></tr>`;

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:20px;text-align:center;">
          <h2 style="color:#fff;margin:0;">Nueva postulación</h2>
          <p style="color:#bbdefb;margin:5px 0 0;font-size:13px;">Trabaja con nosotros · cyclonet.com.co</p>
        </div>
        <div style="padding:24px;">
          <table style="border-collapse:collapse;font-size:14px;">
            ${row('Nombre', esc(nombre))}
            ${row('Correo', `<a href="mailto:${esc(dto.correo)}">${esc(dto.correo)}</a>`)}
            ${row('Celular', esc(dto.celular))}
            ${row('Área', esc(area))}
            ${row('Experiencia', esc(dto.experiencia))}
            ${row('Ciudad', esc(dto.ciudad))}
            ${row('Enlace', enlace ? `<a href="${esc(enlace)}">${esc(enlace)}</a>` : '')}
            ${row('Hoja de vida', cv ? 'Adjunta en PDF' : 'No adjuntó PDF')}
          </table>
          <hr style="border:none;border-top:1px solid #e0e0e0;margin:16px 0;">
          <p><strong>Sobre la persona:</strong></p>
          <p style="background:#f5f5f5;padding:12px;border-radius:6px;">${esc(dto.sobre || '—').replace(/\n/g, '<br>')}</p>
        </div>
        <div style="background:#f5f5f5;padding:12px;text-align:center;font-size:12px;color:#888;">
          Enviado desde «Trabaja con nosotros» de cyclonet.com.co
        </div>
      </div>`;

    const filename = `HV ${nombre.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'postulante'}.pdf`;
    const success = await this.mailService.send(
      JOBS_INBOX,
      `[Trabaja con nosotros] ${area} · ${nombre}`.slice(0, 200),
      html,
      undefined,
      cv ? [{ filename, content: cv.buffer, contentType: 'application/pdf' }] : undefined,
    );
    // Confirmación al aspirante, solo si la postulación llegó al buzón
    const confirmationSent = success
      ? await this.mailService.send(dto.correo, 'Recibimos tu postulación · CycloNet S.A.S.', this.jobConfirmationHtml(nombre, area, !!cv))
      : false;
    if (success) this.logger.log(`Job application sent (${area}, PDF: ${!!cv}, confirmación: ${confirmationSent})`);
    return { success, attached: !!cv, confirmationSent, message: success ? 'Application sent' : 'Failed to send application' };
  }

  /** Correo al aspirante: confirma lo recibido. No reenvía la hoja de vida. */
  private jobConfirmationHtml(nombre: string, area: string, attached: boolean): string {
    const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
    )[c]);
    const firstName = nombre.split(' ')[0] || nombre;
    return `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">
        <div style="background:#ffffff;padding:18px 22px 14px;text-align:center;">
          <img src="${CYCLONET_LOGO_URL}" alt="CycloNet S.A.S." width="170" style="display:block;margin:0 auto;width:170px;max-width:60%;height:auto;border:0;">
        </div>
        <div style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:22px;text-align:center;">
          <h2 style="color:#fff;margin:0;">¡Gracias, ${esc(firstName)}!</h2>
          <p style="color:#bbdefb;margin:6px 0 0;font-size:13px;">Recibimos tu postulación</p>
        </div>
        <div style="padding:24px;color:#333;line-height:1.6;">
          <p>Hola ${esc(nombre)}, gracias por tu interés en trabajar con nosotros.</p>
          <p>Recibimos tu postulación para el área de <strong>${esc(area)}</strong>${attached ? ' junto con tu hoja de vida en PDF' : ''}. Nuestro equipo la revisará y, cuando se abra una vacante que encaje con tu perfil, te contactaremos por este correo o a tu celular.</p>
          <p>No necesitas enviarla de nuevo. Si quieres actualizar tus datos o tu hoja de vida, responde a este correo o vuelve a postularte en <a href="https://www.cyclonet.com.co/#trabaja" style="color:#0d47a1;">cyclonet.com.co</a>.</p>
          <p style="margin-top:20px;">Un saludo,<br><strong>Equipo CycloNet S.A.S.</strong></p>
        </div>
        <div style="background:#f5f5f5;padding:12px;text-align:center;font-size:12px;color:#888;">
          CycloNet S.A.S. · cyclonet.com.co<br>Si no enviaste esta postulación, puedes ignorar este correo.
        </div>
      </div>`;
  }

  /**
   * Solicitud del cotizador de la landing: el resumen llega al cliente y al
   * buzón comercial de CycloNet (no al de contacto general). Los datos vienen de
   * un formulario público, así que todo se escapa y el enlace solo se incluye si
   * apunta al cotizador de cyclonet.com.co.
   */
  async sendQuoteRequest(dto: QuoteRequestDto): Promise<{ success: boolean; clientSent: boolean; message: string }> {
    const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
    )[c]);
    const oneLine = (v: any, max: number) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
    const name = oneLine(dto.name, 120), firstName = name.split(' ')[0] || name;
    const title = oneLine(dto.title, 200), range = oneLine(dto.range, 60), ref = oneLine(dto.ref, 40);
    const summary = esc(String(dto.summary ?? '').slice(0, 12000)).replace(/\n/g, '<br>');
    const link = /^https:\/\/(www\.)?cyclonet\.com\.co\/cotizador\//.test(dto.link || '') ? dto.link! : null;

    const layout = (heading: string, intro: string, footer: string) => `
      <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;border:1px solid #e0e0e0;border-radius:10px;overflow:hidden;">
        <div style="background:#ffffff;padding:18px 22px 14px;text-align:center;">
          <img src="${CYCLONET_LOGO_URL}" alt="CycloNet S.A.S." width="170" style="display:block;margin:0 auto;width:170px;max-width:60%;height:auto;border:0;">
          <p style="margin:6px 0 0;font-size:12px;color:#5b6b86;letter-spacing:.04em;">CycloNet S.A.S. · cyclonet.com.co</p>
        </div>
        <div style="background:linear-gradient(135deg,#1a237e,#0d47a1);padding:22px;text-align:center;">
          <h2 style="color:#fff;margin:0;">${heading}</h2>
          <p style="color:#bbdefb;margin:6px 0 0;font-size:13px;">Ref. ${esc(ref)} · ${esc(title)}</p>
        </div>
        <div style="padding:24px;color:#333;line-height:1.55;">
          ${intro}
          <p style="font-size:20px;font-weight:bold;color:#0d47a1;margin:16px 0 4px;">${esc(range)}</p>
          <p style="margin:0 0 16px;color:#666;font-size:13px;">Inversión aproximada, antes de IVA</p>
          ${link ? `<p style="text-align:center;margin:20px 0;"><a href="${esc(link)}" style="background:#0d47a1;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;">Ver la cotización completa</a></p>` : ''}
          <div style="background:#f5f7fb;padding:14px 16px;border-radius:8px;font-size:13px;font-family:Consolas,Menlo,monospace;">${summary}</div>
        </div>
        <div style="background:#f5f5f5;padding:12px;text-align:center;font-size:12px;color:#888;">${footer}</div>
      </div>`;

    const internal = layout(
      'Nueva solicitud del cotizador',
      `<p><strong>Cliente:</strong> ${esc(name)} · <a href="mailto:${esc(dto.email)}">${esc(dto.email)}</a></p>`,
      'Enviado desde el cotizador de cyclonet.com.co',
    );
    const client = layout(
      `¡Gracias, ${esc(firstName)}!`,
      `<p>Recibimos tu solicitud. Este es el resumen de lo que armaste en nuestro cotizador; te escribimos en menos de un día hábil para agendar una reunión de 30 minutos, sin costo, donde afinamos el alcance y el precio final.</p>`,
      'CycloNet S.A.S. · cyclonet.com.co<br>Si no solicitaste esta cotización, puedes ignorar este correo.',
    );

    const success = await this.mailService.send(QUOTE_REQUEST_INBOX, `[Cotizador] ${ref}: ${title} · ${range}`, internal);
    const clientSent = success
      ? await this.mailService.send(dto.email, `Tu cotización ${ref} · CycloNet`, client)
      : false;
    if (success) this.logger.log(`Quote request ${ref} sent (client copy: ${clientSent})`);
    return { success, clientSent, message: success ? 'Quote request sent' : 'Failed to send quote request' };
  }

  private async sendContactConfirmation(name: string, email: string, subject: string, message: string): Promise<void> {
    const year = new Date().getFullYear().toString();
    try {
      await this.sendEmail({
        to: email,
        templateCode: 'CONTACT_CONFIRMATION',
        variables: { name, subject, message, year },
      });
    } catch {
      // Si la plantilla no existe aún, enviar un correo simple de confirmación
      await this.mailService.send(
        email,
        '¡Gracias por contactarnos! - CycloNet S.A.S.',
        `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:30px;">
          <h2 style="color:#1a237e;">¡Gracias por preferirnos, ${name}!</h2>
          <p>Hemos recibido tu mensaje y nuestro equipo te responderá en las próximas 24 a 48 horas hábiles.</p>
          <p>Atentamente,<br><strong>CycloNet S.A.S.</strong></p>
        </div>`,
      );
    }
  }
}
