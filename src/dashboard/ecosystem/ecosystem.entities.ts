import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

/**
 * Contratos activos de cada mes, como quedaron en su último día. El contrato
 * solo guarda su estado de hoy: sin esta foto no se sabe cuánto ingreso
 * mensual entró, creció o se perdió. La del mes en curso se rehace cada noche.
 */
@Entity({ name: 'contract_monthly_snapshots' })
@Unique(['month', 'contractId'])
@Index(['month'])
export class ContractMonthlySnapshot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** 'YYYY-MM' (hora de Colombia). */
  @Column({ type: 'varchar', length: 7 })
  month: string;

  @Column({ type: 'uuid' })
  contractId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 255, default: '' })
  client: string;

  @Column({ type: 'varchar', length: 50, default: '' })
  application: string;

  @Column({ type: 'varchar', length: 255, default: '' })
  packageName: string;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  monthlyValue: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}

/**
 * Cambios de plan hechos sobre el mismo contrato (p. ej. una prueba vencida que
 * pasa a un plan pago): el contrato pierde el plan que tenía. Cuando el plan
 * nuevo es otro contrato no hace falta: quedan los dos.
 */
@Entity({ name: 'contract_plan_changes' })
@Index(['contractId'])
export class ContractPlanChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  contractId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 50, default: '' })
  application: string;

  @Column({ type: 'varchar', length: 255 })
  fromPackage: string;

  @Column({ type: 'varchar', length: 255 })
  toPackage: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
