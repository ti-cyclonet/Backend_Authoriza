import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { UserDependency } from '../user-dependencies/entities/user-dependency.entity';
import { DocumentType } from '../document-types/entities/document-type.entity';
import { BasicData } from './entities/basic-data.entity';
import { LegalEntityData } from '../legal-entity-data/entities/legal-entity-data.entity';
import { NaturalPersonData } from '../natural-person-data/entities/natural-person-data.entity';
import { EinvoiceIssuer } from '../einvoicing/entities/einvoice-issuer.entity';
import {
  BillingProfile,
  isBillingProfileConfigured,
  prefillFromIssuer,
  normalizeBillingProfile,
  profileFromBasicData,
  splitTwo,
  storedDocumentNumber,
} from './billing-profile';

export interface BillingProfileResponse extends BillingProfile {
  /** Usuario de Authoriza al que se le factura (el principal del tenant). */
  userId: string;
  /** true cuando el tenant ya guardó sus datos de facturación. */
  configured: boolean;
}

/**
 * Datos de facturación del tenant. Como las facturas (invoices.service.findAll),
 * se leen y se guardan en el usuario PRINCIPAL: si el tenant es un dependiente
 * activo, se usa su principal.
 */
@Injectable()
export class BillingProfileService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserDependency) private readonly dependencies: Repository<UserDependency>,
    @InjectRepository(DocumentType) private readonly documentTypes: Repository<DocumentType>,
    @Optional() @InjectRepository(EinvoiceIssuer) private readonly issuers?: Repository<EinvoiceIssuer>,
  ) {}

  async principalId(tenantId: string): Promise<string> {
    const dependency = await this.dependencies.findOne({ where: { dependentUserId: tenantId, status: 'ACTIVE' } });
    return dependency ? dependency.principalUserId : tenantId;
  }

  private async loadUser(tenantId: string): Promise<User> {
    const id = await this.principalId(tenantId);
    const user = await this.users.findOne({
      where: { id },
      relations: ['basicData', 'basicData.legalEntityData', 'basicData.naturalPersonData', 'basicData.documentType'],
    });
    if (!user) throw new NotFoundException('No encontramos la cuenta del negocio.');
    return user;
  }

  async get(tenantId: string): Promise<BillingProfileResponse> {
    const user = await this.loadUser(tenantId);
    const configured = isBillingProfileConfigured(user.basicData);
    let profile = profileFromBasicData(user.basicData, user);
    // Sin configurar: si ya llenó sus datos fiscales de facturación electrónica, arrancar con ellos
    if (!configured && this.issuers) {
      const issuer = await this.issuers.findOne({ where: [{ tenantId }, { tenantId: user.id }] }).catch(() => null);
      if (issuer) profile = prefillFromIssuer(profile, issuer, user.basicData);
    }
    return { ...profile, userId: user.id, configured };
  }

  async save(tenantId: string, input: any): Promise<BillingProfileResponse> {
    const { errors, value } = normalizeBillingProfile(input);
    if (errors.length) throw new BadRequestException({ message: errors[0], errors });

    const user = await this.loadUser(tenantId);
    const docType = await this.documentTypes.findOne({ where: { documentType: value.documentType! } });
    if (!docType) throw new BadRequestException('Ese tipo de documento no está disponible.');
    const documentNumber = storedDocumentNumber(value);

    await this.users.manager.transaction(async (m) => {
      // El documento es único en todo el ecosistema (UQ_basic_data_document)
      const taken = await m.getRepository(BasicData).findOne({
        where: {
          documentTypeId: docType.id,
          documentNumber,
          ...(user.basicData?.id ? { id: Not(user.basicData.id) } : {}),
        },
      });
      if (taken) throw new ConflictException('Ese documento ya está registrado en otra cuenta. Escríbenos si es tuyo.');

      let basicData = user.basicData;
      if (!basicData) {
        basicData = await m.save(m.create(BasicData, { strPersonType: value.personType!, strStatus: 'ACTIVE', user }));
        user.basicData = basicData;
        await m.save(User, { id: user.id, basicData } as any);
      }

      await m.update(BasicData, basicData.id, {
        strPersonType: value.personType!,
        documentTypeId: docType.id,
        documentNumber,
        billingAddress: value.address,
        billingCity: value.city,
        billingEmail: value.billingEmail,
        taxRegime: value.taxRegime,
      });

      if (value.personType === 'J') {
        const legal = basicData.legalEntityData;
        const fields = { businessName: value.businessName, contactName: value.contactName || null, contactPhone: value.phone };
        if (legal) await m.update(LegalEntityData, legal.id, fields);
        else await m.save(m.create(LegalEntityData, { ...fields, contactEmail: value.billingEmail, basicData: { id: basicData.id } as BasicData }));
      } else {
        const [firstName, secondName] = splitTwo(value.firstNames);
        const [firstSurname, secondSurname] = splitTwo(value.lastNames);
        const fields = { firstName, secondName, firstSurname, secondSurname, phone: value.phone };
        const natural = basicData.naturalPersonData;
        if (natural) await m.update(NaturalPersonData, natural.id, fields);
        else await m.save(m.create(NaturalPersonData, { ...fields, basicData: { id: basicData.id } as BasicData }));
      }
    });

    return this.get(tenantId);
  }
}
