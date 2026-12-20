/**
 * Planes de Kiri Finance — qué incluye cada uno (BÁSICO, PLUS y PRO).
 * Desde 2026-12-10 no hay plan gratis: la fila 'FREE' es KIRI BÁSICO (pago,
 * 6.900/mes), que toda cuenta prueba 30 días en Kiri. El paquete "KIRI FREE"
 * sigue existiendo solo como la cuenta base que se crea al registrarse.
 *
 * Única definición en Authoriza: la usan kiri-packages.seed (los 3 paquetes)
 * y cyclon-plus-package.seed (el paquete maestro trae Kiri como PRO).
 * Kiri Finance tiene una copia de esta matriz en
 * Backend_AidCash/src/lib/planes.ts (para la prueba de 14 días, el plan que
 * recibe la pareja de un PRO y cuando Authoriza no responde): si cambias un
 * valor aquí, cámbialo también allá.
 *
 * - feature: 1 = incluida, 0 = no incluida.
 * - quantity: tope; ILIMITADO (999999) = sin límite. No usar 0 para
 *   "ilimitado": el desempate de contratos (findTenantLimits) cuenta como
 *   habilitadas las variables con valor >= 1.
 */
export const ILIMITADO = 999999;

export type PlanKiri = 'FREE' | 'PLUS' | 'PRO';

interface VarDef {
  variableName: string;
  displayName: string;
  limitType: 'feature' | 'quantity';
  valores: Record<PlanKiri, number>;
}

const U = ILIMITADO;

