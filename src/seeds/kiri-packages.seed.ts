import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';
import { KIRI_PLAN_PRECIOS, PlanKiri, variablesDelPlan } from './kiri-plan-matrix';

/**
 * Paquetes de Kiri Finance: KIRI BÁSICO, KIRI PLUS y KIRI PRO (los que se
 * venden) y KIRI FREE, la cuenta base no facturable que Authoriza crea al
 * registrarse (ya no se muestra: desde 2026-12-10 no hay plan gratis; el
 * Básico se prueba 30 días en Kiri). Lo que incluye cada uno está en
 * kiri-plan-matrix.ts.
 *
 * Idempotente (corre en cada arranque):
 * - Crea el paquete si no existe.
 * - Sincroniza sus variables (crea las nuevas; corrige tope, tipo y nombre).
 * - Los precios solo se "migran" desde el valor anterior conocido (PLUS
 *   16.000 → 12.900, BÁSICO 4.900 → 6.900) o si nunca se fijaron: un cambio hecho a mano desde el
 *   panel de Authoriza no se pisa en cada reinicio.
 */
interface DefPaquete {
  plan: PlanKiri;
  name: string;
  description: string;
  /** Descripciones anteriores del seed: si el paquete aún tiene una, se actualiza */
  descripcionesViejas: string[];
  /** Precios anteriores del seed que se migran al nuevo */
  preciosViejos: number[];
  /** Precios anuales anteriores del seed que se migran al nuevo */
  preciosAnualesViejos?: number[];
  displayOrder: number;
  isHighlighted: boolean;
  badge: string | null;
  /** Badges anteriores del seed: si el paquete aún tiene uno, se cambia (uno puesto a mano no se pisa) */
  badgesViejos?: string[];
  ctaLabel: string;
  rol: 'userKiri' | 'adminKiri';
  /** Precio propio (si no, el del plan en KIRI_PLAN_PRECIOS) */
  precio?: { mensual: number; anual: number };
  /** Se muestra en la landing y en Mi plan (se sincroniza en cada arranque) */
  showInLanding: boolean;
}

