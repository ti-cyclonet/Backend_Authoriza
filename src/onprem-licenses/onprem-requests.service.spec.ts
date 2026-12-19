import { OnpremRequestsService, parseOnpremContact, isOnpremSubject, INSTRUCTIVO_FILE } from './onprem-requests.service';
import { installerEmailHtml } from './onprem-installer-email';

/** Repositorio en memoria: lo justo de TypeORM que usa el servicio. */
function memRepo<T extends { id?: string }>(rows: any[] = []) {
  const match = (r: any, where: any) =>
    Object.entries(where || {}).every(([k, v]: [string, any]) =>
      v && typeof v === 'object' && v._type === 'in' ? v._value.includes(r[k]) : r[k] === v);
  let n = 0;
  return {
    rows,
    create: (x: any) => ({ ...x }),
    save: async (x: any) => {
      if (!x.id) { x.id = `id-${++n}`; x.createdAt = new Date(); rows.push(x); }
      return x;
    },
    findOne: async ({ where }: any) => rows.find((r) => match(r, where)) || null,
    find: async ({ where }: any = {}) => rows.filter((r) => match(r, where)),
    count: async ({ where }: any) => rows.filter((r) => match(r, where)).length,
    update: async (where: any, patch: any) => { rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, patch)); },
  };
}

const delivery = {
  version: '2026.12.18', fecha: '2026-12-18', notas: '', sha256: 'a'.repeat(64), bytes: 388158197,
  fileName: 'inout-onprem-2026.12.18.tar.gz', url: 'https://s3.example/descarga?firma=1', signatureUrl: 'https://s3.example/firma',
  urlExpiresAt: new Date(Date.now() + 86400000).toISOString(),
};

function build(opts: { mailOk?: boolean } = {}) {
  const requests = memRepo();
  const licenses = memRepo();
  const trials = { deliverInstaller: jest.fn().mockResolvedValue(delivery) };
  const mail = { send: jest.fn().mockResolvedValue(opts.mailOk !== false) };
  const svc = new OnpremRequestsService(requests as any, licenses as any, trials as any, mail as any);
  return { svc, requests, licenses, trials, mail };
}

const landing = {
  name: 'Alfredo Mamby', email: 'Cliente@Empresa.co', phone: '3144144986', subject: 'InOut en mi servidor',
  message: 'NIT: 901515884\nEmpresa: Cyclonet S. A. S.\n\nQuiero probar InOut en el servidor de mi empresa.',
};

describe('solicitudes de InOut en sitio', () => {
  it('lee NIT y empresa de los campos o, en la landing vieja, del mensaje', () => {
    expect(parseOnpremContact({ nit: '901.515.884-1', company: 'Cyclonet S. A. S.' })).toEqual({ documentNumber: '901515884', customerName: 'Cyclonet S. A. S.' });
    expect(parseOnpremContact(landing)).toEqual({ documentNumber: '901515884', customerName: 'Cyclonet S. A. S.' });
    // La versión anterior dejaba «Mi NIT es:» vacío: no hay con qué emitir
    expect(parseOnpremContact({ message: 'Quiero probar InOut. Mi NIT es: ' })).toBeNull();
    expect(isOnpremSubject('InOut en mi servidor')).toBe(true);
    expect(isOnpremSubject('Quiero una demo')).toBe(false);
  });

  it('registra la solicitud del formulario y no la duplica si el mismo NIT escribe otra vez', async () => {
    const { svc, requests } = build();
    const r = await svc.registerFromLanding(landing);
    expect(r).toMatchObject({ documentNumber: '901515884', customerName: 'Cyclonet S. A. S.', email: 'cliente@empresa.co', status: 'PENDING', source: 'landing' });
    expect(r!.message).toBe('Quiero probar InOut en el servidor de mi empresa.');
    await svc.registerFromLanding({ ...landing, phone: '3000000000' });
    expect(requests.rows).toHaveLength(1);
    expect(requests.rows[0].phone).toBe('3000000000');
  });

  it('ignora los mensajes que no son de InOut en sitio o vienen sin NIT', async () => {
    const { svc, requests } = build();
    expect(await svc.registerFromLanding({ ...landing, subject: 'Quiero una demo', message: 'Hola' })).toBeNull();
    expect(await svc.registerFromLanding({ ...landing, message: 'Mi NIT es: ' })).toBeNull();
    expect(requests.rows).toHaveLength(0);
  });

  it('envía el instalador con el instructivo adjunto, responde a quien lo envió y marca la solicitud', async () => {
    const { svc, mail, trials } = build();
    const r = await svc.registerFromLanding(landing);
    const out = await svc.sendInstaller(r!.id, { note: 'Un gusto saludarte' }, { email: 'admin@cyclonet.co' });

    expect(trials.deliverInstaller).toHaveBeenCalledWith({ documentNumber: '901515884', customerName: 'Cyclonet S. A. S.', email: 'cliente@empresa.co' }, { email: 'admin@cyclonet.co' });
    const [to, subject, html, , attachments, replyTo] = mail.send.mock.calls[0];
    expect(to).toBe('cliente@empresa.co');
    expect(subject).toContain('Cyclonet S. A. S.');
    expect(html).toContain(delivery.url);
    expect(html).toContain('Un gusto saludarte');
    expect(attachments.map((a: any) => a.filename)).toEqual([INSTRUCTIVO_FILE]);
    expect(attachments[0].content.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(replyTo).toBe('admin@cyclonet.co');
    expect(out.emailSent).toBe(true);
    expect(out.request).toMatchObject({ status: 'INSTALLER_SENT', installerSentBy: 'admin@cyclonet.co', installerVersion: '2026.12.18' });
  });

  it('si el correo no sale, devuelve el enlace para enviarlo a mano y la solicitud sigue pendiente', async () => {
    const { svc } = build({ mailOk: false });
    const r = await svc.registerFromLanding(landing);
    const out = await svc.sendInstaller(r!.id);
    expect(out.emailSent).toBe(false);
    expect(out.delivery.url).toBe(delivery.url);
    expect(out.request.status).toBe('PENDING');
  });

  it('al emitir la licencia de prueba la solicitud queda licenciada y sale de las abiertas', async () => {
    const { svc } = build();
    const r = await svc.registerFromLanding(landing);
    await svc.sendInstaller(r!.id);
    await svc.markLicensed('901.515.884-1');
    expect((await svc.list('open'))).toHaveLength(0);
    expect((await svc.list('all'))[0]).toMatchObject({ status: 'LICENSED' });
    expect(await svc.counts()).toEqual({ pending: 0, installerSent: 0 });
  });

  it('no envía a una solicitud descartada', async () => {
    const { svc } = build();
    const r = await svc.registerFromLanding(landing);
    await svc.update(r!.id, { status: 'DISCARDED' });
    await expect(svc.sendInstaller(r!.id)).rejects.toThrow('descartada');
  });

  it('el correo escapa lo que viene del formulario y solo enlaza https', () => {
    const html = installerEmailHtml({
      customerName: '<script>x</script> SAS', contactName: 'Ana "la jefa"', url: 'javascript:alert(1)',
      urlExpiresAt: new Date(), version: '1.0.0', note: '<b>hola</b>',
    });
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('<b>hola</b>');
    expect(html).not.toContain('javascript:alert');
    expect(html).toContain('&lt;script&gt;');
  });
});
