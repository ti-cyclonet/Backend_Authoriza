import { NotificationsService } from './notifications.service';
import { PLANTILLA_CITA_KOTIZA } from './plantilla-cita-kotiza';

/** La plantilla que usa la agenda de Kotiza (sus variables las manda Kotiza en src/lib/avisos.ts). */
describe('correo de citas de Kotiza', () => {
  const VARIABLES = ['asunto', 'encabezado', 'titulo', 'texto', 'fecha', 'boton', 'url', 'pie', 'year'];

  const montar = () => {
    const filas: any[] = [];
    const repo = {
      findOne: jest.fn(async ({ where }: any) => filas.find((f) => f.code === where.code) ?? null),
      create: (x: any) => x,
      save: jest.fn(async (x: any) => { filas.push(x); return x; }),
      update: jest.fn(),
    };
    const send = jest.fn().mockResolvedValue(true);
    return { filas, send, service: new NotificationsService(repo as any, { send } as any) };
  };

  it('se siembra una sola vez y queda activa', async () => {
    const { service, filas } = montar();
    await service.sembrarPlantillasFacturacion();
    await service.sembrarPlantillasFacturacion();
    expect(filas.filter((f) => f.code === 'KOTIZA_CITA')).toEqual([expect.objectContaining({ isActive: true })]);
  });

  it('se envía completa, sin variables sueltas, y su costo va a Kotiza', async () => {
    const { service, send } = montar();
    await service.sembrarPlantillasFacturacion();
    const variables = Object.fromEntries(VARIABLES.map((v) => [v, `valor-${v}`]));
    await service.sendEmail({ to: 'a@prueba.co', templateCode: 'KOTIZA_CITA', tenantId: 't1', variables });
    const [to, asunto, html, meta] = send.mock.calls[0];
    expect([to, asunto]).toEqual(['a@prueba.co', 'valor-asunto']);
    expect(html).not.toContain('{{');
    for (const v of VARIABLES.filter((x) => x !== 'asunto')) expect(html).toContain(`valor-${v}`);
    expect(meta).toEqual({ application: 'Kotiza', tenantId: 't1' });
  });

  it('no usa variables que Kotiza no manda', () => {
    const usadas = [...(PLANTILLA_CITA_KOTIZA.subject + PLANTILLA_CITA_KOTIZA.htmlBody).matchAll(/{{(\w+)}}/g)].map((m) => m[1]);
    expect(new Set(usadas)).toEqual(new Set(VARIABLES));
  });
});
