import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Licencias de prueba de InOut en sitio (30 días, todas las funciones).
 * Una por documento del cliente y una por instalación: los índices únicos
 * impiden emitir una segunda aunque lleguen dos solicitudes a la vez.
 */
@Entity('onprem_trial_licenses')
export class OnpremTrialLicense {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Documento normalizado (sin puntos, espacios ni dígito de verificación). */
  @Column({ type: 'varchar', length: 30, unique: true })
  documentNumber: string;

  /** Código de la instalación normalizado (16 caracteres). */
  @Column({ type: 'varchar', length: 16, unique: true })
  installationCode: string;

  @Column({ type: 'varchar', length: 200 })
  customerName: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email: string | null;

  @Column({ type: 'uuid' })
  licenseId: string;

  @Column({ type: 'timestamptz' })
  validFrom: Date;

  @Column({ type: 'timestamptz' })
  validUntil: Date;

  @Column({ type: 'varchar', length: 255, nullable: true })
  issuedBy: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  issuedByUserId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
