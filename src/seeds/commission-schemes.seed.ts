import { DataSource } from 'typeorm';
import { CommissionScheme, CommissionTier } from '../commissions/entities/commission-scheme.entity';
import { Package } from '../package/entities/package.entity';
import { periodOf } from '../commissions/commission-rules';

/** Tope mensual por técnico en Magenta, decidido el 22 de diciembre de 2026. */
const MAGENTA_MONTHLY_CAP = 50000;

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
    tiers: [{ planKey: 'BASE', ratePercent: 10, maxFee: 50000 }],
  },
  {
    application: 'MAGENTA',
    concept: 'USO_HERRAMIENTA',
    name: 'Magenta: comisión por OT terminada',
    billingThreshold: 12000,
    monthlyCap: MAGENTA_MONTHLY_CAP,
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

    // Shotra ya no tiene plan PRO: se quitan sus tramos de los esquemas que
    // aún no empiezan (los vigentes y pasados son historia y no se tocan).
    await dataSource.query(
      `DELETE FROM commission_tiers t
         USING commission_schemes s
        WHERE t."schemeId" = s.id AND s.application = 'SHOTRA' AND t."planKey" = 'PRO' AND s."validFrom" > $1`,
      [validFrom],
    );

    // Tope mensual por técnico de Magenta: se pone una sola vez, en el esquema
    // vigente y los futuros. Si algún esquema ya tiene tope, el administrador
    // manda y no se toca nada.
    await dataSource.query(
      `UPDATE commission_schemes SET "monthlyCap" = $1
        WHERE application = 'MAGENTA' AND ("validTo" IS NULL OR "validTo" >= $2)
          AND NOT EXISTS (SELECT 1 FROM commission_schemes c WHERE c.application = 'MAGENTA' AND c."monthlyCap" IS NOT NULL)`,
      [MAGENTA_MONTHLY_CAP, validFrom],
    );

    for (const d of DEFAULTS) {
      const count = await schemes.count({ where: { application: d.application, concept: d.concept } });
      if (count > 0) {
        // Esquemas creados antes de que existiera el paquete (p. ej. MAGENTA
        // COMISIONES): se enlazan al paquete. Lo que ya tiene paquete no se toca.
        if (d.packageName) {
          const linked = await dataSource.query(
            `UPDATE commission_schemes s SET "packageId" = p.id
               FROM package p
              WHERE p.name = $1 AND s.application = $2 AND s.concept = $3 AND s."packageId" IS NULL
              RETURNING s.id`,
            [d.packageName, d.application, d.concept],
          );
          const n = Array.isArray(linked?.[0]) ? linked[0].length : linked?.length ?? 0;
          if (n) console.log(`✅ ${n} esquema(s) de ${d.application} enlazados al paquete ${d.packageName}`);
        }
        continue;
      }
      const pkg = d.packageName ? await packages.findOne({ where: { name: d.packageName } }) : null;
      await schemes.save(
        schemes.create({
          application: d.application,
          concept: d.concept,
          name: d.name,
          validFrom,
          validTo: null,
          billingThreshold: String(d.billingThreshold),
          monthlyCap: 'monthlyCap' in d ? String(d.monthlyCap) : null,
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
