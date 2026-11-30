import { Entity, Column, PrimaryGeneratedColumn, OneToMany } from 'typeorm';
import { ConfigurationPackage } from '../../configuration-package/entities/configuration-package.entity';
import { Image } from '../../images/entities/image.entity';
import { Contract } from '../../contract/entities/contract.entity';
import { UsageLimitVariable } from '../../usage-limit-variables/entities/usage-limit-variable.entity';

@Entity()
export class Package {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true, nullable: true })
  code: string;

  @Column()
  name: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  price: number;

  // Precio si se paga el año completo (contrato anual). null = solo mensual.
  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  annualPrice?: number | null;

  @Column({ type: 'boolean', default: true })
  isBillable: boolean;

  // Landing page fields
  @Column({ type: 'boolean', default: false })
  showInLanding: boolean;

  @Column({ type: 'varchar', length: 100, nullable: true })
  displayName?: string;

  @Column({ type: 'int', default: 0 })
  displayOrder: number;

  @Column({ type: 'boolean', default: false })
  isHighlighted: boolean;

  @Column({ type: 'varchar', length: 50, nullable: true, default: 'Elegir Plan' })
  ctaLabel?: string;

  @Column({ type: 'varchar', length: 20, nullable: true, default: 'register' })
  ctaType?: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  badge?: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  targetApplication?: string;

  // IVA del plan: 'GRAVADO' (lleva IVA) o 'EXCLUIDO' (p. ej. computación en
  // la nube). null = sin definir: la factura se calcula como antes. Ver
  // src/invoices/tax-treatment.ts. Lo define el contador.
  @Column({ type: 'varchar', length: 10, nullable: true })
  taxTreatment?: 'GRAVADO' | 'EXCLUIDO' | null;

  // Fundamento que se imprime en la factura cuando es EXCLUIDO.
  @Column({ type: 'varchar', length: 200, nullable: true })
  taxNote?: string | null;

  @OneToMany(() => ConfigurationPackage, (config) => config.package)
  configurations: ConfigurationPackage[];

  @OneToMany(() => Image, (image) => image.package, { cascade: true })
  images: Image[];

  @OneToMany(() => Contract, (contract) => contract.package)
  contracts: Contract[];

  @OneToMany(() => UsageLimitVariable, (ulv) => ulv.package, {
    cascade: true,
    eager: true,
  })
  usageLimitVariables: UsageLimitVariable[];
}
