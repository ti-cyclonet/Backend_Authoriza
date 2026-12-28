import { Injectable, Logger, Optional } from '@nestjs/common';
import { ContractAddon } from '../einvoicing/entities/contract-addon.entity';
import { EinvoiceDocument } from '../einvoicing/entities/einvoice-document.entity';
import { AddonCharge, addonCharges } from '../einvoicing/addon-plans';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Invoice, InvoiceStatus } from './entities/invoice.entity';
import { Contract } from '../contract/entities/contract.entity';
import { ContractStatus } from '../contract/enums/contract-status.enum';
import { PaymentMode } from '../contract/enums/payment-mode.enum';
import { GlobalParametersPeriods } from '../global-parameters-periods/entities/global-parameters-periods.entity';
import { GlobalParametersForInvoices } from '../global-parameters-invoices/entities/global-parameters-for-invoices.entity';
import { aplicarTratamientoIva, normalizarTratamiento } from './tax-treatment';
import { InvoiceNumberingService } from './numbering/invoice-numbering.service';
import { InvoicesService } from './invoices.service';
import { INVOICE_DAYS_BEFORE, PaymentInstallment, addDays, dueInstallments, hasPaymentPlan, installmentConcept, installmentPeriod, monthsCovered, toLocalDate } from '../contract/payment-plan';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';

@Injectable()
export class InvoiceGeneratorService {
  private readonly logger = new Logger(InvoiceGeneratorService.name);