export const KIRI_PLAN_VARIABLES: VarDef[] = [
  // ── Funciones ──
  { variableName: 'budgetManagement', displayName: 'Gestión de presupuesto', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'impulseExpenses', displayName: 'Registro de gastos del día a día', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'debtsTracking', displayName: 'Control de deudas', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'fixedExpenses', displayName: 'Gastos fijos', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'savingsPockets', displayName: 'Bolsillos de ahorro', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'emergencyFund', displayName: 'Fondo de emergencia', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'extraIncomes', displayName: 'Ingresos extras', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'gamification', displayName: 'Árbol Kiri, misiones y racha', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'basicReports', displayName: 'Balance e historial', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'aiCoach', displayName: 'Kiri Coach con IA', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'socialConnections', displayName: 'Conexiones sociales', limitType: 'feature', valores: { FREE: 1, PLUS: 1, PRO: 1 } },
  { variableName: 'advancedReports', displayName: 'Reportes en PDF', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  // Colores exclusivos del árbol: Aurora con PLUS, también Diamante con PRO
  { variableName: 'resumenSemanalCoach', displayName: 'Kiri Coach te escribe cada semana', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'cofreMensual', displayName: 'Cofre mensual del suscriptor', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'jardinExclusivo', displayName: 'Color exclusivo para tu Árbol Kiri', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'debtStrategies', displayName: 'Estrategias de deuda (Bola de nieve / Avalancha)', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'p2pLoans', displayName: 'Préstamos entre usuarios', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'sharedDebts', displayName: 'Deudas compartidas', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'sharedPockets', displayName: 'Bolsillos compartidos', limitType: 'feature', valores: { FREE: 0, PLUS: 1, PRO: 1 } },
  { variableName: 'householdBudget', displayName: 'Presupuesto compartido del hogar', limitType: 'feature', valores: { FREE: 0, PLUS: 0, PRO: 1 } },
  { variableName: 'openBanking', displayName: 'Movimientos del banco anotados solos (alertas por correo)', limitType: 'feature', valores: { FREE: 0, PLUS: 0, PRO: 1 } },
  { variableName: 'receiptItems', displayName: 'Escáner: separar recibos por productos', limitType: 'feature', valores: { FREE: 0, PLUS: 0, PRO: 1 } },
  { variableName: 'savedScenarios', displayName: 'Escenarios guardados en Proyecciones', limitType: 'feature', valores: { FREE: 0, PLUS: 0, PRO: 1 } },
  { variableName: 'exclusiveBadges', displayName: 'Insignias exclusivas', limitType: 'feature', valores: { FREE: 0, PLUS: 0, PRO: 1 } },
  { variableName: 'prioritySupport', displayName: 'Soporte prioritario', limitType: 'feature', valores: { FREE: 0, PLUS: 0, PRO: 1 } },
  // ── Cantidades ──
  { variableName: 'nCategorias', displayName: 'categorías de presupuesto', limitType: 'quantity', valores: { FREE: 5, PLUS: 20, PRO: U } },
  // Desde 2026-11: en FREE no se limita lo que debes pagar (deudas y gastos fijos), así el
  // "si pagas tus obligaciones te quedan" y el plan semanal salen bien desde el primer día.
  { variableName: 'nDeudas', displayName: 'deudas', limitType: 'quantity', valores: { FREE: U, PLUS: U, PRO: U } },
  { variableName: 'nGastosFijos', displayName: 'gastos fijos', limitType: 'quantity', valores: { FREE: U, PLUS: U, PRO: U } },
  { variableName: 'nBolsillos', displayName: 'bolsillos de ahorro', limitType: 'quantity', valores: { FREE: 3, PLUS: 10, PRO: U } },
  { variableName: 'nMeDeben', displayName: 'registros de "Me deben"', limitType: 'quantity', valores: { FREE: 1, PLUS: U, PRO: U } },
  { variableName: 'nIngresosExtra', displayName: 'ingresos extra', limitType: 'quantity', valores: { FREE: 2, PLUS: U, PRO: U } },
  { variableName: 'nConexiones', displayName: 'conexiones en Social', limitType: 'quantity', valores: { FREE: 5, PLUS: 20, PRO: U } },
  { variableName: 'nBolsillosCompartidos', displayName: 'bolsillos compartidos', limitType: 'quantity', valores: { FREE: 0, PLUS: 3, PRO: U } },
  { variableName: 'nPrestamos', displayName: 'préstamos entre usuarios', limitType: 'quantity', valores: { FREE: 0, PLUS: U, PRO: U } },
  { variableName: 'mesesProyeccion', displayName: 'meses de proyección', limitType: 'quantity', valores: { FREE: 0, PLUS: 24, PRO: 24 } },
  { variableName: 'mesesHistorial', displayName: 'meses de historial en Balance', limitType: 'quantity', valores: { FREE: 3, PLUS: 24, PRO: U } },
  { variableName: 'iaMensajesMes', displayName: 'mensajes con Kiri Coach al mes', limitType: 'quantity', valores: { FREE: 30, PLUS: 150, PRO: 500 } },
  { variableName: 'iaDictadosMes', displayName: 'dictados por voz al mes', limitType: 'quantity', valores: { FREE: 20, PLUS: 100, PRO: 300 } },
  { variableName: 'iaEscaneosMes', displayName: 'escaneos de recibos al mes', limitType: 'quantity', valores: { FREE: 10, PLUS: 30, PRO: 100 } },
  { variableName: 'capullosSemana', displayName: 'capullos por semana para salvar tu racha', limitType: 'quantity', valores: { FREE: 0, PLUS: 1, PRO: 2 } },
];

/** Precios en COP: mensual y anual (el anual trae unos 2 meses gratis). */
export const KIRI_PLAN_PRECIOS: Record<PlanKiri, { mensual: number; anual: number }> = {
  // KIRI BÁSICO (la fila FREE de la matriz); el paquete base "KIRI FREE" vale 0
  FREE: { mensual: 6900, anual: 69000 },
  PLUS: { mensual: 14900, anual: 139000 },
  PRO: { mensual: 24900, anual: 229000 },
};

/** Variables de un plan, en el formato de UsageLimitVariable. */
export function variablesDelPlan(plan: PlanKiri) {
  return KIRI_PLAN_VARIABLES.map(v => ({
    variableName: v.variableName,
    displayName: v.displayName,
    maxValue: v.valores[plan],
    limitType: v.limitType,
    targetApplication: 'Kiri',
  }));
}
