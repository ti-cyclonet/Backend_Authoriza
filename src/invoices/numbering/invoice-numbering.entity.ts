import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Numeración de las facturas que emite CycloNet (Authoriza).
 *
 * - INTERNA: consecutivo propio, sin resolución DIAN. El documento sale como
 *   CUENTA DE COBRO (p. ej. mientras la DIAN autoriza la numeración).
 * - DIAN: rango autorizado por una resolución de facturación, con vigencia.
 *   El documento sale como FACTURA DE VENTA.
 *
 * Solo una puede estar activa. Si no hay ninguna activa, las facturas siguen
 * saliendo con el consecutivo de entity_codes ("DF00001"...), como antes.
 */
@Entity('invoice_numberings')
export class InvoiceNumbering {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 10 })
  kind: NumberingKind;

  /** Prefijo, hasta 4 caracteres (límite de la DIAN). Puede ir vacío. */
  @Column({ type: 'varchar', length: 4, default: '' })
  prefix: string;

  @Column({ type: 'int' })
  rangeFrom: number;

  @Column({ type: 'int' })
  rangeTo: number;

  /** Siguiente número a usar. Se incrementa con bloqueo al emitir. */
  @Column({ type: 'int' })
  nextNumber: number;

  /** Ceros a la izquierda: 5 → DF00001; 0 → sin relleno (lo usual en DIAN). */
  @Column({ type: 'int', default: 0 })
  digitLength: number;

  @Column({ type: 'varchar', length: 40, nullable: true })
  resolutionNumber: string | null;

  @Column({ type: 'date', nullable: true })
  resolutionDate: string | null;

  @Column({ type: 'date', nullable: true })
  validFrom: string | null;

  @Column({ type: 'date', nullable: true })
  validTo: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  notes: string | null;

  @Column({ default: false })
  active: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

export type NumberingKind = 'INTERNA' | 'DIAN';

/**
 * Lo que queda guardado en cada factura (Invoice.numbering): con esto el PDF
 * sabe si es factura o cuenta de cobro y qué resolución imprimir, aunque la
 * numeración cambie después.
 */
export interface NumberingSnapshot {
  id: string;
  kind: NumberingKind;
  prefix: string;
  rangeFrom: number;
  rangeTo: number;
  resolutionNumber: string | null;
  resolutionDate: string | null;
  validFrom: string | null;
  validTo: string | null;
}

export function formatInvoiceCode(prefix: string, n: number, digitLength: number): string {
  return `${prefix}${String(n).padStart(Math.max(0, digitLength), '0')}`;
}

export function snapshotOf(n: InvoiceNumbering): NumberingSnapshot {
  return {
    id: n.id, kind: n.kind, prefix: n.prefix, rangeFrom: n.rangeFrom, rangeTo: n.rangeTo,
    resolutionNumber: n.resolutionNumber, resolutionDate: n.resolutionDate, validFrom: n.validFrom, validTo: n.validTo,
  };
}
