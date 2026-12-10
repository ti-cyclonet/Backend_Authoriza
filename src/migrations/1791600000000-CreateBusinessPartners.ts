import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Socios comerciales: el socio, la política de comisión, los clientes que
 * trae (uno por contrato) y las cuotas de su comisión. Ver src/business-partners.
 */
export class CreateBusinessPartners1791600000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "business_partners" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code" varchar(20) NOT NULL,
        "name" varchar(160) NOT NULL,
        "personType" char(1) NOT NULL DEFAULT 'J',
        "documentType" varchar(10) NOT NULL DEFAULT 'NIT',
        "documentNumber" varchar(30) NOT NULL,
        "email" varchar(160),
        "phone" varchar(30),
        "userId" uuid,
        "status" varchar(10) NOT NULL DEFAULT 'ACTIVE',
        "notes" text,
        "createdBy" varchar(255),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_business_partners" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_business_partners_code" ON "business_partners" ("code")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "partner_commission_policies" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "partnerId" uuid,
        "validFrom" char(7) NOT NULL,
        "validTo" char(7),
        "ratePercent" numeric(5,2) NOT NULL,
        "payoutMode" varchar(10) NOT NULL,
        "notes" text,
        "createdBy" varchar(255),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_partner_commission_policies" PRIMARY KEY ("id")
      )`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "partner_referrals" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "partnerId" uuid,
        "contractId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "source" varchar(12) NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'PENDING',
        "statusReason" text,
        "capturedBase" numeric(14,2),
        "policyId" uuid,
        "baseValue" numeric(14,2),
        "ratePercent" numeric(5,2),
        "commissionTotal" numeric(14,2),
        "payoutMode" varchar(10),
        "installmentsCount" integer,
        "startPeriod" char(7),
        "originalEndDate" date,
        "activatedAt" TIMESTAMP,
        "createdBy" varchar(255),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_partner_referrals" PRIMARY KEY ("id"),
        CONSTRAINT "FK_partner_referrals_partner" FOREIGN KEY ("partnerId")
          REFERENCES "business_partners"("id") ON DELETE RESTRICT
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_partner_referrals_contract" ON "partner_referrals" ("contractId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_partner_referrals_user" ON "partner_referrals" ("userId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "partner_commission_installments" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "referralId" uuid,
        "number" integer NOT NULL,
        "period" char(7) NOT NULL,
        "amount" numeric(14,2) NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'SCHEDULED',
        "requiresFirstPayment" boolean NOT NULL DEFAULT false,
        "liquidationId" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_partner_commission_installments" PRIMARY KEY ("id"),
        CONSTRAINT "FK_partner_installments_referral" FOREIGN KEY ("referralId")
          REFERENCES "partner_referrals"("id") ON DELETE CASCADE
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_partner_installments_referral_number" ON "partner_commission_installments" ("referralId", "number")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_partner_installments_period" ON "partner_commission_installments" ("period")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "partner_commission_installments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "partner_referrals"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "partner_commission_policies"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "business_partners"`);
  }
}
