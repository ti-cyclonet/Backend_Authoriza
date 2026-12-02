import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Comisiones del ecosistema por periodo (Shotra, Magenta, InOut), que el
 * administrador configura en Authoriza. Ver src/commissions.
 */
export class CreateCommissionSchemes1791000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "commission_schemes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "application" varchar(30) NOT NULL,
        "concept" varchar(30) NOT NULL,
        "name" varchar(80) NOT NULL,
        "validFrom" char(7) NOT NULL,
        "validTo" char(7),
        "billingThreshold" numeric(14,2) NOT NULL DEFAULT 0,
        "packageId" uuid,
        "notes" text,
        "createdBy" varchar(255),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_commission_schemes" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_commission_schemes_app_concept_from"
      ON "commission_schemes" ("application", "concept", "validFrom")`);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "commission_tiers" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "planKey" varchar(20) NOT NULL,
        "minAmount" numeric(14,2) NOT NULL DEFAULT 0,
        "maxAmount" numeric(14,2),
        "ratePercent" numeric(5,2) NOT NULL,
        "minFee" numeric(14,2) NOT NULL DEFAULT 0,
        "maxFee" numeric(14,2),
        "priority" integer NOT NULL DEFAULT 0,
        "schemeId" uuid,
        CONSTRAINT "PK_commission_tiers" PRIMARY KEY ("id"),
        CONSTRAINT "FK_commission_tiers_scheme" FOREIGN KEY ("schemeId")
          REFERENCES "commission_schemes"("id") ON DELETE CASCADE
      )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "commission_tiers"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "commission_schemes"`);
  }
}
