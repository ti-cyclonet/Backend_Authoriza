import {
  Column, CreateDateColumn, Entity, Index, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn,
} from 'typeorm';

/**
 * Esquema de comisión de una app y un concepto, vigente por meses
 * (validFrom..validTo, 'YYYY-MM'). Lo configura el administrador de
 * Authoriza; Shotra, Magenta e InOut lo leen por la ruta interna.
 * Diseño: .kiro/specs/comisiones-por-periodo/design.md (carpeta de trabajo CycloNet).
 */
@Entity('commission_schemes')
@Index(['application', 'concept', 'validFrom'], { unique: true })
export class CommissionScheme {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** SHOTRA | MAGENTA | INOUT */
  @Column({ type: 'varchar', length: 30 })
  application: string;

  /** INTERMEDIACION | USO_HERRAMIENTA | PASARELA */
  @Column({ type: 'varchar', length: 30 })
  concept: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  /** Primer mes de vigencia, 'YYYY-MM'. */
  @Column({ type: 'char', length: 7 })
  validFrom: string;

  /** Último mes de vigencia; null = sigue vigente hasta el siguiente esquema. */
  @Column({ type: 'char', length: 7, nullable: true })
  validTo: string | null;

  /** Umbral mensual acumulado para emitir la factura de comisiones (COP). */
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 })
  billingThreshold: string;

  /**
   * Tope de comisión por técnico y mes (COP); null = sin tope. En Magenta lo
   * que termina cada técnico suma hasta aquí y el resto del mes no paga.
   */
  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  monthlyCap: string | null;

  /** Paquete de Authoriza con que se factura la comisión (p. ej. SHOTRA COMISIONES). */
  @Column({ type: 'uuid', nullable: true })
  packageId: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  createdBy: string | null;

  @OneToMany(() => CommissionTier, (t) => t.scheme, { cascade: true, eager: true })
  tiers: CommissionTier[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/** Tramo de un esquema: plan + rango de monto → tasa con piso y tope. */
@Entity('commission_tiers')
export class CommissionTier {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => CommissionScheme, (s) => s.tiers, { onDelete: 'CASCADE' })
  scheme: CommissionScheme;

  /** FREE | PRO | DEFAULT */
  @Column({ type: 'varchar', length: 20 })
  planKey: string;

  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 })
  minAmount: string;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  maxAmount: string | null;

  @Column({ type: 'numeric', precision: 5, scale: 2 })
  ratePercent: string;

  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 })
  minFee: string;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  maxFee: string | null;

  @Column({ type: 'int', default: 0 })
  priority: number;
}
