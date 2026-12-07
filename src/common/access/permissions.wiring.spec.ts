import { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

// JwtStrategy lee JWT_SECRET al cargarse: se fija antes de requerir nada que la use.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba-de-al-menos-32-caracteres';
/* eslint-disable @typescript-eslint/no-var-requires */
const { JwtStrategy } = require('../../auth/strategies/jwt.strategy');
const { jwtConstants } = require('../../auth/constants');
const { SessionOrInternalGuard } = require('../../auth/guards/session-or-internal.guard');
const { AllowRolesGuard } = require('./allow-roles.guard');
const { AccountScope } = require('./account-scope.service');
const { UsersController } = require('../../users/users.controller');
const { UsersService } = require('../../users/users.service');
const { BasicDataService } = require('../../basic-data/basic-data.service');
const { NaturalPersonDataService } = require('../../natural-person-data/natural-person-data.service');
const { LegalEntityDataService } = require('../../legal-entity-data/legal-entity-data.service');
const { UserRolesController } = require('../../user-roles/user-roles.controller');
const { UserRolesService } = require('../../user-roles/user-roles.service');
const { UserDependenciesController } = require('../../user-dependencies/user-dependencies.controller');
const { UserDependenciesService } = require('../../user-dependencies/user-dependencies.service');
const { ContractController } = require('../../contract/contract.controller');
const { ContractService } = require('../../contract/contract.service');
const { RolesController } = require('../../roles/roles.controller');
const { RolesService } = require('../../roles/roles.service');
/* eslint-enable @typescript-eslint/no-var-requires */

/**
 * Las dos guardas globales montadas de verdad (como en app.module) sobre los
 * controladores reales, con servicios simulados: qué puede hacer cada sesión.
 *
 * Cuentas: T (InOut) con su dependiente D y su contrato cT; O, otra cuenta,
 * con su contrato cO y su dependencia depO.
 */
const T = '11111111-1111-4111-8111-111111111111';
const D = '22222222-2222-4222-8222-222222222222';
const O = '33333333-3333-4333-8333-333333333333';
const KEY = 'clave-interna-de-prueba-123';

const db = {
  deps: [{ id: 'depT', principal: T, dependent: D }, { id: 'depO', principal: O, dependent: 'x' }],
  contracts: { cT: T, cO: O } as Record<string, string>,
};
const fakeDataSource = {
  query: async (sql: string, params: any[]) => {
    if (sql.includes('FROM user_dependencies WHERE "principalUserId"')) {
      return db.deps.filter((d) => d.principal === params[0] && d.dependent === params[1]).map(() => ({ '?column?': 1 }));
    }
    if (sql.includes('FROM user_dependencies WHERE id')) {
      return db.deps.filter((d) => d.id === params[0]).map((d) => ({ principalUserId: d.principal }));
    }
    if (sql.includes('FROM contract WHERE id')) {
      return db.contracts[params[0]] ? [{ userId: db.contracts[params[0]] }] : [];
    }
    return [];
  },
};

const ok = async () => ({ ok: true });
const storeContract = (owner: string) => ({
  id: 'c', businessSector: 'restaurante', value: 99000, package: { name: 'INOUT PRO' },
  user: { id: owner, email: 'dueno@x.co', basicData: {
    documentNumber: '123',
    legalEntityData: { businessName: 'La Tienda', contactPhone: '300', contactEmail: 't@x.co', taxId: '900' },
    naturalPersonData: null,
  } },
});

describe('permisos por rol y por cuenta (fase 3)', () => {
  let app: INestApplication;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (sub: string, rol: string, tenantId = sub) => `Bearer ${jwt.sign({ sub, rol, tenantId })}`;
  const shotra = token('44444444-4444-4444-8444-444444444444', 'userShotra');
  const inoutT = token(T, 'adminInout');
  const operatorT = token(D, 'operatorInout', T);
  const admin = token('55555555-5555-4555-8555-555555555555', 'adminAuthoriza');
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.INTERNAL_API_KEY = KEY;
    const mod = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [UsersController, UserRolesController, UserDependenciesController, ContractController, RolesController],
      providers: [
        JwtStrategy,
        AccountScope,
        { provide: DataSource, useValue: fakeDataSource },
        { provide: JwtService, useValue: jwt },
        { provide: UsersService, useValue: { findOne: async (id: string) => ({ id }), findAll: async () => [], resetPassword: ok, remove: ok, changePassword: ok } },
        { provide: BasicDataService, useValue: {} },
        { provide: NaturalPersonDataService, useValue: {} },
        { provide: LegalEntityDataService, useValue: {} },
        { provide: UserRolesService, useValue: { getRoleAvailability: ok, assignRole: ok, findByUser: ok, removeRole: ok, findAll: ok } },
        { provide: UserDependenciesService, useValue: { deactivate: ok, findDependentsWithRoles: ok, findAll: ok } },
        { provide: ContractService, useValue: { findByTenant: async (id: string) => storeContract(id), findAll: ok } },
        { provide: RolesService, useValue: { create: ok, findAll: ok } },
        { provide: APP_GUARD, useClass: SessionOrInternalGuard },
        { provide: APP_GUARD, useClass: AllowRolesGuard },
      ],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  describe('un usuario cualquiera (Shotra)', () => {
    it('no lista usuarios, no restablece contraseñas ni borra', async () => {
      await http().get('/users').set('Authorization', shotra).expect(403);
      await http().post(`/users/${T}/reset-password`).set('Authorization', shotra).expect(403);
      await http().delete(`/users/${T}`).set('Authorization', shotra).expect(403);
    });
    it('no ve a otro usuario ni le cambia la contraseña', async () => {
      await http().get(`/users/${T}`).set('Authorization', shotra).expect(403);
      await http().post(`/users/${T}/change-password`).set('Authorization', shotra)
        .send({ oldPassword: 'a', newPassword: 'Bb1!bbbbbb' }).expect(403);
    });
    it('sí ve su propio perfil', () => http().get('/users/me').set('Authorization', shotra).expect(200));
    it('no crea roles ni toca roles de usuarios', async () => {
      await http().post('/roles').set('Authorization', shotra).send({}).expect(403);
      await http().get('/user-roles/availability/cT').set('Authorization', shotra).expect(403);
    });
    it('no lista contratos', () => http().get('/contracts').set('Authorization', shotra).expect(403));
  });

  describe('el administrador de una cuenta de InOut', () => {
    it('ve a su cuenta y a su dependiente, no a otra cuenta', async () => {
      await http().get(`/users/${T}`).set('Authorization', inoutT).expect(200);
      await http().get(`/users/${D}`).set('Authorization', inoutT).expect(200);
      await http().get(`/users/${O}`).set('Authorization', inoutT).expect(403);
    });
    it('gestiona roles solo con contratos de su cuenta', async () => {
      await http().get('/user-roles/availability/cT').set('Authorization', inoutT).expect(200);
      await http().get('/user-roles/availability/cO').set('Authorization', inoutT).expect(403);
      await http().post('/user-roles/assign').set('Authorization', inoutT).send({ userId: D, roleId: 'r', contractId: 'cT' }).expect(201);
      await http().post('/user-roles/assign').set('Authorization', inoutT).send({ userId: D, roleId: 'r', contractId: 'cO' }).expect(403);
      await http().post('/user-roles/assign').set('Authorization', inoutT).send({ userId: O, roleId: 'r', contractId: 'cT' }).expect(403);
    });
    it('solo toca sus dependencias', async () => {
      await http().patch('/user-dependencies/depT/deactivate').set('Authorization', inoutT).expect(200);
      await http().patch('/user-dependencies/depO/deactivate').set('Authorization', inoutT).expect(403);
      await http().get(`/user-dependencies/principal/${O}/roles`).set('Authorization', inoutT).expect(403);
    });
    it('no administra la plataforma', async () => {
      await http().get('/users').set('Authorization', inoutT).expect(403);
      await http().get('/user-dependencies').set('Authorization', inoutT).expect(403);
    });
    it('un operador de la misma cuenta no gestiona roles', () =>
      http().get('/user-roles/availability/cT').set('Authorization', operatorT).expect(403));
    it('un operador ve los datos de su cuenta (cabecera de InOut)', () =>
      http().get(`/users/${T}`).set('Authorization', operatorT).expect(200));
  });

  describe('administración y otros backends', () => {
    it('el administrador de Authoriza pasa', async () => {
      await http().get('/users').set('Authorization', admin).expect(200);
      await http().get('/user-roles/availability/cO').set('Authorization', admin).expect(200);
    });
    it('la clave interna pasa (cada app aplica sus permisos)', async () => {
      await http().get('/contracts').set('x-internal-key', KEY).expect(200);
      await http().get('/user-roles/availability/cO').set('x-internal-key', KEY).set('Authorization', shotra).expect(200);
    });
  });

  describe('contracts/tenant/:id (tienda pública de InOut)', () => {
    it('sin sesión responde el perfil de tienda, sin datos del contrato', async () => {
      const res = await http().get(`/contracts/tenant/${T}`).expect(200);
      expect(res.body).toEqual({
        businessSector: 'restaurante',
        user: { id: T, basicData: {
          legalEntityData: { businessName: 'La Tienda', contactPhone: '300', contactEmail: 't@x.co' },
          naturalPersonData: null,
        } },
      });
    });
    it('otra cuenta también recibe solo el perfil', async () => {
      const res = await http().get(`/contracts/tenant/${O}`).set('Authorization', inoutT).expect(200);
      expect(res.body.value).toBeUndefined();
      expect(res.body.user.email).toBeUndefined();
    });
    it('la propia cuenta recibe el contrato completo', async () => {
      const res = await http().get(`/contracts/tenant/${T}`).set('Authorization', operatorT).expect(200);
      expect(res.body.value).toBe(99000);
    });
    it('la clave interna recibe el contrato completo', async () => {
      const res = await http().get(`/contracts/tenant/${O}`).set('x-internal-key', KEY).expect(200);
      expect(res.body.package.name).toBe('INOUT PRO');
    });
  });
});