const PAQUETES: DefPaquete[] = [
  {
    plan: 'FREE',
    name: 'KIRI FREE',
    // Cada plan con su promesa: BÁSICO para empezar, PLUS para ti, PRO todo Kiri (2026-12-20: PRO es para una persona, ya no "para los dos")
    description: 'Para empezar: organiza tu quincena gratis. Gastos, ingresos, deudas y gastos fijos sin límite, cuánto puedes gastar cada semana, tu Árbol Kiri y su tienda. Al registrarte pruebas KIRI PLUS 14 días.',
    descripcionesViejas: ['Gestión básica de tus finanzas personales. Controla ingresos, deudas y gastos fijos con distribución inteligente de presupuesto.', 'Empieza a ordenar tu plata: registra tus gastos e ingresos sin límite, controla tus deudas y gastos fijos, ahorra en bolsillos y haz crecer tu Árbol Kiri.'],
    preciosViejos: [],
    displayOrder: 0,
    isHighlighted: false,
    badge: null,
    ctaLabel: 'Comenzar gratis',
    rol: 'userKiri',
    // Cuenta base del registro: no se vende ni se muestra
    precio: { mensual: 0, anual: 0 },
    showInLanding: false,
  },
  {
    plan: 'FREE',
    name: 'KIRI BÁSICO',
    description: 'Para empezar: organiza tu quincena. Gastos, ingresos, deudas y gastos fijos sin límite, cuánto puedes gastar cada semana, tu Árbol Kiri y su tienda, 3 meses de historial y Kiri Coach con 30 mensajes al mes. Pruébalo 30 días gratis, sin tarjeta.',
    descripcionesViejas: [],
    // 4.900 → 6.900 (anual 49.000 → 69.000) el 2026-12-11
    preciosViejos: [4900],
    preciosAnualesViejos: [49000],
    displayOrder: 1,
    isHighlighted: false,
    badge: '30 días gratis',
    ctaLabel: 'Empieza 30 días gratis',
    rol: 'adminKiri',
    showInLanding: true,
  },
  {
    plan: 'PLUS',
    name: 'KIRI PLUS',
    description: 'Para ti: planea tu futuro. Proyecciones a 24 meses y el día en que quedas libre de deudas, historial de 2 años y reportes en PDF, Kiri Coach con 150 mensajes que además te escribe cada semana, Social con préstamos y ahorros compartidos, un cofre raro cada mes y 1 capullo por semana que salva tu racha.',
    descripcionesViejas: ['Para ti: planea tu futuro. Proyecciones a 24 meses y el día en que quedas libre de deudas, historial de 2 años y reportes en PDF, Kiri Coach con 150 mensajes, y Social con préstamos y ahorros compartidos.', 'Todas las funcionalidades de Kiri Finance. Asistente IA, reportes avanzados, estrategias de deuda, funciones sociales y sin límites en registros.', 'Todo Kiri para ti: Kiri Coach con IA, dictado y escáner de recibos, proyecciones a 24 meses, reportes en PDF, Social con préstamos y ahorros compartidos, y sin límites en tus registros.'],
    // 16.000 → 12.900 → 14.900 (anual 119.000 → 139.000)
    preciosViejos: [16000, 12900],
    preciosAnualesViejos: [119000],
    displayOrder: 2,
    isHighlighted: true,
    badge: 'Más popular',
    ctaLabel: 'Elegir Plan',
    rol: 'adminKiri',
    showInLanding: true,
  },
  {
    plan: 'PRO',
    name: 'KIRI PRO',
    description: 'Todo Kiri para ti: tus compras se anotan solas con las alertas del banco, Kiri Coach con 500 mensajes que te escribe cada semana, escáner que separa por productos, categorías, bolsillos y conexiones sin límite, escenarios guardados, todo tu historial, un cofre legendario cada mes, 2 capullos por semana para tu racha y soporte prioritario.',
    // 2026-12-20: PRO deja de venderse como plan de pareja (sin descuentos ni planes para otra persona)
    descripcionesViejas: [
      'Para los dos: la plata del hogar. Presupuesto del hogar en pareja (basta con que uno tenga PRO), Kiri Coach con 500 mensajes que te escribe cada semana, escáner que separa por productos, escenarios guardados, todo tu historial, un cofre legendario cada mes, 2 capullos por semana para tu racha y soporte prioritario. Movimientos del banco anotados solos, próximamente.',
      'Para los dos: la plata del hogar. Presupuesto del hogar en pareja (basta con que uno tenga PRO), Kiri Coach con 500 mensajes que te escribe cada semana, escáner que separa por productos, escenarios guardados, todo tu historial, un cofre legendario cada mes, 2 capullos por semana para tu racha y soporte prioritario. Conexión con tu banco, próximamente.',
      'Para los dos: la plata del hogar. Presupuesto del hogar en pareja (basta con que uno tenga PRO), Kiri Coach con 500 mensajes, escáner que separa por productos, escenarios guardados, todo tu historial y soporte prioritario. Conexión con tu banco, próximamente.',
      'Para el hogar y quien quiere todo: presupuesto del hogar en pareja, más IA, escáner que separa por productos, escenarios guardados, historial ilimitado y soporte prioritario. Conexión con tu banco, próximamente.',
      'Para el hogar y quien quiere todo: presupuesto del hogar en pareja (tu pareja recibe PLUS gratis), conexión con tu banco, más IA, escenarios guardados, historial ilimitado y soporte prioritario.',
      'Para el hogar y quien quiere todo: presupuesto del hogar en pareja, conexión con tu banco, más IA, escenarios guardados, historial ilimitado y soporte prioritario.',
    ],
    preciosViejos: [],
    displayOrder: 3,
    isHighlighted: false,
    badge: 'El más completo',
    badgesViejos: ['Para el hogar'],
    ctaLabel: 'Elegir Plan',
    rol: 'adminKiri',
    showInLanding: true,
  },
];