  constructor(
    @InjectRepository(Invoice)
    private invoiceRepository: Repository<Invoice>,
    @InjectRepository(Contract)
    private contractRepository: Repository<Contract>,
    @InjectRepository(GlobalParametersPeriods)
    private globalParametersPeriodsRepository: Repository<GlobalParametersPeriods>,
    @InjectRepository(GlobalParametersForInvoices)
    private globalParametersForInvoicesRepository: Repository<GlobalParametersForInvoices>,
    private entityCodeService: EntityCodeService,
    // Opcional para que los tests que arman el servicio a mano sigan igual
    @Optional() private invoiceNumbering?: InvoiceNumberingService,
    @Optional() private invoicesService?: InvoicesService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async generateInvoices(): Promise<void> {
    this.logger.log('Starting invoice generation process...');
    
    const activeContracts = await this.contractRepository.find({
      where: { status: ContractStatus.ACTIVE },
      relations: ['user', 'package']
    });

    for (const contract of activeContracts) {
      // Solo generar facturas para paquetes facturables
      if (contract.package && contract.package.isBillable === false) {
        this.logger.log(`Skipping contract ${contract.id}: package "${contract.package.name}" is not billable`);
        continue;
      }

      // Un contrato con problemas no deja sin factura a los demás
      try {
        await this.processContract(contract);
      } catch (err) {
        this.logger.error(`Could not generate invoice for contract ${contract.id}: ${err.message}`);
      }
    }

    this.logger.log('Invoice generation process completed');
  }

  private async processContract(contract: Contract): Promise<void> {
    const today = new Date();
    if (hasPaymentPlan(contract)) {
      await this.generateDueInstallments(contract, today);
      return;
    }
    const shouldGenerate = await this.shouldGenerateInvoice(contract, today);

    if (shouldGenerate) {
      await this.createInvoiceForContract(contract, today);
    }
  }

  /**
   * Contrato con plan de pagos: factura las cuotas que ya tocan (5 días antes
   * de su fecha) y que no tengan factura. Si se activó tarde, se pone al día.
   * Salen emitidas (con su correo) sin confirmación: fechas y valores ya están
   * pactados en el contrato. Las demás facturas sí esperan la confirmación.
   */
  async generateDueInstallments(contract: Contract, today = new Date()): Promise<Invoice[]> {
    const previas = await this.invoiceRepository.find({ where: { contractId: contract.id } });
    const invoiced = previas.map((i) => i.installmentNumber).filter((n): n is number => n != null);
    const out: Invoice[] = [];
    for (const cuota of dueInstallments(contract.paymentPlan!, today, invoiced)) {
      out.push(await this.issueInstallment(await this.createInvoiceForContract(contract, today, cuota)));
    }
    return out;
  }

  /** Si no se puede emitir, la factura queda «Sin confirmar» para emitirla a mano. */
  private async issueInstallment(invoice: Invoice): Promise<Invoice> {
    if (!this.invoicesService || invoice.status !== InvoiceStatus.UNCONFIRMED) return invoice;
    try {
      return await this.invoicesService.updateStatus(invoice.id, InvoiceStatus.ISSUED);
    } catch (error) {
      this.logger.error(`Installment invoice ${invoice.code} was created but could not be issued: ${error.message}`);
      return invoice;
    }
  }

  private async shouldGenerateInvoice(contract: Contract, currentDate: Date): Promise<boolean> {
    const { periodStart, periodEnd } = this.calculatePeriod(contract, currentDate);
    
    // Verificar si ya existe una factura para este período
    const existingInvoice = await this.invoiceRepository.findOne({
      where: {
        contractId: contract.id,
        periodStart,
        periodEnd
      }
    });

    return !existingInvoice && this.isGenerationDay(contract, currentDate);
  }

  private isGenerationDay(contract: Contract, currentDate: Date): boolean {
    const DAYS_BEFORE = 5; // Generate invoice 5 days before payday

    switch (contract.mode) {
      case PaymentMode.MONTHLY:
        const payday = contract.payday || 1;
        // Calculate the target generation day (5 days before payday)
        let generationDay = payday - DAYS_BEFORE;
        if (generationDay <= 0) {
          // Wraps to previous month (e.g., payday=3, generation day = 28/29 of prev month)
          const lastDayPrevMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 0).getDate();
          generationDay = lastDayPrevMonth + generationDay;
        }
        return currentDate.getDate() === generationDay;
      
      case PaymentMode.SEMIANNUAL:
        // Las columnas date llegan como texto: hay que pasarlas a fecha
        const startSemi = toLocalDate(contract.startDate);
        const startMonthSemi = startSemi.getMonth();
        const currentMonthSemi = currentDate.getMonth();
        const payDaySemi = startSemi.getDate();
        // Check if we're in the right month and 5 days before
        if ((currentMonthSemi - startMonthSemi + 12) % 6 === 0) {
          let genDaySemi = payDaySemi - DAYS_BEFORE;
          if (genDaySemi <= 0) {
            const lastDay = new Date(currentDate.getFullYear(), currentDate.getMonth(), 0).getDate();
            genDaySemi = lastDay + genDaySemi;
            // Would need to check previous month — for simplicity, check same month
            return false;
          }
          return currentDate.getDate() === genDaySemi;
        }
        return false;
      
      case PaymentMode.ANNUAL:
        const startAnnual = toLocalDate(contract.startDate);
        const payMonthAnnual = startAnnual.getMonth();
        const payDayAnnual = startAnnual.getDate();
        // Calculate the date 5 days before annual payday
        const annualPayDate = new Date(currentDate.getFullYear(), payMonthAnnual, payDayAnnual);
        const annualGenDate = new Date(annualPayDate);
        annualGenDate.setDate(annualGenDate.getDate() - DAYS_BEFORE);
        return currentDate.getMonth() === annualGenDate.getMonth() && 
               currentDate.getDate() === annualGenDate.getDate();
      
      default:
        return false;
    }
  }

