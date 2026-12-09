import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Compras hechas con la tienda del celular (App Store / Google Play) en las
 * apps del ecosistema, para el control en Authoriza. Ver
 * src/invoices/store/store-purchase.entity.ts.
 */
export class CreateStorePurchases1791200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "store_purchases" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL,
        "email" varchar(255),
        "application" varchar(30) NOT NULL,
        "store" varchar(20) NOT NULL,
        "environment" varchar(12) NOT NULL DEFAULT 'PRODUCTION',
        "productId" varchar(80) NOT NULL,
        "kind" varchar(20) NOT NULL,
        "description" varchar(80),
        "eventType" varchar(40) NOT NULL,
        "periodType" varchar(12),
        "transactionId" varchar(120) NOT NULL,
        "originalTransactionId" varchar(120),
        "price" numeric(14,2),
        "currency" varchar(3),
        "priceUsd" numeric(12,4),
        "takehomeRate" numeric(5,4),
        "countryCode" varchar(3),
        "purchasedAt" TIMESTAMP NOT NULL,
        "expiresAt" TIMESTAMP,
        "status" varchar(12) NOT NULL DEFAULT 'paid',
        "renewal" varchar(12),
        "refundedAt" TIMESTAMP,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_store_purchases" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_store_purchases_transaction" ON "store_purchases" ("transactionId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_store_purchases_user_app" ON "store_purchases" ("userId", "application")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "store_purchases"`);
  }
}
