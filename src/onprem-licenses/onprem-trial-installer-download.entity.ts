import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Enlaces del instalador de InOut en sitio entregados a clientes en prueba
 * (aún sin contrato): quién lo pidió, para qué cliente y qué versión. Los de
 * contratos van en onprem_installer_downloads.
 */
@Entity('onprem_trial_installer_downloads')
export class OnpremTrialInstallerDownload {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Documento normalizado, como en onprem_trial_licenses. */
  @Index()
  @Column({ type: 'varchar', length: 30 })
  documentNumber: string;

  @Column({ type: 'varchar', length: 200 })
  customerName: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 50 })
  version: string;

  @Column({ type: 'varchar', length: 64 })
  sha256: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  requestedBy: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  requestedByUserId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @Column({ type: 'timestamptz' })
  urlExpiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
