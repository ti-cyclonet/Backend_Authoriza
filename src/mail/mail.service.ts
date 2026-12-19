import { Injectable, Logger, Optional } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import { PlatformCostsService } from '../platform-costs/platform-costs.service';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface MailUsageMeta {
  /** App del ecosistema que origina el correo (para repartir el costo de SES). */
  application?: string;
  tenantId?: string | null;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly mailer: MailerService,
    @Optional() private readonly platformCosts?: PlatformCostsService,
  ) {}

  /** replyTo: a quién le llegan las respuestas (si no, a la cuenta remitente). */
  async send(to: string, subject: string, html: string, meta?: MailUsageMeta, attachments?: MailAttachment[], replyTo?: string): Promise<boolean> {
    try {
      await this.mailer.sendMail({ to, subject, html, ...(attachments?.length ? { attachments } : {}), ...(replyTo ? { replyTo } : {}) });
      this.logger.log(`Email sent to ${to} — "${subject}"`);
      this.platformCosts?.track({
        application: meta?.application || 'Authoriza',
        tenantId: meta?.tenantId || null,
        platform: 'SES',
        metric: 'emails',
        quantity: 1,
      });
      return true;
    } catch (error) {
      this.logger.error(`Failed to send email to ${to}: ${error.message}`);
      return false;
    }
  }
}
