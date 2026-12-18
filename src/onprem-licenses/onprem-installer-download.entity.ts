import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Registro de cada entrega del instalador de InOut en sitio: quién pidió el
 * enlace de descarga, de qué versión, para qué contrato y con qué licencia.
 * (El enlace es de S3 y vence; la descarga real la registra S3 si se activan
 * sus logs de acceso — ver onprem/DISTRIBUCION.md en Backend_Inout.)
 */
@Entity('onprem_installer_downloads')
export class OnpremInstallerDownload {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  contractId: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  contractCode: string | null;

  @Column({ type: 'varchar', length: 50 })
  version: string;

  @Column({ type: 'varchar', length: 64 })
  sha256: string;

  @Column({ type: 'uuid' })
  licenseId: string;

  @Column({ type: 'timestamptz' })
  licenseValidUntil: Date;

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
