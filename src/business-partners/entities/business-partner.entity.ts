import { Column, CreateDateColumn, Entity, Index, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Socio comercial: trae clientes con su código único y CycloNet le paga una
 * comisión por el primer contrato pago de cada uno. No confundir con los
 * aliados de src/partners (servicios externos por los que CycloNet cobra).
 */
@Entity('business_partners')
export class BusinessPartner {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Código que el cliente escribe al registrarse (SC-0001 o uno propio). */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 20 })
  code: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  /** N = persona natural, J = persona jurídica. */
  @Column({ type: 'char', length: 1, default: 'J' })
  personType: string;

  @Column({ type: 'varchar', length: 10, default: 'NIT' })
  documentType: string;

  @Column({ type: 'varchar', length: 30 })
  documentNumber: string;

  @Column({ type: 'varchar', length: 160, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  phone: string | null;

  /** Usuario de Authoriza del socio, para su portal (fase 3). */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  /** Retención en la fuente propia del socio (%); null = la de su tipo de persona. */
  @Column({ type: 'numeric', precision: 5, scale: 2, nullable: true })
  retentionPercent: string | null;

  /** ACTIVE | INACTIVE. Un código inactivo no se acepta en nuevos registros. */
  @Column({ type: 'varchar', length: 10, default: 'ACTIVE' })
  status: string;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @OneToMany(() => PartnerReferral, (r) => r.partner)
  referrals: PartnerReferral[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/**
 * Política de comisión, vigente por meses ('YYYY-MM'). Sin socio = la
 * general; con socio = una excepción para ese socio.
 */
@Entity('partner_commission_policies')
export class PartnerCommissionPolicy {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: true })
  partnerId: string | null;

  @Column({ type: 'char', length: 7 })
  validFrom: string;

  @Column({ type: 'char', length: 7, nullable: true })
  validTo: string | null;

  /** Porcentaje sobre el valor neto del primer contrato. */
  @Column({ type: 'numeric', precision: 5, scale: 2 })
  ratePercent: string;

  /** UPFRONT (100 % en una cuota) | MONTHLY (100 % / meses del contrato). */
  @Column({ type: 'varchar', length: 10 })
  payoutMode: string;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/**
 * Cliente traído por un socio: un registro por contrato. Al activarse el
 * contrato se copian la base, la tasa y la modalidad, y desde ahí no cambian.
 */
@Entity('partner_referrals')
export class PartnerReferral {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => BusinessPartner, (p) => p.referrals, { eager: true, onDelete: 'RESTRICT' })
  partner: BusinessPartner;

  @Index({ unique: true })
  @Column({ type: 'uuid' })
  contractId: string;

  /** Cuenta del cliente (dueño del contrato). */
  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  /** REGISTRO | CAMBIO_PLAN | ADMIN */
  @Column({ type: 'varchar', length: 12 })
  source: string;

  /** PENDING (contrato sin activar) | ACTIVE | COMPLETED | CANCELLED | NOT_ELIGIBLE */
  @Column({ type: 'varchar', length: 12, default: 'PENDING' })
  status: string;

  @Column({ type: 'text', nullable: true })
  statusReason: string | null;

  /** Valor neto del contrato al registrar el código (antes de que la facturación consuma los descuentos). */
  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  capturedBase: string | null;

  // Copia fija al activarse
  @Column({ type: 'uuid', nullable: true })
  policyId: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  baseValue: string | null;

  @Column({ type: 'numeric', precision: 5, scale: 2, nullable: true })
  ratePercent: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  commissionTotal: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  payoutMode: string | null;

  @Column({ type: 'int', nullable: true })
  installmentsCount: number | null;

  @Column({ type: 'char', length: 7, nullable: true })
  startPeriod: string | null;

  /** Fin del primer contrato: la comisión termina aquí aunque el cliente cambie de plan. */
  @Column({ type: 'date', nullable: true })
  originalEndDate: string | null;

  @Column({ type: 'timestamp', nullable: true })
  activatedAt: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @OneToMany(() => PartnerCommissionInstallment, (i) => i.referral, { cascade: true })
  installments: PartnerCommissionInstallment[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/**
 * Cuota de la comisión. Fase 1 las programa; la causación mensual, la
 * liquidación y el pago llegan en la fase 2.
 */
@Entity('partner_commission_installments')
@Index(['referral', 'number'], { unique: true })
export class PartnerCommissionInstallment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => PartnerReferral, (r) => r.installments, { onDelete: 'CASCADE' })
  referral: PartnerReferral;

  @Column({ type: 'int' })
  number: number;

  @Index()
  @Column({ type: 'char', length: 7 })
  period: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  amount: string;

  /** SCHEDULED | ACCRUED | HELD | LIQUIDATED | PAID | CANCELLED */
  @Column({ type: 'varchar', length: 12, default: 'SCHEDULED' })
  status: string;

  /** Pago único: se causa cuando el cliente paga su primera factura. */
  @Column({ type: 'boolean', default: false })
  requiresFirstPayment: boolean;

  /** Liquidación mensual del socio que la incluye. */
  @Column({ type: 'uuid', nullable: true })
  liquidationId: string | null;

  /** Cuándo se causó (el mes terminó con el cliente activo, o pagó su primera factura). */
  @Column({ type: 'timestamp', nullable: true })
  accruedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/**
 * Liquidación mensual de un socio: las cuotas causadas que se le deben, con
 * la retención en la fuente. FactoNet la contabiliza (causación) y, cuando se
 * registra el pago, contabiliza el egreso.
 */
@Entity('partner_liquidations')
@Index(['partner', 'period'], { unique: true })
export class PartnerLiquidation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => BusinessPartner, { eager: true, onDelete: 'RESTRICT' })
  partner: BusinessPartner;

  /** Mes liquidado ('YYYY-MM'): las cuotas causadas hasta ese mes. */
  @Column({ type: 'char', length: 7 })
  period: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  grossAmount: string;

  @Column({ type: 'numeric', precision: 5, scale: 2 })
  retentionPercent: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  retentionAmount: string;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  netAmount: string;

  /** PENDING (por pagar) | PAID */
  @Column({ type: 'varchar', length: 10, default: 'PENDING' })
  status: string;

  @Column({ type: 'date', nullable: true })
  paidAt: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  paymentReference: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  paidBy: string | null;

  /** Comprobante de FactoNet con la causación (gasto, retención y cuenta por pagar). */
  @Column({ type: 'varchar', length: 60, nullable: true })
  accountingVoucher: string | null;

  /** Comprobante de FactoNet con el egreso del pago. */
  @Column({ type: 'varchar', length: 60, nullable: true })
  paymentVoucher: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
