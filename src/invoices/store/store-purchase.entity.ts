import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Compra hecha con la tienda de un celular (App Store / Google Play) en una app
 * del ecosistema (hoy Kiri, por RevenueCat). Una fila por cada cobro: compra
 * inicial, renovación, cambio de plan o compra de monedas.
 *
 * NO es una factura de CycloNet: en esas compras quien vende y factura es Apple
 * o Google (le mandan el recibo al cliente y le pagan a CycloNet su parte). Por
 * eso no consume numeración DIAN ni pasa por el ciclo de cobro de FactoNet; se
 * guarda para que Authoriza tenga el control completo de lo que paga cada
 * cliente, sin importar dónde lo pagó.
 */
@Entity('store_purchases')
@Index(['userId', 'application'])
export class StorePurchase {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Usuario de Authoriza (tenant) dueño de la compra */
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email: string | null;

  /** Kiri, … */
  @Column({ type: 'varchar', length: 30 })
  application: string;

  /** APP_STORE | PLAY_STORE | … (como lo reporta RevenueCat) */
  @Column({ type: 'varchar', length: 20 })
  store: string;

  /** PRODUCTION | SANDBOX: las de sandbox son pruebas y no cuentan en los totales */
  @Column({ type: 'varchar', length: 12, default: 'PRODUCTION' })
  environment: string;

  @Column({ type: 'varchar', length: 80 })
  productId: string;

  /** subscription | consumable */
  @Column({ type: 'varchar', length: 20 })
  kind: string;

  /** Plan que da la compra (KIRI PLUS…) o el paquete (250 monedas…) */
  @Column({ type: 'varchar', length: 80, nullable: true })
  description: string | null;

  /** Tipo de evento que creó la fila (INITIAL_PURCHASE, RENEWAL, PRODUCT_CHANGE, NON_RENEWING_PURCHASE) */
  @Column({ type: 'varchar', length: 40 })
  eventType: string;

  /** NORMAL | INTRO (precio de bienvenida) | TRIAL */
  @Column({ type: 'varchar', length: 12, nullable: true })
  periodType: string | null;

  /** Id del cobro en la tienda: uno por fila (idempotencia de los avisos) */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 120 })
  transactionId: string;

  /** Id de la suscripción en la tienda (agrupa las renovaciones) */
  @Column({ type: 'varchar', length: 120, nullable: true })
  originalTransactionId: string | null;

  /** Lo que pagó el cliente, en su moneda */
  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  price: string | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  currency: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 4, nullable: true })
  priceUsd: string | null;

  /** Parte que le queda a CycloNet después de la comisión de la tienda (0.7, 0.85) */
  @Column({ type: 'numeric', precision: 5, scale: 4, nullable: true })
  takehomeRate: string | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  countryCode: string | null;

  @Column({ type: 'timestamp' })
  purchasedAt: Date;

  /** Fin del periodo pagado (suscripciones) */
  @Column({ type: 'timestamp', nullable: true })
  expiresAt: Date | null;

  /** paid | refunded */
  @Column({ type: 'varchar', length: 12, default: 'paid' })
  status: string;

  /** Suscripción: active | cancelled (no se renovará) | expired. Consumibles: null */
  @Column({ type: 'varchar', length: 12, nullable: true })
  renewal: string | null;

  @Column({ type: 'timestamp', nullable: true })
  refundedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
