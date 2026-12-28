import { Injectable, NotFoundException, Logger, ConflictException, Optional, BadRequestException } from '@nestjs/common';
import { pesos, totalFactura } from '../notifications/plantillas-facturacion';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';
import { Invoice, InvoiceStatus } from './entities/invoice.entity';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { UpdateInvoiceDto } from './dto/update-invoice.dto';
import { InvoiceNumberingService } from './numbering/invoice-numbering.service';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { UserDependency } from '../user-dependencies/entities/user-dependency.entity';
import { User } from '../users/entities/user.entity';
import { GlobalParametersForInvoices } from '../global-parameters-invoices/entities/global-parameters-for-invoices.entity';
import { notificarFacturaAKiri } from './kiri-invoice-notifier';
import { duplicateMessage, normalizeReference } from './payment-reference';

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(
    @InjectRepository(Invoice)
    private invoiceRepository: Repository<Invoice>,
    @InjectRepository(UserDependency)
    private userDependencyRepository: Repository<UserDependency>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(GlobalParametersForInvoices)
    private globalParametersForInvoicesRepository: Repository<GlobalParametersForInvoices>,
    private entityCodeService: EntityCodeService,
    private notificationsService: NotificationsService,
    private cloudinaryService: CloudinaryService,
    @Optional() private invoiceNumbering?: InvoiceNumberingService,
  ) {}

  async create(createInvoiceDto: CreateInvoiceDto): Promise<Invoice> {
    if (createInvoiceDto.contractId) {
      const rows: { userId: string }[] = await this.invoiceRepository.manager.query(
        `SELECT "userId" FROM contract WHERE id = $1 AND "deletedAt" IS NULL`,
        [createInvoiceDto.contractId],
      );
      if (!rows?.length) throw new BadRequestException('El contrato de la factura no existe');
      if (rows[0].userId !== createInvoiceDto.userId) {
        throw new BadRequestException('El contrato de la factura es de otro usuario');
      }
    }
    const { code, numbering } = this.invoiceNumbering
      ? await this.invoiceNumbering.nextCode()
      : { code: await this.entityCodeService.generateCode('Invoice'), numbering: null };
    const invoice = this.invoiceRepository.create({ ...createInvoiceDto, code, numbering });
    return await this.invoiceRepository.save(invoice);
  }

  /**
   * Cuenta cuyas facturas se consultan. Quien tiene contrato propio paga las
   * suyas, aunque además sea cliente u operador de otros negocios. Solo quien no
   * tiene contrato usa su titular, y si depende de varios no se adivina: elegir
   * uno cualquiera le mostraría las facturas de otra empresa.
   */
  private async billingAccountId(tenantId: string): Promise<string> {
    const manager = this.invoiceRepository.manager;
    const own = await manager.query(`SELECT 1 FROM contract WHERE "userId" = $1 LIMIT 1`, [tenantId]);
    if (own.length) return tenantId;
    const principals = await this.userDependencyRepository.find({ where: { dependentUserId: tenantId, status: 'ACTIVE' } });
    return principals.length === 1 ? principals[0].principalUserId : tenantId;
  }

  async findAll(tenantId?: string): Promise<any[]> {
    const queryBuilder = this.invoiceRepository
      .createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.user', 'user')
      .leftJoinAndSelect('user.basicData', 'basicData')
      .leftJoinAndSelect('basicData.legalEntityData', 'legalEntityData')
      .leftJoinAndSelect('basicData.naturalPersonData', 'naturalPersonData')
      // Tipo de documento del cliente (NIT / CC…) para la factura de FactoNet
      .leftJoinAndSelect('basicData.documentType', 'documentType')
      .leftJoinAndSelect('invoice.contract', 'contract')
      .orderBy('invoice.createdAt', 'DESC');

    if (tenantId) {
      this.logger.log(`Finding invoices for tenantId: ${tenantId}`);
      
      const principalId = await this.billingAccountId(tenantId);

      queryBuilder.andWhere('invoice.userId = :principalId', { principalId });
    }

    const invoices = await queryBuilder.getMany();

    // Calculate dynamic late_fee_penalty for unpaid invoices
    const lateFeeConfig = await this.getLateFeeConfig();
    
    if (!lateFeeConfig) {
      return invoices;
    }

    return invoices.map(invoice => this.applyLateFee(invoice, lateFeeConfig));
  }

  /**
   * Gets the active late_fee_penalty configuration if it exists and showInDocs is true
   */
  private async getLateFeeConfig(): Promise<{ percentage: number; showInDocs: boolean } | null> {
    const today = new Date();
    
    const lateFeeParam = await this.globalParametersForInvoicesRepository
      .createQueryBuilder('gpfi')
      .leftJoinAndSelect('gpfi.globalParameterPeriod', 'gpp')
      .leftJoinAndSelect('gpp.globalParameter', 'gp')
      .leftJoinAndSelect('gpp.period', 'p')
      .where('gp.code = :code', { code: 'late_fee_penalty' })
      .andWhere('gpp.status = :status', { status: 'ACTIVE' })
      .andWhere('p.startDate <= :today', { today })
      .andWhere('p.endDate >= :today', { today })
      .getOne();

    if (!lateFeeParam) {
      return null;
    }

    return {
      percentage: parseFloat(lateFeeParam.globalParameterPeriod.value),
      showInDocs: lateFeeParam.showInDocs,
    };
  }

  /**
   * Calculates and applies late fee penalty to an invoice dynamically.
   * Late fee applies only if:
   * - Invoice status is NOT Paid
   * - More than 7 days have passed since the contract's payday of the invoice period
   * Formula: invoiceValue * (percentage/100) * overdueDays (days after grace period of 7)
   */
  private applyLateFee(invoice: Invoice, lateFeeConfig: { percentage: number; showInDocs: boolean }): any {
    const GRACE_PERIOD_DAYS = 7;

    // For paid or payment-reported invoices, use frozen values if available
    if (invoice.status === InvoiceStatus.PAID || invoice.status === InvoiceStatus.PAYMENT_REPORTED) {
      if (invoice.lateFeeAmount && invoice.lateFeeAmount > 0) {
        const globalParameters = { ...(invoice.globalParameters || {}) };
        const operationTypes = { ...(invoice.operationTypes || {}) };
        const percentages = { ...(invoice.percentages || {}) };
        globalParameters['late_fee_penalty'] = invoice.lateFeeAmount;
        operationTypes['late_fee_penalty'] = 'add';
        percentages['late_fee_penalty'] = invoice.lateFeePercentage || lateFeeConfig.percentage;
        return { ...invoice, globalParameters, operationTypes, percentages };
      }
      return invoice;
    }

    // Only apply penalty from NOTIFICATION2 onwards (PayDay+7)
    // UNCONFIRMED, ISSUED, NOTIFICATION1 don't incur late fee yet
    if (invoice.status === InvoiceStatus.UNCONFIRMED || 
        invoice.status === InvoiceStatus.ISSUED ||
        invoice.status === InvoiceStatus.NOTIFICATION1) {
      return invoice;
    }

    // Need the invoice's issue date to calculate the due date (1st of next month)
    const issueDate = invoice.issueDate ? new Date(invoice.issueDate + 'T12:00:00') : null;
    if (!issueDate) {
      return invoice;
    }

    // Due date = 1st of the month following the issue date
    const dueDate = new Date(issueDate.getFullYear(), issueDate.getMonth() + 1, 1);
    dueDate.setHours(0, 0, 0, 0);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Calculate days since due date
    const diffTime = today.getTime() - dueDate.getTime();
    const daysAfterDue = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    // Only apply if more than grace period days have passed after due date
    if (daysAfterDue <= GRACE_PERIOD_DAYS) {
      return invoice;
    }

    const overdueDays = daysAfterDue - GRACE_PERIOD_DAYS;
    const dailyPenalty = Number(invoice.value) * (lateFeeConfig.percentage / 100);
    const totalPenalty = Math.round(dailyPenalty * overdueDays * 100) / 100;

    // Merge into globalParameters, operationTypes, percentages
    const globalParameters = { ...(invoice.globalParameters || {}) };
    const operationTypes = { ...(invoice.operationTypes || {}) };
    const percentages = { ...(invoice.percentages || {}) };

    if (lateFeeConfig.showInDocs) {
      globalParameters['late_fee_penalty'] = totalPenalty;
      operationTypes['late_fee_penalty'] = 'add';
      percentages['late_fee_penalty'] = lateFeeConfig.percentage;
    }

    return {
      ...invoice,
      globalParameters,
      operationTypes,
      percentages,
    };
  }

  async findOne(id: number): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id },
      relations: ['user', 'contract']
    });
    
    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }
    
    return invoice;
  }

  /**
   * Returns a signed URL for the payment voucher that bypasses Cloudinary delivery restrictions.
   */
  async getVoucherSignedUrl(id: number) {
    const invoice = await this.findOne(id);
    
    if (!invoice.paymentVoucherUrl) {
      return { voucherUrl: null };
    }

    const signedUrl = this.cloudinaryService.generateSignedUrl(invoice.paymentVoucherUrl);
    return {
      voucherUrl: signedUrl,
      invoiceCode: invoice.code,
      paymentDate: invoice.paymentDate,
      paidAmount: invoice.paidAmount,
    };
  }

  /**
   * Facturas de una app para una cuenta (x-internal-key; hoy Kiri las muestra
   * con su propio diseño en Mi plan). Solo los datos de la factura, del plan y
   * el total ya calculado (mismo cálculo que FactoNet y los correos), con el
   * recargo por mora al día. Sin datos de facturación del cliente.
   */
  async findForApplication(tenantId: string, application: string, limit = 24): Promise<any[]> {
    const app = (application || '').toLowerCase();
    const invoices = await this.invoiceRepository
      .createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.contract', 'contract')
      .leftJoinAndSelect('contract.package', 'package')
      .where('invoice.userId = :tenantId', { tenantId })
      .andWhere('LOWER(package.targetApplication) = :app', { app })
      .orderBy('invoice.issueDate', 'DESC')
      .addOrderBy('invoice.id', 'DESC')
      .take(Math.min(Math.max(Number(limit) || 24, 1), 60))
      .getMany();

    const lateFeeConfig = await this.getLateFeeConfig();
    return invoices.map((raw) => {
      const inv: any = lateFeeConfig ? this.applyLateFee(raw, lateFeeConfig) : raw;
      const contract: any = raw.contract;
      const numbering: any = raw.numbering;
      return {
        id: raw.id,
        code: raw.code || `INV-${String(raw.id).padStart(6, '0')}`,
        status: raw.status,
        issueDate: raw.issueDate,
        expirationDate: raw.expirationDate,
        paymentDate: raw.paymentDate ?? null,
        periodStart: raw.periodStart ?? null,
        periodEnd: raw.periodEnd ?? null,
        concept: raw.concept ?? null,
        value: Number(raw.value) || 0,
        total: totalFactura(inv),
        paidAmount: raw.paidAmount != null ? Number(raw.paidAmount) : null,
        charges: Object.entries(inv.globalParameters || {}).map(([code, amount]) => ({
          code,
          amount: Number(amount) || 0,
          operation: inv.operationTypes?.[code] === 'subtract' ? 'subtract' : 'add',
          percentage: inv.percentages?.[code] != null ? Number(inv.percentages[code]) : null,
        })),
        addons: (raw.addonCharges || []).map((a) => ({ label: a.label, amount: Number(a.amount) || 0 })),
        taxTreatment: raw.taxTreatment ?? null,
        taxNote: (raw as any).taxNote ?? null,
        // Con resolución DIAN es factura de venta; si no, cuenta de cobro
        documentKind: numbering?.resolutionNumber ? 'factura' : 'cuenta_cobro',
        resolution: numbering?.resolutionNumber
          ? { number: numbering.resolutionNumber, date: numbering.resolutionDate ?? null, from: numbering.rangeFrom ?? null, to: numbering.rangeTo ?? null, prefix: numbering.prefix ?? null }
          : null,
        plan: contract ? {
          name: contract.package?.name ?? null,
          mode: contract.mode ?? null,
          annualValue: Number(contract.value) || 0,
          contractCode: contract.code ?? null,
        } : null,
      };
    });
  }

  async findByUser(userId: string): Promise<Invoice[]> {
    return await this.invoiceRepository.find({
      where: { userId },
      relations: ['user', 'contract'],
      order: { createdAt: 'DESC' }
    });
  }

  async findByContract(contractId: string): Promise<Invoice[]> {
    return await this.invoiceRepository.find({
      where: { contractId },
      relations: ['user', 'contract'],
      order: { createdAt: 'DESC' }
    });
  }

  async update(id: number, updateInvoiceDto: UpdateInvoiceDto): Promise<Invoice> {
    await this.invoiceRepository.update(id, updateInvoiceDto);
    return await this.findOne(id);
  }

  /**
   * Otra factura cuyo pago se reportó con la misma referencia de soporte
   * (escrita igual o distinto: "Ref. M-8721 4093" = "m87214093"). Los pagos
   * rechazados no cuentan: al rechazar se borra la referencia.
   */
  async findReferenceUse(invoiceId: number, raw: unknown): Promise<{ invoiceId: number; message: string } | null> {
    const ref = normalizeReference(raw);
    if (!ref) return null;
    // Candidatas por SQL (terminan igual) y comparación exacta aquí, con las mismas reglas
    const rows: Array<{ id: number; code: string | null; paymentDate: Date | null; paymentReference: string }> =
      await this.invoiceRepository
        .createQueryBuilder('i')
        .select(['i.id AS id', 'i.code AS code', 'i.paymentDate AS "paymentDate"', 'i.paymentReference AS "paymentReference"'])
        .where('i.paymentReference IS NOT NULL')
        .andWhere('i.id <> :invoiceId', { invoiceId })
        .andWhere(`regexp_replace(upper(i.paymentReference), '[^A-Z0-9]', '', 'g') LIKE :tail`, { tail: `%${ref}` })
        .getRawMany();
    const hit = rows.find((r) => normalizeReference(r.paymentReference) === ref);
    if (!hit) return null;
    return { invoiceId: hit.id, message: duplicateMessage(ref, hit.code || `INV-${hit.id}`, hit.paymentDate) };
  }

  /** 409 REFERENCE_USED si el soporte ya se usó en el pago de otra factura. */
  async assertReferenceUnused(invoiceId: number, raw: unknown): Promise<void> {
    const use = await this.findReferenceUse(invoiceId, raw);
    if (use) {
      this.logger.warn(`Referencia de pago repetida en la factura ${invoiceId} (ya usada en la factura ${use.invoiceId})`);
      throw new ConflictException({ error: 'REFERENCE_USED', reference: normalizeReference(raw), message: use.message });
    }
  }

  /**
   * Register a payment for an invoice.
   * Freezes the late fee penalty at the moment of payment and marks invoice as Paid.
   */
  async registerPayment(id: number, paymentDate: string, paidAmount: number, paymentVoucherUrl?: string, paymentReference?: string): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id },
      relations: ['user', 'contract'],
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }
    // Un mismo soporte no se usa en dos facturas
    await this.assertReferenceUnused(id, paymentReference);

    // Calculate and freeze the late fee at this moment
    const lateFeeConfig = await this.getLateFeeConfig();
    let lateFeeAmount = 0;
    let lateFeeDays = 0;
    let lateFeePercentage = 0;

    if (lateFeeConfig && invoice.status !== InvoiceStatus.PAID) {
      const GRACE_PERIOD_DAYS = 7;
      const payDateMoment = new Date(paymentDate);
      payDateMoment.setHours(0, 0, 0, 0);

      // Due date is the 1st of the month following the issue date
      const issueDate = invoice.issueDate ? new Date(invoice.issueDate + 'T12:00:00') : null;
      if (issueDate) {
        const dueDate = new Date(issueDate.getFullYear(), issueDate.getMonth() + 1, 1);
        dueDate.setHours(0, 0, 0, 0);

        const diffTime = payDateMoment.getTime() - dueDate.getTime();
        const daysAfterDue = Math.floor(diffTime / (1000 * 60 * 60 * 24));

        if (daysAfterDue > GRACE_PERIOD_DAYS) {
          lateFeeDays = daysAfterDue - GRACE_PERIOD_DAYS;
          const dailyPenalty = Number(invoice.value) * (lateFeeConfig.percentage / 100);
          lateFeeAmount = Math.round(dailyPenalty * lateFeeDays * 100) / 100;
          lateFeePercentage = lateFeeConfig.percentage;
        }
      }
    }

    // Persist the frozen late fee and payment data
    const globalParameters = { ...(invoice.globalParameters || {}) };
    const operationTypes = { ...(invoice.operationTypes || {}) };
    const percentages = { ...(invoice.percentages || {}) };

    if (lateFeeAmount > 0) {
      globalParameters['late_fee_penalty'] = lateFeeAmount;
      operationTypes['late_fee_penalty'] = 'add';
      percentages['late_fee_penalty'] = lateFeePercentage;
    } else {
      // Ensure no stale late fee from previous attempts
      delete globalParameters['late_fee_penalty'];
      delete operationTypes['late_fee_penalty'];
      delete percentages['late_fee_penalty'];
    }

    await this.invoiceRepository.update(id, {
      status: InvoiceStatus.PAYMENT_REPORTED,
      paymentDate: new Date(paymentDate),
      paidAmount,
      lateFeeAmount: lateFeeAmount || null,
      lateFeeDays: lateFeeDays || null,
      lateFeePercentage: lateFeePercentage || null,
      paymentVoucherUrl: paymentVoucherUrl || null,
      paymentReference: paymentReference?.trim() || null,
      rejectionReason: null,
      globalParameters,
      operationTypes,
      percentages,
    });

    this.logger.log(`Payment reported for invoice ${id}: paid=${paidAmount}, lateFee=${lateFeeAmount}, days=${lateFeeDays}, voucher=${paymentVoucherUrl ? 'yes' : 'no'} — pending admin verification`);

    return await this.findOne(id);
  }

  /**
   * Admin confirms (approves) a reported payment → status becomes Paid.
   */
  async confirmPayment(id: number): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }

    this.logger.log(`confirmPayment: Invoice ${id} current status = "${invoice.status}"`);

    if ((invoice.status as string) !== 'Payment Reported') {
      // 409 con mensaje claro (antes new Error → 500 genérico)
      throw new ConflictException(`La factura no tiene un pago reportado por verificar (estado actual: ${invoice.status}).`);
    }

    await this.invoiceRepository.update(id, {
      status: InvoiceStatus.PAID,
    });

    this.logger.log(`Payment confirmed (approved) for invoice ${id}`);
    this.sendPaymentConfirmedNotification(id).catch(err =>
      this.logger.warn(`Failed to send payment confirmed notification: ${err.message}`)
    );
    const pagada = await this.findOne(id);
    notificarFacturaAKiri(pagada, 'pagada');
    return pagada;
  }

  /**
   * Admin rejects a reported payment → status reverts to Issued.
   * Clears payment data so the client can re-submit.
   * Sends email notification to the client.
   */
  async rejectPayment(id: number, reason?: string): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id },
      relations: ['user'],
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }

    if (invoice.status !== InvoiceStatus.PAYMENT_REPORTED) {
      // 409 con mensaje claro (antes new Error → 500 genérico)
      throw new ConflictException(`La factura no tiene un pago reportado por verificar (estado actual: ${invoice.status}).`);
    }

    // Clear late_fee_penalty from globalParameters if it was set
    const invoice_data = await this.invoiceRepository.findOne({ where: { id } });
    const cleanedGlobalParams = { ...(invoice_data.globalParameters || {}) };
    const cleanedOperationTypes = { ...(invoice_data.operationTypes || {}) };
    const cleanedPercentages = { ...(invoice_data.percentages || {}) };
    delete cleanedGlobalParams['late_fee_penalty'];
    delete cleanedOperationTypes['late_fee_penalty'];
    delete cleanedPercentages['late_fee_penalty'];

    await this.invoiceRepository.update(id, {
      status: InvoiceStatus.ISSUED,
      paymentDate: null,
      paidAmount: null,
      lateFeeAmount: null,
      lateFeeDays: null,
      lateFeePercentage: null,
      paymentVoucherUrl: null,
      // El soporte rechazado queda libre para reportarlo de nuevo
      paymentReference: null,
      rejectionReason: reason || 'Payment proof rejected by administrator',
      globalParameters: cleanedGlobalParams,
      operationTypes: cleanedOperationTypes,
      percentages: cleanedPercentages,
    });

    this.logger.log(`Payment rejected for invoice ${id}. Reason: ${reason || 'Not specified'}`);

    // Notify client about the rejection
    this.sendPaymentRejectedNotification(invoice, reason).catch(err =>
      this.logger.warn(`Failed to send payment rejected notification: ${err.message}`)
    );

    const rechazada = await this.findOne(id);
    notificarFacturaAKiri(rechazada, 'pago_rechazado');
    return rechazada;
  }

  /** Avisa al cliente que su pago quedó confirmado (por el administrador o por la pasarela). */
  private async sendPaymentConfirmedNotification(id: number): Promise<void> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id },
      relations: ['user', 'user.basicData', 'user.basicData.legalEntityData', 'user.basicData.naturalPersonData'],
    });
    const clientEmail = invoice?.user?.strUserName;
    if (!clientEmail) return;
    const clientName = invoice.user?.basicData?.legalEntityData?.businessName
      || invoice.user?.basicData?.naturalPersonData?.firstName
      || clientEmail;
    await this.notificationsService.sendByTemplate('PAYMENT_CONFIRMED', clientEmail, {
      customerName: clientName,
      invoiceCode: invoice.code || `INV-${invoice.id}`,
      amount: pesos(invoice.paidAmount ?? totalFactura(invoice)),
      factonetUrl: process.env.FACTONET_LOGIN_URL || 'http://localhost:4202/login',
      year: new Date().getFullYear().toString(),
    });
  }

  private async sendPaymentRejectedNotification(invoice: Invoice, reason?: string): Promise<void> {
    const factonetUrl = process.env.FACTONET_LOGIN_URL || 'http://localhost:4202/login';
    const year = new Date().getFullYear().toString();
    const invoiceCode = invoice.code || `INV-${invoice.id}`;
    const clientEmail = invoice.user?.strUserName;
    const clientName = invoice.user?.basicData?.legalEntityData?.businessName
      || invoice.user?.basicData?.naturalPersonData?.firstName
      || clientEmail;

    if (clientEmail) {
      try {
        await this.notificationsService.sendByTemplate('PAYMENT_REJECTED', clientEmail, {
          customerName: clientName || 'Cliente',
          invoiceCode,
          reason: reason || 'Sin motivo indicado',
          factonetUrl,
          year,
        });
        this.logger.log(`Payment rejected notification sent to ${clientEmail} for invoice ${invoiceCode}`);
      } catch (err) {
        this.logger.warn(`Failed to send payment rejected notification to ${clientEmail}: ${err.message}`);
      }
    }
  }

  async updateStatus(id: number, status: string): Promise<Invoice> {
    const invoice = await this.findOne(id);
    const previousStatus = invoice.status;
    // Una factura pagada queda cerrada: su pago ya se confirmó (y se contabilizó).
    // Si el pago estaba mal, se rechaza el pago, no se cambia el estado a mano.
    if (previousStatus === InvoiceStatus.PAID && status !== InvoiceStatus.PAID) {
      throw new BadRequestException('La factura ya está pagada: su estado no se puede cambiar.');
    }
    await this.invoiceRepository.update(id, { status: status as InvoiceStatus });
    
    // Send notification when invoice changes from Unconfirmed to Issued
    if (previousStatus === InvoiceStatus.UNCONFIRMED && status === InvoiceStatus.ISSUED) {
      this.sendInvoiceIssuedNotification(invoice).catch(err => 
        this.logger.warn(`Failed to send invoice issued notification: ${err.message}`)
      );
    }

    const actualizada = await this.findOne(id);
    // Factura de un plan de Kiri ya pendiente por pagar: avisar también en Kiri
    if (previousStatus === InvoiceStatus.UNCONFIRMED && status === InvoiceStatus.ISSUED) {
      notificarFacturaAKiri(actualizada, 'emitida');
    }
    return actualizada;
  }

  private async sendInvoiceIssuedNotification(invoice: Invoice): Promise<void> {
    const factonetUrl = process.env.FACTONET_LOGIN_URL || 'http://localhost:4202/login';
    const year = new Date().getFullYear().toString();
    const invoiceCode = invoice.code || `INV-${invoice.id}`;

    // Get principal user (contract owner)
    const principalEmail = invoice.user?.strUserName;
    const principalName = invoice.user?.basicData?.legalEntityData?.businessName 
      || invoice.user?.basicData?.naturalPersonData?.firstName 
      || principalEmail;

    // Send to principal
    if (principalEmail) {
      try {
        await this.notificationsService.sendByTemplate('INVOICE_ISSUED', principalEmail, {
          customerName: principalName || 'Cliente',
          invoiceCode,
          factonetUrl,
          year,
        });
      } catch (err) {
        this.logger.warn(`Failed to send invoice notification to principal: ${err.message}`);
      }
    }

    // Además del titular, solo los dependientes firmantes autorizados reciben la
    // factura: los demás (operadores, meseros, etc.) no gestionan la facturación.
    if (invoice.user?.id) {
      const dependencies = await this.userDependencyRepository.find({
        where: { principalUserId: invoice.user.id, status: 'ACTIVE', isAuthorizedSigner: true },
      });

      for (const dep of dependencies) {
        const depUser = await this.userRepository.findOne({
          where: { id: dep.dependentUserId },
          relations: ['basicData', 'basicData.legalEntityData', 'basicData.naturalPersonData'],
        });
        if (depUser?.strUserName) {
          const depName = depUser.basicData?.legalEntityData?.businessName
            || depUser.basicData?.naturalPersonData?.firstName
            || depUser.strUserName;
          try {
            await this.notificationsService.sendByTemplate('INVOICE_ISSUED', depUser.strUserName, {
              customerName: depName,
              invoiceCode,
              factonetUrl,
              year,
            });
          } catch (err) {
            this.logger.warn(`Failed to send invoice notification to dependent: ${err.message}`);
          }
        }
      }
    }

    // El emisor también se entera: el principal de CycloNet y los demás
    // administradores de FactoNet (rol adminFactonet activo).
    const admins = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin('user_roles', 'ur', 'ur."userId" = user.id')
      .innerJoin('rol', 'r', 'r.id = ur."roleId"')
      .leftJoinAndSelect('user.basicData', 'basicData')
      .leftJoinAndSelect('basicData.legalEntityData', 'legalEntityData')
      .leftJoinAndSelect('basicData.naturalPersonData', 'naturalPersonData')
      .where('r."strName" = :roleName', { roleName: 'adminFactonet' })
      .andWhere('ur.status = :status', { status: 'ACTIVE' })
      .getMany();
    const avisados = new Set<string>();
    for (const admin of admins) {
      const email = admin.strUserName;
      if (!email || avisados.has(email)) continue;
      avisados.add(email);
      try {
        await this.notificationsService.sendByTemplate('INVOICE_ISSUED_ADMIN', email, {
          customerName: admin.basicData?.legalEntityData?.businessName
            || admin.basicData?.naturalPersonData?.firstName
            || email,
          clientName: principalName || 'Cliente',
          clientEmail: principalEmail || 'N/A',
          invoiceCode,
          amount: pesos(totalFactura(invoice)),
          factonetUrl,
          year,
        });
      } catch (err) {
        this.logger.warn(`Failed to send invoice notification to FactoNet admin ${email}: ${err.message}`);
      }
    }
  }

  async checkInvoicesInPeriod(startDate: string, endDate: string): Promise<{ hasInvoices: boolean; count: number }> {
    const count = await this.invoiceRepository.count({
      where: {
        issueDate: Between(new Date(startDate), new Date(endDate))
      }
    });
    
    return {
      hasInvoices: count > 0,
      count
    };
  }

  async getProfitReport(startDate: string, endDate: string, contractId?: string) {
    const query = this.invoiceRepository
      .createQueryBuilder('invoice')
      .where('invoice.issueDate BETWEEN :startDate AND :endDate', { startDate, endDate })
      .andWhere('invoice.status != :status', { status: InvoiceStatus.UNCONFIRMED });
    
    if (contractId) {
      query.andWhere('invoice.contractId = :contractId', { contractId });
    }

    const invoices = await query.getMany();
    
    return {
      totalInvoiced: invoices.reduce((sum, inv) => sum + Number(inv.value), 0),
      totalProfit: invoices.reduce((sum, inv) => {
        const profitMargin = inv.globalParameters?.profit_margin || 0;
        return sum + Number(profitMargin);
      }, 0),
      invoiceCount: invoices.length,
      details: invoices.map(inv => ({
        code: inv.code,
        issueDate: inv.issueDate,
        value: Number(inv.value),
        profitMargin: inv.globalParameters?.profit_margin || 0,
        profitPercentage: inv.percentages?.profit_margin || 0
      }))
    };
  }

  async remove(id: number): Promise<void> {
    const result = await this.invoiceRepository.delete(id);
    if (result.affected === 0) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }
  }
}