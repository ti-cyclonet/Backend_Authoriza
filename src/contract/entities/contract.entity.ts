import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Package } from '../../package/entities/package.entity';
import { ContractStatus } from '../enums/contract-status.enum';
import { PaymentMode } from '../enums/payment-mode.enum';
import type { PaymentPlan } from '../payment-plan';

export enum ContractMode {
  MONTHLY = 'MONTHLY',
  SEMIANNUAL = 'SEMIANNUAL',
  ANNUAL = 'ANNUAL',
}

@Entity()
export class Contract {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true, nullable: true })
  code: string;

  @ManyToOne(() => User, (user) => user.contracts, {
    eager: true,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'userId' })
  user: User;

  @ManyToOne(() => Package, (pkg) => pkg.contracts, {
    eager: true,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'packageId' })
  package: Package;

  @Column('decimal', { precision: 12, scale: 2 })
  value: number;

  // Descuento (%) SOLO para la primera factura del contrato — p. ej. Kiri: quien
  // llega invitado por un amigo tiene 50% en su primer mes de PLUS o 30% en PRO.
  // Lo fija únicamente el backend de Kiri (x-internal-key) y se borra al usarse.
  @Column('decimal', { precision: 5, scale: 2, nullable: true })
  firstInvoiceDiscountPct?: number | null;

  // Meses gratis acumulados (Kiri: premios por invitar amigos a quien ya paga
  // su plan). Cada factura descuenta los meses que cubre (1 mensual, 6
  // semestral, 12 anual) hasta agotarlos. Solo lo suma el backend de Kiri.
  @Column({ type: 'int', default: 0 })
  freeMonthsCredit: number;

  // Descuento (%) para la PRÓXIMA factura que haya que pagar (Kiri: 10% por
  // cada amigo activo que invita quien ya paga, hasta 50%). Vale sobre un mes
  // del plan aunque la factura sea semestral o anual. Lo suma solo el backend
  // de Kiri (x-internal-key) y se borra al usarse.
  @Column('decimal', { precision: 5, scale: 2, nullable: true })
  nextInvoiceDiscountPct?: number | null;

  @Column({
    type: 'enum',
    enum: PaymentMode,
  })
  mode: PaymentMode;

  // Día de pago para modo mensual (1-31). Opcional para otros modos
  @Column({ type: 'int', nullable: true })
  payday?: number | null;

  // Plan de pagos pactado (100 % al inicio, anticipo y saldo, cuotas). Si lo
  // tiene, se factura por cuotas y no por la modalidad (ver payment-plan.ts).
  @Column({ type: 'jsonb', nullable: true })
  paymentPlan?: PaymentPlan | null;

  // InOut en sitio: código del servidor autorizado (16 caracteres, sin guiones).
  // Las licencias del contrato solo sirven en esa instalación.
  @Column({ type: 'varchar', length: 16, nullable: true })
  onpremInstallationCode?: string | null;

  @Column({ type: 'date' })
  startDate: Date;

  @Column({ type: 'date', nullable: true })
  endDate?: Date | null;

  @Column({
    type: 'enum',
    enum: ContractStatus,
    default: ContractStatus.PENDING,
  })
  status: ContractStatus;

  @Column({ type: 'text', nullable: true })
  pdfUrl?: string;

  @Column({ type: 'timestamp', nullable: true })
  issuedAt?: Date;

  @Column({ type: 'timestamp', nullable: true })
  signedAt?: Date;

  // Client signature fields
  @Column({ type: 'timestamp', nullable: true })
  clientSignedAt?: Date;

  @Column({ type: 'varchar', length: 255, nullable: true })
  clientSignedBy?: string;

  @Column({ type: 'uuid', nullable: true })
  clientSignedByUserId?: string;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'clientSignedByUserId' })
  clientSignedByUser?: User;

  @Column({ type: 'varchar', length: 50, nullable: true })
  clientSignedIp?: string;

  // Admin signature fields
  @Column({ type: 'timestamp', nullable: true })
  adminSignedAt?: Date;

  @Column({ type: 'varchar', length: 255, nullable: true })
  adminSignedBy?: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  adminSignedIp?: string;

  @Column({ type: 'varchar', length: 3, nullable: true })
  codePrefix?: string;

  @Column({ type: 'varchar', length: 50, default: 'general' })
  businessSector: string;

  @CreateDateColumn({ name: 'createdAt' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updatedAt' })
  updatedAt: Date;

  @DeleteDateColumn()
  deletedAt?: Date;
}
