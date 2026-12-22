import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/** Tope de comisión por técnico y mes (Magenta). null = sin tope. */
export class AddMonthlyCapToCommissionSchemes1792000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('commission_schemes', 'monthlyCap'))) {
      await queryRunner.addColumn('commission_schemes', new TableColumn({
        name: 'monthlyCap',
        type: 'numeric',
        precision: 14,
        scale: 2,
        isNullable: true,
      }));
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('commission_schemes', 'monthlyCap')) {
      await queryRunner.dropColumn('commission_schemes', 'monthlyCap');
    }
  }
}