  private calculatePeriod(contract: Contract, currentDate: Date): { periodStart: Date; periodEnd: Date } {
    const periodStart = new Date(currentDate);
    const periodEnd = new Date(currentDate);

    switch (contract.mode) {
      case PaymentMode.MONTHLY:
        periodStart.setDate(1);
        periodEnd.setMonth(periodEnd.getMonth() + 1, 0);
        break;
      
      case PaymentMode.SEMIANNUAL:
        const startMonth = Math.floor(currentDate.getMonth() / 6) * 6;
        periodStart.setMonth(startMonth, 1);
        periodEnd.setMonth(startMonth + 6, 0);
        break;
      
      case PaymentMode.ANNUAL:
        periodStart.setMonth(0, 1);
        periodEnd.setMonth(12, 0);
        break;
    }

    // Normalize to midnight to avoid timezone/time comparison issues with date columns
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setHours(0, 0, 0, 0);

    return { periodStart, periodEnd };
  }

  /** Lo que suman los complementos ACTIVOS del contrato a esta factura (ver addon-plans.ts). */
  private async addonChargesFor(contract: Contract, currentDate: Date, monthsOverride?: number): Promise<AddonCharge[]> {
    const m = this.invoiceRepository.manager;
    if (!m) return [];
    const activos = await m.find(ContractAddon, { where: { contractId: contract.id, status: 'ACTIVO' } }).catch(() => []);
    if (!activos.length) return [];
    // Documentos del mes anterior (hora de Bogotá); los rechazados no cuentan
    const local = new Date(currentDate.getTime() - 5 * 3600_000);
    const from = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1, 5));
    const to = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1, 5));
    const months = monthsOverride ?? (contract.mode === PaymentMode.ANNUAL ? 12 : contract.mode === PaymentMode.SEMIANNUAL ? 6 : 1);
    const out: AddonCharge[] = [];
    for (const a of activos) {
      const used = await m.createQueryBuilder(EinvoiceDocument, 'd')
        .where('d.tenantId = :t AND d.status <> :rej AND d.createdAt >= :from AND d.createdAt < :to', { t: a.tenantId, rej: 'RECHAZADO', from, to })
        .getCount();
      out.push(...addonCharges(a, { months, unitsUsedLastMonth: used }));
    }
    return out;
  }

  private async createInvoiceForContract(contract: Contract, currentDate: Date, cuota?: PaymentInstallment): Promise<Invoice> {
    let { periodStart, periodEnd } = this.calculatePeriod(contract, currentDate);
    const issueDate = this.calculateIssueDate(contract, currentDate);
    
    // Due date = PayDay + 7 days (grace period)
    const payday = contract.payday || 1;
    const expirationDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), payday);
    // If payday already passed this month, use next month's payday
    if (expirationDate < currentDate) {
      expirationDate.setMonth(expirationDate.getMonth() + 1);
    }
    expirationDate.setDate(expirationDate.getDate() + 7);

    // Cuota del plan de pagos: valor y fecha pactados, sin prorrateo. Si la
    // factura sale tarde (contrato activado después), se dan los mismos 5 días.
    let dueDate: Date | null = null;
    if (cuota) {
      const pactada = toLocalDate(cuota.dueDate);
      const minima = addDays(currentDate, INVOICE_DAYS_BEFORE);
      dueDate = pactada > minima ? pactada : minima;
      expirationDate.setTime(addDays(dueDate, 7).getTime());
      const periodo = installmentPeriod(contract.paymentPlan!, cuota.number, contract.endDate);
      periodStart = periodo.start;
      periodEnd = periodo.end;
    }

    let { calculatedValue, globalParams } = await this.calculateInvoiceValueWithParams(contract, periodStart, periodEnd);

    // Pro-rata: If this is the first invoice and contract started mid-period,
    // adjust the value proportionally and set periodStart to contract startDate
    if (cuota) calculatedValue = cuota.amount;
    const contractStart = new Date(contract.startDate);
    contractStart.setHours(0, 0, 0, 0);
    const periodStartNorm = new Date(periodStart);
    periodStartNorm.setHours(0, 0, 0, 0);
    const periodEndNorm = new Date(periodEnd);
    periodEndNorm.setHours(0, 0, 0, 0);

    if (!cuota && contractStart > periodStartNorm && contractStart <= periodEndNorm) {
      // Adjust periodStart to contract start date
      periodStart = contractStart;

      const totalDaysInPeriod = Math.ceil((periodEndNorm.getTime() - periodStartNorm.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      const coveredDays = Math.ceil((periodEndNorm.getTime() - contractStart.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      const proRataFactor = coveredDays / totalDaysInPeriod;
      const originalValue = calculatedValue;
      calculatedValue = Math.round(calculatedValue * proRataFactor * 100) / 100;
      this.logger.log(`Pro-rata applied: ${coveredDays}/${totalDaysInPeriod} days = factor ${proRataFactor.toFixed(4)}. Value: ${originalValue} → ${calculatedValue}. Period: ${periodStart.toISOString()} - ${periodEnd.toISOString()}`);
    }

    // Descuento de la PRIMERA factura (Kiri: invitado por un amigo, 50% PLUS /
    // 30% PRO el primer mes). Solo si el contrato aún no tiene facturas, y se
    // borra al aplicarse para que nunca se repita.
    // Los descuentos y meses gratis son del cobro mensual: un plan pactado ya trae su precio.
    const descuentoPct = cuota ? 0 : Number(contract.firstInvoiceDiscountPct ?? 0);
    if (descuentoPct > 0 && descuentoPct <= 100) {
      const previas = await this.invoiceRepository.count({ where: { contractId: contract.id } });
      if (previas === 0) {
        const antes = calculatedValue;
        calculatedValue = Math.round(calculatedValue * (1 - descuentoPct / 100) * 100) / 100;
        this.logger.log(`First-invoice discount ${descuentoPct}% on contract ${contract.id}: ${antes} → ${calculatedValue}`);
      }
      await this.contractRepository.update(contract.id, { firstInvoiceDiscountPct: null });
    }

    // Meses gratis ganados (Kiri: premios por invitar amigos). Una factura
    // mensual usa 1, la semestral hasta 6 y la anual hasta 12; el resto queda
    // para las siguientes. Si cubren toda la factura, sale en $0 ya pagada.
    const credito = cuota ? 0 : Number(contract.freeMonthsCredit ?? 0);
    let cubiertaPorCredito = false;
    if (credito > 0 && calculatedValue > 0) {
      const mesesDeLaFactura = contract.mode === PaymentMode.ANNUAL ? 12 : contract.mode === PaymentMode.SEMIANNUAL ? 6 : 1;
      const usados = Math.min(credito, mesesDeLaFactura);
      const antes = calculatedValue;
      calculatedValue = Math.round(calculatedValue * (1 - usados / mesesDeLaFactura) * 100) / 100;
      cubiertaPorCredito = calculatedValue <= 0;
      await this.contractRepository.update(contract.id, { freeMonthsCredit: credito - usados });
      this.logger.log(`Free months credit ${usados}/${mesesDeLaFactura} on contract ${contract.id}: ${antes} → ${calculatedValue} (quedan ${credito - usados})`);
    }

    // Descuento de la próxima factura (Kiri: 10% por amigo activo, hasta 50%).
    // Es sobre UN mes del plan: en una factura semestral o anual se descuenta
    // la parte de un mes. Si los meses gratis ya la dejaron en $0, se guarda
    // para la siguiente.
    const proximaPct = cuota ? 0 : Math.min(100, Number(contract.nextInvoiceDiscountPct ?? 0));
    if (proximaPct > 0 && calculatedValue > 0) {
      const mesesDeLaFactura = contract.mode === PaymentMode.ANNUAL ? 12 : contract.mode === PaymentMode.SEMIANNUAL ? 6 : 1;
      const antes = calculatedValue;
      calculatedValue = Math.max(0, Math.round((calculatedValue - (calculatedValue / mesesDeLaFactura) * (proximaPct / 100)) * 100) / 100);
      cubiertaPorCredito = calculatedValue <= 0;
      await this.contractRepository.update(contract.id, { nextInvoiceDiscountPct: null });
      this.logger.log(`Next-invoice discount ${proximaPct}% (of one month) on contract ${contract.id}: ${antes} → ${calculatedValue}`);
    }

    // Complementos del contrato (p. ej. facturación electrónica): valor mensual
    // y documentos por encima de los incluidos el mes anterior. Suman al valor
    // base (llevan IVA como el resto del servicio) y quedan detallados.
    const complementos = await this.addonChargesFor(contract, currentDate, cuota ? monthsCovered(periodStart, periodEnd) : undefined);
    const totalComplementos = complementos.reduce((s, c) => s + c.amount, 0);
    if (totalComplementos > 0) {
      calculatedValue = Math.round((calculatedValue + totalComplementos) * 100) / 100;
      cubiertaPorCredito = false;
    }

    // Número de la factura: la numeración activa (FactoNet → Configuración)
    // o, si no hay, el consecutivo DF de siempre.
    const { code, numbering } = this.invoiceNumbering
      ? await this.invoiceNumbering.nextCode()
      : { code: await this.entityCodeService.generateCode('Invoice'), numbering: null };

    // Agregar parámetros globales como objeto JSON con valores calculados
    // Excluir late_fee_penalty — se calcula dinámicamente al consultar
    const globalParametersData: Record<string, any> = {};
    const operationTypesData: Record<string, string> = {};
    const percentagesData: Record<string, number> = {};
    for (const param of globalParams) {
      const columnName = param.globalParameterPeriod.globalParameter.code;
      
      // Skip late_fee_penalty — it's calculated dynamically based on overdue days
      if (columnName === 'late_fee_penalty') {
        continue;
      }

      const percentage = parseFloat(param.globalParameterPeriod.value);
      const operationType = param.globalParameterPeriod.operationType || 'add';
      
      // Calcular el valor del parámetro sobre el valor base de la factura
      const calculatedParamValue = Math.round((calculatedValue * percentage / 100) * 100) / 100;
      globalParametersData[columnName] = calculatedParamValue;
      operationTypesData[columnName] = operationType;
      percentagesData[columnName] = percentage;
    }

    // IVA según el plan: excluido quita el IVA, gravado lo garantiza (19 % si
    // no hay parámetro "iva"), sin definir deja los parámetros como estaban.
    const tratamientoIva = normalizarTratamiento(contract.package?.taxTreatment);
    const ajustados = aplicarTratamientoIva(tratamientoIva, { values: globalParametersData, operations: operationTypesData, percentages: percentagesData }, calculatedValue);

    const invoice = this.invoiceRepository.create({
      code,
      numbering,
      value: calculatedValue,
      issueDate,
      expirationDate,
      // Cubierta toda por meses gratis: no hay nada que cobrar ni que recordar
      status: cubiertaPorCredito ? InvoiceStatus.PAID : InvoiceStatus.UNCONFIRMED,
      ...(cubiertaPorCredito ? { paymentDate: issueDate, paidAmount: 0 } : {}),
      userId: contract.user.id,
      contractId: contract.id,
      periodStart,
      periodEnd,
      ...(cuota ? { installmentNumber: cuota.number, dueDate, concept: installmentConcept(contract.paymentPlan!, cuota.number) } : {}),
      isAutoGenerated: true,
      globalParameters: Object.keys(ajustados.values).length > 0 ? ajustados.values : null,
      operationTypes: Object.keys(ajustados.operations).length > 0 ? ajustados.operations : null,
      percentages: Object.keys(ajustados.percentages).length > 0 ? ajustados.percentages : null,
      taxTreatment: tratamientoIva,
      taxNote: tratamientoIva === 'EXCLUIDO' ? (contract.package?.taxNote?.trim() || 'Servicio excluido de IVA.') : null,
      addonCharges: complementos.length ? complementos : null,
    });
    const savedInvoice = await this.invoiceRepository.save(invoice) as unknown as Invoice;
    
    this.logger.log(`Generated invoice ${savedInvoice.code} for contract ${contract.id} with value ${calculatedValue}`);
    
    return savedInvoice;
  }

  private async calculateInvoiceValueWithParams(contract: Contract, periodStart: Date, periodEnd: Date): Promise<{ calculatedValue: number; globalParams: GlobalParametersForInvoices[] }> {
    this.logger.log(`Calculando valor para contrato ${contract.id}, período: ${periodStart.toISOString()} - ${periodEnd.toISOString()}`);
    
    // contract.value stores the TOTAL annual contract value (e.g., 75000/month * 12 = 900000)
    // For monthly invoices: value / 12
    // For semiannual invoices: value / 2
    // For annual invoices: value (full amount)
    let baseValue = Number(contract.value);

    switch (contract.mode) {
      case PaymentMode.MONTHLY:
        baseValue = baseValue / 12;
        break;
      case PaymentMode.SEMIANNUAL:
        baseValue = baseValue / 2;
        break;
      case PaymentMode.ANNUAL:
        // Full annual value, no adjustment
        break;
        break;
    }

    this.logger.log(`Valor base calculado: ${baseValue} (mode: ${contract.mode}, contract.value: ${contract.value})`);

    // Obtener parámetros globales configurados para facturas que estén vigentes
    const globalParams = await this.getGlobalParametersForInvoices(new Date());
    
    const finalValue = baseValue;

    this.logger.log(`Valor final: ${finalValue}, Parámetros aplicados: ${globalParams.length}`);

    return { 
      calculatedValue: Math.round(finalValue * 100) / 100,
      globalParams: globalParams.filter(p => p.showInDocs)
    };
  }

  private async getGlobalParametersForInvoices(invoiceDate: Date): Promise<GlobalParametersForInvoices[]> {
    this.logger.log(`Buscando parámetros para fecha: ${invoiceDate.toISOString()}`);
    
    const result = await this.globalParametersForInvoicesRepository
      .createQueryBuilder('gpfi')
      .leftJoinAndSelect('gpfi.globalParameterPeriod', 'gpp')
      .leftJoinAndSelect('gpp.globalParameter', 'gp')
      .leftJoinAndSelect('gpp.period', 'p')
      .where('gpp.status = :status', { status: 'ACTIVE' })
      .andWhere('p.startDate <= :invoiceDate', { invoiceDate })
      .andWhere('p.endDate >= :invoiceDate', { invoiceDate })
      .getMany();
    
    this.logger.log(`Parámetros encontrados: ${result.length}`);
    result.forEach(param => {
      this.logger.log(`- ${param.globalParameterPeriod.globalParameter.code}: ${param.globalParameterPeriod.value}% (Período: ${param.globalParameterPeriod.period?.startDate} - ${param.globalParameterPeriod.period?.endDate})`);
    });
    
    return result;
  }

  private calculateIssueDate(contract: Contract, currentDate: Date): Date {
    // Issue date is the actual generation date
    return new Date(currentDate);
  }

  /**
   * Determines if the first invoice should be generated at activation time.
   * Only generates if the generation day (payday - 5) for the current period
   * has already arrived or passed. Otherwise the daily cron will generate it on time.
   */
  private shouldGenerateOnActivation(contract: Contract, currentDate: Date): boolean {
    const DAYS_BEFORE = 5;

    if (contract.mode === PaymentMode.MONTHLY) {
      const payday = contract.payday || 1;

      // Find the next payday date (this month if not passed, otherwise next month)
      let nextPayday = new Date(currentDate.getFullYear(), currentDate.getMonth(), payday);
      nextPayday.setHours(0, 0, 0, 0);
      const todayNorm = new Date(currentDate);
      todayNorm.setHours(0, 0, 0, 0);
      if (nextPayday < todayNorm) {
        nextPayday = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, payday);
        nextPayday.setHours(0, 0, 0, 0);
      }

      // Generation day = 5 days before the next payday
      const generationDate = new Date(nextPayday);
      generationDate.setDate(generationDate.getDate() - DAYS_BEFORE);

      // Only generate if we've reached or passed the generation date
      return todayNorm >= generationDate;
    }

    // For SEMIANNUAL/ANNUAL, defer to the exact-day cron logic
    return this.isGenerationDay(contract, currentDate);
  }

  /**
   * Generates the first invoice at activation, but only if it's time (payday - 5).
   * Returns null if it's not yet time (the daily cron will handle it later).
   */
  async generateFirstInvoiceIfDue(contractId: string): Promise<Invoice | null> {
    const contract = await this.contractRepository.findOne({
      where: { id: contractId },
      relations: ['user', 'package'],
    });

    if (!contract || contract.status !== ContractStatus.ACTIVE) return null;
    if (contract.package && contract.package.isBillable === false) return null;

    const currentDate = new Date();
    if (hasPaymentPlan(contract)) return (await this.generateDueInstallments(contract, currentDate))[0] ?? null;
    if (!this.shouldGenerateOnActivation(contract, currentDate)) {
      this.logger.log(`Contract ${contractId} activated but not yet generation day (payday-5). First invoice will be generated by the daily cron.`);
      return null;
    }

    // It's time — generate (generateInvoiceForContract handles duplicate check)
    try {
      return await this.generateInvoiceForContract(contractId);
    } catch (err) {
      // Duplicate or other guard — non-fatal
      this.logger.warn(`Could not generate first invoice for ${contractId}: ${err.message}`);
      return null;
    }
  }

  async generateInvoiceForContract(contractId: string): Promise<Invoice> {
    const contract = await this.contractRepository.findOne({
      where: { id: contractId },
      relations: ['user', 'package']
    });

    if (!contract) {
      throw new Error(`Contract ${contractId} not found`);
    }

    if (contract.status !== ContractStatus.ACTIVE) {
      throw new Error(`Contract ${contractId} is not active`);
    }

    // No generar facturas para paquetes no facturables
    if (contract.package && contract.package.isBillable === false) {
      throw new Error(`Contract ${contractId} has a non-billable package ("${contract.package.name}"). No invoice will be generated.`);
    }

    const currentDate = new Date();
    if (hasPaymentPlan(contract)) {
      const [primera] = await this.generateDueInstallments(contract, currentDate);
      if (!primera) throw new Error('El plan de pagos no tiene cuotas por facturar hoy: cada factura sale 5 días antes de su fecha.');
      return primera;
    }

    // Verificar si ya existe factura para el período actual
    const { periodStart, periodEnd } = this.calculatePeriod(contract, currentDate);
    
    // Search by contractId and the current month/year of periodStart to avoid date comparison issues
    const year = periodStart.getFullYear();
    const month = periodStart.getMonth(); // 0-indexed
    // First and last day of the month
    const monthStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const monthEnd = `${year}-${String(month + 1).padStart(2, '0')}-${new Date(year, month + 1, 0).getDate()}`;

    this.logger.log(`Checking duplicates for contract ${contract.id}: month range ${monthStart} to ${monthEnd}`);

    const existingInvoice = await this.invoiceRepository
      .createQueryBuilder('inv')
      .where('inv.contractId = :contractId', { contractId: contract.id })
      .andWhere('inv.periodStart >= :monthStart', { monthStart })
      .andWhere('inv.periodStart <= :monthEnd', { monthEnd })
      .getOne();

    if (existingInvoice) {
      this.logger.log(`Duplicate found: invoice ${existingInvoice.id} (${existingInvoice.code}) already exists for this month`);
      throw new Error(`Invoice already exists for current period`);
    }

    return await this.createInvoiceForContract(contract, currentDate);
  }
}