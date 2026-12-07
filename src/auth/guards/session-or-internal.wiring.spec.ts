import { Controller, Get, INestApplication, Req } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { Public } from '../decorators/public.decorator';
import { SessionOrInternalGuard } from './session-or-internal.guard';

// JwtStrategy lee JWT_SECRET al cargarse: se fija antes de requerirla.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba-de-al-menos-32-caracteres';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { JwtStrategy } = require('../strategies/jwt.strategy');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { jwtConstants } = require('../constants');

@Controller('demo')
class DemoController {
  @Public()
  @Get('publica')
  publica() { return { ok: 'publica' }; }

  @Get('privada')
  privada() { return { ok: 'privada' }; }

  @Get('quien')
  quien(@Req() req: any) { return { userId: req.user?.id ?? req.user?.sub ?? null }; }
}

/** La guarda global montada de verdad (APP_GUARD + passport-jwt), como en app.module. */
describe('guarda global montada', () => {
  const KEY = 'clave-interna-de-prueba-123';
  let app: INestApplication;
  beforeAll(async () => {
    process.env.INTERNAL_API_KEY = KEY;
    const mod = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [DemoController],
      providers: [JwtStrategy, { provide: APP_GUARD, useClass: SessionOrInternalGuard }],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  it('una ruta @Public responde sin sesión', () => request(app.getHttpServer()).get('/demo/publica').expect(200));
  it('las demás responden 401 sin sesión', () => request(app.getHttpServer()).get('/demo/privada').expect(401));
  it('con un token falso, 401', () =>
    request(app.getHttpServer()).get('/demo/privada').set('Authorization', 'Bearer x.y.z').expect(401));
  it('con un JWT válido de Authoriza, 200', () => {
    const token = new JwtService({ secret: jwtConstants.secret }).sign({ sub: 'u1', email: 'a@b.co' });
    return request(app.getHttpServer()).get('/demo/privada').set('Authorization', `Bearer ${token}`).expect(200);
  });
  it('con la clave interna, 200', () =>
    request(app.getHttpServer()).get('/demo/privada').set('x-internal-key', KEY).expect(200));
  it('con la clave interna y el token del usuario, la ruta sabe quién es', async () => {
    const token = new JwtService({ secret: jwtConstants.secret }).sign({ sub: 'u1', email: 'a@b.co' });
    const res = await request(app.getHttpServer()).get('/demo/quien')
      .set('x-internal-key', KEY).set('Authorization', `Bearer ${token}`).expect(200);
    expect(res.body.userId).toBe('u1');
  });
  it('con la clave interna y un token inválido, pasa sin usuario', async () => {
    const res = await request(app.getHttpServer()).get('/demo/quien')
      .set('x-internal-key', KEY).set('Authorization', 'Bearer x.y.z').expect(200);
    expect(res.body.userId).toBeNull();
  });
});
