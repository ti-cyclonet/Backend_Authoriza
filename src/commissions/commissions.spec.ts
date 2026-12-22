import { BadRequestException } from '@nestjs/common';
import {
  commissionFor, normalizeTiers, overlaps, periodOf, planInsertion, planRemoval, shiftPeriod,
} from './commission-rules';
import { CommissionsService } from './commissions.service';

describe('comisiones: periodos', () => {
  it('mes en hora de Colombia y desplazamiento entre años', () => {
    expect(periodOf(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12');
    expect(periodOf(new Date('2027-01-01T06:00:00Z'))).toBe('2027-01');
    expect(shiftPeriod('2027-01', -1)).toBe('2026-12');
    expect(shiftPeriod('2026-11', 3)).toBe('2027-02');
  });

  it('solape de vigencias, con y sin fin', () => {
    expect(overlaps({ validFrom: '2027-01', validTo: null }, { validFrom: '2027-05', validTo: '2027-06' })).toBe(true);
    expect(overlaps({ validFrom: '2027-01', validTo: '2027-04' }, { validFrom: '2027-05', validTo: null })).toBe(false);
  });
});

describe('comisiones: insertar un esquema', () => {
  const vigente = { id: 'a', validFrom: '2026-12', validTo: null };

  it('cierra el vigente sin fin el mes anterior', () => {
    expect(planInsertion([vigente], '2027-03', null)).toEqual({ validTo: null, closePrevious: { id: 'a', validTo: '2027-02' } });
  });

  it('termina el nuevo justo antes del siguiente esquema', () => {
    const futuro = { id: 'b', validFrom: '2027-06', validTo: null };
    const prev = { ...vigente, validTo: '2027-05' };
    expect(planInsertion([prev, futuro], '2027-03', null)).toEqual({
      validTo: '2027-05', closePrevious: { id: 'a', validTo: '2027-02' },
    });
  });

  it('rechaza el mismo mes de inicio, fechas al revés y cruces con el siguiente', () => {
    expect(planInsertion([vigente], '2026-12', null).error).toMatch(/Ya hay un esquema/);
    expect(planInsertion([], '2027-05', '2027-01').error).toMatch(/antes de empezar/);
    const futuro = { id: 'b', validFrom: '2027-06', validTo: null };
    expect(planInsertion([futuro], '2027-03', '2027-08').error).toMatch(/2027-06/);
  });

  it('al borrar un futuro, el anterior hereda su fin', () => {
    const prev = { id: 'a', validFrom: '2026-12', validTo: '2027-02' };
    const borrado = { id: 'b', validFrom: '2027-03', validTo: null };
    expect(planRemoval([prev, borrado], borrado)).toEqual({ id: 'a', validTo: null });
  });
});

describe('comisiones: tramos y cálculo', () => {
  it('exige un tramo por plan y valores coherentes', () => {
    expect(normalizeTiers([{ planKey: 'base', ratePercent: 10 }], ['BASE', 'PRO']).error).toMatch(/PRO/);
    expect(normalizeTiers([{ planKey: 'DEFAULT', ratePercent: 80 }], ['DEFAULT']).error).toMatch(/entre 0 y 50/);
    expect(normalizeTiers([{ planKey: 'DEFAULT', ratePercent: 2, minFee: 500, maxFee: 100 }], ['DEFAULT']).error).toMatch(/tope/);
    expect(normalizeTiers([{ planKey: 'default', ratePercent: 2, maxFee: '' as any }], ['DEFAULT']).tiers).toEqual([
      { planKey: 'DEFAULT', minAmount: 0, maxAmount: null, ratePercent: 2, minFee: 0, maxFee: null, priority: 0 },
    ]);
  });

  it('tasa con tope, redondeada al peso', () => {
    const tiers = normalizeTiers([{ planKey: 'BASE', ratePercent: 10, maxFee: 50000 }, { planKey: 'PRO', ratePercent: 5, maxFee: 50000 }], ['BASE', 'PRO']).tiers!;
    expect(commissionFor(tiers, 'BASE', 150000)).toEqual({ ratePercent: 10, commission: 15000 });
    expect(commissionFor(tiers, 'PRO', 2000000)).toEqual({ ratePercent: 5, commission: 50000 });
    expect(commissionFor(tiers, 'BASE', 0)).toBeNull();
  });
});

/** Servicio con repositorio en memoria y el mes en curso fijo en 2026-12. */
function crear(rows: any[] = []) {
  const store = rows.map((r) => ({ ...r }));
  const repo = {
    find: jest.fn(async ({ where }: any = {}) =>
      store.filter((r) => Object.entries(where || {}).every(([k, v]) => r[k] === v)),
    ),
    findOne: jest.fn(async ({ where }: any) => store.find((r) => r.id === where.id) ?? null),
  };
  const manager = {
    create: jest.fn((_e: any, x: any) => ({ ...x })),
    save: jest.fn(async (_e: any, x: any) => {
      const saved = { id: x.id ?? `id-${store.length + 1}`, updatedAt: new Date(), ...x };
      const i = store.findIndex((r) => r.id === saved.id);
      if (i >= 0) store[i] = saved; else store.push(saved);
      return saved;
    }),
    update: jest.fn(async (_e: any, { id }: any, patch: any) => Object.assign(store.find((r) => r.id === id), patch)),
    delete: jest.fn(async () => undefined),
  };
  const dataSource = { transaction: jest.fn(async (fn: any) => fn(manager)) };
  const service = new CommissionsService(repo as any, dataSource as any);
  jest.spyOn(service, 'currentPeriod').mockReturnValue('2026-12');
  return { service, store, manager };
}

const magenta = (over: any = {}) => ({
  application: 'MAGENTA', concept: 'USO_HERRAMIENTA', name: 'Magenta 2027',
  validFrom: '2027-01', tiers: [{ planKey: 'BASE', ratePercent: 3, maxFee: 12000 }], ...over,
});
const vigenteMagenta = {
  id: '11111111-1111-1111-1111-111111111111', application: 'MAGENTA', concept: 'USO_HERRAMIENTA',
  name: 'Inicial', validFrom: '2026-12', validTo: null, billingThreshold: '12000', packageId: null,
  tiers: [{ planKey: 'BASE', minAmount: '0', maxAmount: null, ratePercent: '2', minFee: '0', maxFee: '10000', priority: 0 }],
};

describe('comisiones: servicio', () => {
  it('crea un esquema futuro y cierra el vigente', async () => {
    const { service, store } = crear([vigenteMagenta]);
    const dto = await service.create(magenta(), 'admin@cyclonet.co');
    expect(dto).toEqual(expect.objectContaining({ validFrom: '2027-01', validTo: null, state: 'FUTURO', editable: true, createdBy: 'admin@cyclonet.co' }));
    expect(store.find((r) => r.id === vigenteMagenta.id).validTo).toBe('2026-12');
  });

  it('no permite cambios retroactivos ni editar el vigente', async () => {
    const { service } = crear([vigenteMagenta]);
    await expect(service.create(magenta({ validFrom: '2026-12' }))).rejects.toThrow(/no son retroactivos/);
    await expect(service.update(vigenteMagenta.id, { name: 'Otro' })).rejects.toThrow(BadRequestException);
    await expect(service.remove(vigenteMagenta.id)).rejects.toThrow(/ya empezó/);
  });

  it('el primero de una app puede empezar en el mes en curso', async () => {
    const { service } = crear();
    const dto = await service.create(magenta({ validFrom: '2026-12' }));
    expect(dto.state).toBe('VIGENTE');
  });

  it('tope mensual por técnico: solo en Magenta, vacío = sin tope, y nunca cero', async () => {
    const { service } = crear([vigenteMagenta]);
    expect((await service.active('MAGENTA', '2026-12')).monthlyCap).toBeNull();
    const dto = await service.create(magenta({ monthlyCap: 50000 }));
    expect(dto.monthlyCap).toBe(50000);
    const futuro = crear([{ ...vigenteMagenta, validFrom: '2027-02', monthlyCap: '50000' }]).service;
    expect((await futuro.update(vigenteMagenta.id, { name: 'Otro' })).monthlyCap).toBe(50000);
    expect((await futuro.update(vigenteMagenta.id, { monthlyCap: '' as any })).monthlyCap).toBeNull();
    await expect(futuro.update(vigenteMagenta.id, { monthlyCap: 0 })).rejects.toThrow(/mayor que cero/);
    await expect(
      crear().service.create(magenta({ application: 'SHOTRA', concept: 'INTERMEDIACION', validFrom: '2026-12', monthlyCap: 50000 })),
    ).rejects.toThrow(/no tiene tope/);
  });

  it('rechaza apps desconocidas', async () => {
    const { service } = crear();
    await expect(service.create(magenta({ application: 'OTRA' }))).rejects.toThrow(/desconocido/);
  });

  it('entrega el vigente por app y mes, y simula el doble cobro', async () => {
    const shotra = {
      ...vigenteMagenta, id: '22222222-2222-2222-2222-222222222222', application: 'SHOTRA', concept: 'INTERMEDIACION',
      tiers: [
        { planKey: 'BASE', minAmount: '0', maxAmount: null, ratePercent: '10', minFee: '0', maxFee: '50000', priority: 0 },
        { planKey: 'PRO', minAmount: '0', maxAmount: null, ratePercent: '5', minFee: '0', maxFee: '50000', priority: 0 },
      ],
    };
    const { service } = crear([vigenteMagenta, shotra]);
    const active = await service.active('magenta', '2027-04');
    expect(active.tiers[0]).toEqual(expect.objectContaining({ ratePercent: 2, maxFee: 10000 }));

    const sim = await service.simulate(150000, 'BASE');
    expect(sim.items.find((i) => i.application === 'SHOTRA')?.commission).toBe(15000);
    expect(sim.items.find((i) => i.application === 'MAGENTA')).toEqual(expect.objectContaining({ planKey: 'BASE', commission: 3000 }));
    expect(sim.shotraPlusMagenta).toEqual({ total: 18000, percent: 12 });
  });
});
