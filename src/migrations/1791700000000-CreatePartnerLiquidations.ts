import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Socios comerciales, fase 2: liquidación mensual con retención, fecha de
 * causación de cada cuota y retención propia por socio.
 */
export class CreatePartnerLiquidations1791700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "business_partners" ADD COLUMN IF NOT EXISTS "retentionPercent" numeric(5,2)`);
    await queryRunner.query(`ALTER TABLE "partner_commission_installments" ADD COLUMN IF NOT EXISTS "accruedAt" TIMESTAMP`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "partner_liquidations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "partnerId" uuid,
        "period" char(7) NOT NULL,
        "grossAmount" numeric(14,2) NOT NULL,
        "retentionPercent" numeric(5,2) NOT NULL,
        "retentionAmount" numeric(14,2) NOT NULL,
        "netAmount" numeric(14,2) NOT NULL,
        "status" varchar(10) NOT NULL DEFAULT 'PENDING',
        "paidAt" date,
        "paymentReference" varchar(120),
        "paidBy" varchar(255),
        "accountingVoucher" varchar(60),
        "paymentVoucher" varchar(60),
        "notes" text,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_partner_liquidations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_partner_liquidations_partner" FOREIGN KEY ("partnerId")
          REFERENCES "business_partners"("id") ON DELETE RESTRICT
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_partner_liquidations_partner_period" ON "partner_liquidations" ("partnerId", "period")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "partner_liquidations"`);
    await queryRunner.query(`ALTER TABLE "partner_commission_installments" DROP COLUMN IF EXISTS "accruedAt"`);
    await queryRunner.query(`ALTER TABLE "business_partners" DROP COLUMN IF EXISTS "retentionPercent"`);
  }
}
