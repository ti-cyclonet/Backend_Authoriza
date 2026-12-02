import { DataSource } from 'typeorm';
import { CommissionScheme, CommissionTier } from '../commissions/entities/commission-scheme.entity';
import { Package } from '../package/entities/package.entity';
import { periodOf } from '../commissions/commission-rules';

/**
 * Esquemas de comisión iniciales, con los valores que cada app usaba por su
 * cuenta. Solo crea el esquema de una app si todavía no tiene ninguno: lo que
 * el administrador configure después no se toca.
 */
const DEFAULTS = [
  {
    application: 'SHOTRA',
    concept: 'INTERMEDIACION',
    name: 'Shotra: comisión de intermediación',
    billingThreshold: 12000,
    packageName: 'SHOTRA COMISIONES',
    tiers: [
      { planKey: 'BASE', ratePercent: 10, maxFee: 50000 },
      { planKey: 'PRO', ratePercent: 5, maxFee: 50000 },
    ],
  },
  {
    application: 'MAGENTA',
    concept: 'USO_HERRAMIENTA',
    name: 'Magenta: comisión por OT terminada',
    billingThreshold: 12000,
    packageName: 'MAGENTA COMISIONES',
    tiers: [{ planKey: 'BASE', ratePercent: 2, maxFee: 10000 }],
  },
  {
    application: 'INOUT',
    concept: 'PASARELA',
    name: 'InOut: comisión de la pasarela de pagos',
    billingThreshold: 0,
    packageName: null,
    tiers: [{ planKey: 'DEFAULT', ratePercent: 1, maxFee: null }],
  },
];

export default class CommissionSchemesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const schemes = dataSource.getRepository(CommissionScheme);
    const packages = dataSource.getRepository(Package);
    const validFrom = periodOf(new Date());

    // Sin paquete gratuito: el plan sin paquete se llama BASE (antes FREE en
    // Shotra y DEFAULT en Magenta). Idempotente.
    await dataSource.query(
      `UPDATE commission_tiers t SET "planKey" = 'BASE'
         FROM commission_schemes s
        WHERE t."schemeId" = s.id
          AND ((s.application = 'SHOTRA' AND t."planKey" = 'FREE') OR (s.application = 'MAGENTA' AND t."planKey" = 'DEFAULT'))`,
    );

    for (const d of DEFAULTS) {
      const count = await schemes.count({ where: { application: d.application, concept: d.concept } });
      if (count > 0) continue;
      const pkg = d.packageName ? await packages.findOne({ where: { name: d.packageName } }) : null;
      await schemes.save(
        schemes.create({
          application: d.application,
          concept: d.concept,
          name: d.name,
          validFrom,
          validTo: null,
          billingThreshold: String(d.billingThreshold),
          packageId: pkg?.id ?? null,
          notes: 'Valores iniciales (los que la app usaba por su cuenta).',
          createdBy: 'seed',
          tiers: d.tiers.map((t) =>
            Object.assign(new CommissionTier(), {
              planKey: t.planKey,
              minAmount: '0',
              maxAmount: null,
              ratePercent: String(t.ratePercent),
              minFee: '0',
              maxFee: t.maxFee == null ? null : String(t.maxFee),
              priority: 0,
            }),
          ),
        }),
      );
      console.log(`✅ Esquema de comisión ${d.application}/${d.concept} creado desde ${validFrom}`);
    }
  }
}
