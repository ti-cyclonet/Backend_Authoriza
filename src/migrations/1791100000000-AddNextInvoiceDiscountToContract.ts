import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/**
 * Descuento (%) para la próxima factura de un contrato. Lo usa Kiri para
 * premiar a quien ya paga e invita amigos: 10% por amigo activo, hasta 50%
 * (ver invoice-generator.service.ts y ContractService.addNextInvoiceDiscount).
 */
export class AddNextInvoiceDiscountToContract1791100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('contract', 'nextInvoiceDiscountPct'))) {
      await queryRunner.addColumn('contract', new TableColumn({
        name: 'nextInvoiceDiscountPct',
        type: 'decimal',
        precision: 5,
        scale: 2,
        isNullable: true,
      }));
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('contract', 'nextInvoiceDiscountPct')) {
      await queryRunner.dropColumn('contract', 'nextInvoiceDiscountPct');
    }
  }
}
