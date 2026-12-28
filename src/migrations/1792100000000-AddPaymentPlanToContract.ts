import { MigrationInterface, QueryRunner, TableColumn, TableUnique } from 'typeorm';

const UNIQUE = 'UQ_invoices_contract_installment';

/**
 * Plan de pagos del contrato (100 % al inicio, anticipo y saldo, cuotas…) y,
 * en la factura, qué cuota cobra y cuándo se paga. Una cuota, una factura.
 */
export class AddPaymentPlanToContract1792100000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    if (!(await q.hasColumn('contract', 'paymentPlan'))) {
      await q.addColumn('contract', new TableColumn({ name: 'paymentPlan', type: 'jsonb', isNullable: true }));
    }
    if (!(await q.hasColumn('invoices', 'installmentNumber'))) {
      await q.addColumn('invoices', new TableColumn({ name: 'installmentNumber', type: 'int', isNullable: true }));
    }
    if (!(await q.hasColumn('invoices', 'dueDate'))) {
      await q.addColumn('invoices', new TableColumn({ name: 'dueDate', type: 'date', isNullable: true }));
    }
    const table = await q.getTable('invoices');
    if (!table?.uniques.some((u) => u.name === UNIQUE)) {
      await q.createUniqueConstraint('invoices', new TableUnique({ name: UNIQUE, columnNames: ['contractId', 'installmentNumber'] }));
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    const table = await q.getTable('invoices');
    if (table?.uniques.some((u) => u.name === UNIQUE)) await q.dropUniqueConstraint('invoices', UNIQUE);
    for (const c of ['dueDate', 'installmentNumber']) if (await q.hasColumn('invoices', c)) await q.dropColumn('invoices', c);
    if (await q.hasColumn('contract', 'paymentPlan')) await q.dropColumn('contract', 'paymentPlan');
  }
}
