import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** En qué va una solicitud de InOut en sitio. */
export type OnpremRequestStatus = 'PENDING' | 'INSTALLER_SENT' | 'LICENSED' | 'DISCARDED';

/**
 * Solicitudes de «InOut en mi servidor» (prueba de 30 días en el servidor del
 * cliente). Llegan del formulario de la landing de InOut con NIT y razón
 * social, o las registra un administrador. El panel de Authoriza las muestra
 * como pendientes hasta que se envía el instalador y se emite la licencia.
 */
@Entity('onprem_trial_requests')
export class OnpremTrialRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** NIT o documento normalizado (sin puntos ni dígito de verificación), como en onprem_trial_licenses. */
  @Index()
  @Column({ type: 'varchar', length: 30 })
  documentNumber: string;

  @Column({ type: 'varchar', length: 200 })
  customerName: string;

  /** Quien escribió (puede ser distinto de la razón social). */
  @Column({ type: 'varchar', length: 120, nullable: true })
  contactName: string | null;

  @Column({ type: 'varchar', length: 255 })
  email: string;

  @Column({ type: 'varchar', length: 40, nullable: true })
  phone: string | null;

  @Column({ type: 'text', nullable: true })
  message: string | null;

  /** landing | manual */
  @Column({ type: 'varchar', length: 20, default: 'landing' })
  source: string;

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: OnpremRequestStatus;

  @Column({ type: 'timestamptz', nullable: true })
  installerSentAt: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  installerSentBy: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  installerVersion: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  installerUrlExpiresAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  licensedAt: Date | null;

  /** Nota interna del administrador (no se envía al cliente). */
  @Column({ type: 'varchar', length: 500, nullable: true })
  notes: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