export default class KiriPackagesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const packageRepo = dataSource.getRepository(Package);
    const ulvRepo = dataSource.getRepository(UsageLimitVariable);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeService = new EntityCodeService(dataSource.getRepository(EntityCode));

    for (const def of PAQUETES) {
      const precio = def.precio ?? KIRI_PLAN_PRECIOS[def.plan];
      let pkg = await packageRepo.findOne({ where: { name: def.name } });

      if (!pkg) {
        pkg = packageRepo.create({
          name: def.name,
          code: await entityCodeService.generateCode('Package'),
          displayName: def.name,
          description: def.description,
          price: precio.mensual,
          annualPrice: precio.anual || null,
          isBillable: precio.mensual > 0,
          showInLanding: def.showInLanding,
          displayOrder: def.displayOrder,
          isHighlighted: def.isHighlighted,
          badge: def.badge,
          ctaLabel: def.ctaLabel,
          ctaType: 'register',
        });
        pkg.targetApplication = 'Kiri';
        await packageRepo.save(pkg);
        console.log(`✅ Paquete ${def.name} creado:`, pkg.id);
      } else {
        let cambio = false;
        if (def.preciosViejos.includes(Number(pkg.price))) { pkg.price = precio.mensual; cambio = true; }
        if ((pkg.annualPrice == null || def.preciosAnualesViejos?.includes(Number(pkg.annualPrice))) && precio.anual > 0 && Number(pkg.annualPrice) !== precio.anual) { pkg.annualPrice = precio.anual; cambio = true; }
        if (!pkg.description || def.descripcionesViejas.includes(pkg.description)) {
          if (pkg.description !== def.description) { pkg.description = def.description; cambio = true; }
        }
        if ((pkg.badge == null || (pkg.badge && def.badgesViejos?.includes(pkg.badge))) && def.badge && pkg.badge !== def.badge) { pkg.badge = def.badge; cambio = true; }
        if (pkg.displayOrder !== def.displayOrder) { pkg.displayOrder = def.displayOrder; cambio = true; }
        if (pkg.showInLanding !== def.showInLanding) { pkg.showInLanding = def.showInLanding; cambio = true; }
        if (cambio) {
          await packageRepo.save(pkg);
          console.log(`🔄 Paquete ${def.name} actualizado (precio ${pkg.price}, anual ${pkg.annualPrice})`);
        } else {
          console.log(`⚠️ Paquete ${def.name} ya existe con ID:`, pkg.id);
        }
      }

      // Variables del plan (funciones y topes)
      for (const v of variablesDelPlan(def.plan)) {
        const existing = await ulvRepo.findOne({ where: { packageId: pkg.id, variableName: v.variableName } });
        if (!existing) {
          await ulvRepo.save(ulvRepo.create({ ...v, packageId: pkg.id }));
        } else if (existing.limitType !== v.limitType || existing.maxValue !== v.maxValue || existing.displayName !== v.displayName) {
          existing.limitType = v.limitType;
          existing.maxValue = v.maxValue;
          existing.displayName = v.displayName;
          await ulvRepo.save(existing);
        }
      }
      console.log(`  ✅ Variables ${def.name} configuradas`);

      // Rol de la cuenta: FREE → userKiri; PLUS/PRO → adminKiri (1 cuenta)
      const rol = await rolRepo.findOne({ where: { strName: def.rol } });
      if (rol) {
        const existingConfig = await configRepo.findOne({ where: { package: { id: pkg.id }, rol: { id: rol.id } } });
        if (!existingConfig) {
          await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: pkg, rol }));
          console.log(`  ✅ Rol ${def.rol} (1 cuenta) asignado a ${def.name}`);
        }
      }
    }
  }
}
