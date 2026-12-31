import { normalizarTratamiento } from '../invoices/tax-treatment';
import { BadRequestException, Injectable, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Repository } from 'typeorm';
import { Package } from './entities/package.entity';
import { CreatePackageDto } from './dto/create-package.dto';
import { UpdatePackageDto } from './dto/update-package.dto';
import { ConfigurationPackage } from 'src/configuration-package/entities/configuration-package.entity';
import { Image } from '../images/entities/image.entity';
import { Rol } from 'src/roles/entities/rol.entity';
import { PaginationDto } from 'src/common/dtos/pagination.dto';
import { ImageService } from 'src/images/image.service';
import { EntityCodeService } from 'src/entity-codes/services/entity-code.service';
import { Contract } from 'src/contract/entities/contract.entity';
import { User } from 'src/users/entities/user.entity';
import { UsageLimitVariablesService } from 'src/usage-limit-variables/usage-limit-variables.service';
import { CreateUsageLimitVariableDto } from 'src/usage-limit-variables/dto/create-usage-limit-variable.dto';
import { v2 as cloudinary } from 'cloudinary';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Límites que ya se aplican pero todavía no se anuncian en las landings: la
 * cobranza de FactoNet se publica cuando estén contratos, facturación
 * recurrente y recordatorios. Al anunciarla, quitar sus variables de aquí.
 */
const NOT_ANNOUNCED = new Set(['nClientesCobro', 'nCobrosMes']);

@Injectable()
export class PackageService {
  constructor(
    @InjectRepository(Package)
    private readonly packageRepository: Repository<Package>,
    private readonly imageService: ImageService,
    private readonly entityCodeService: EntityCodeService,
    @InjectRepository(ConfigurationPackage)
    private readonly configurationRepository: Repository<ConfigurationPackage>,
    @InjectRepository(Image)
    private readonly imageRepository: Repository<Image>,
    @InjectRepository(Contract)
    private readonly contractRepository: Repository<Contract>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly usageLimitVariablesService: UsageLimitVariablesService,
  ) {}

  /**
   * Parses usageLimitVariables from DTO (may come as JSON string in FormData)
   * and validates no duplicate variableNames and no negative maxValues.
   */
  private parseAndValidateUsageLimitVariables(
    raw: CreateUsageLimitVariableDto[] | string | undefined,
  ): CreateUsageLimitVariableDto[] | undefined {
    if (raw === undefined || raw === null) {
      return undefined;
    }

    let variables: CreateUsageLimitVariableDto[];

    // If it comes as a JSON string (FormData), parse it
    if (typeof raw === 'string') {
      try {
        variables = JSON.parse(raw);
      } catch {
        throw new BadRequestException('Invalid JSON in usageLimitVariables');
      }
    } else {
      variables = raw;
    }

    if (!Array.isArray(variables)) {
      throw new BadRequestException('usageLimitVariables must be an array');
    }

    if (variables.length === 0) {
      return variables;
    }

    // Validate no negative maxValues
    for (const variable of variables) {
      if (variable.maxValue < 0) {
        throw new BadRequestException(
          `El valor máximo de la variable '${variable.variableName}' debe ser un entero no negativo`,
        );
      }
    }

    // Validate no duplicate variableNames
    const names = variables.map((v) => v.variableName);
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    if (duplicates.length > 0) {
      throw new BadRequestException(
        `La variable '${duplicates[0]}' está duplicada en este paquete`,
      );
    }

    return variables;
  }

  async create(dto: CreatePackageDto, files: Express.Multer.File[]) {
    // Si viene como string en FormData, convertirlo a array
    if (typeof dto.configurations === 'string') {
      try {
        dto.configurations = JSON.parse(dto.configurations);
      } catch (err) {
        throw new BadRequestException('Invalid JSON in configurations');
      }
    }

    // Parse and validate usageLimitVariables (may come as JSON string in FormData)
    const usageLimitVariables = this.parseAndValidateUsageLimitVariables(
      dto.usageLimitVariables as any,
    );

    // 1) Guardar paquete con código generado
    const code = await this.entityCodeService.generateCode('Package');
    const newPackage = await this.packageRepository.save({
      name: dto.name,
      description: dto.description,
      price: dto.price || 0,
      isBillable: dto.isBillable !== false,
      showInLanding: dto.showInLanding || false,
      displayName: dto.displayName || null,
      displayOrder: dto.displayOrder || 0,
      isHighlighted: dto.isHighlighted || false,
      ctaLabel: dto.ctaLabel || 'Elegir Plan',
      ctaType: dto.ctaType || 'register',
      taxTreatment: normalizarTratamiento(dto.taxTreatment),
      taxNote: dto.taxNote?.trim() || null,
      code,
    });

    // 2) Guardar configuraciones
    if (dto.configurations?.length) {
      const configurationsEntities = await Promise.all(
        dto.configurations.map(async (config) => {
          const rol = await this.configurationRepository.manager.findOne(Rol, {
            where: { id: config.rolId },
          });
          if (!rol) throw new Error(`Rol not found with id: ${config.rolId}`);

          return this.configurationRepository.create({
            price: config.price,
            totalAccount: config.totalAccount,
            package: newPackage,
            rol: rol,
          });
        }),
      );
      await this.configurationRepository.save(configurationsEntities);
    }

    // 3) Subir imágenes
    const imageEntities = [];
    if (files?.length) {
      for (const file of files) {
        const uploadResult = await this.imageService.uploadBuffer(
          file.buffer,
          'packages',
        );

        const imageEntity = this.imageRepository.create({
          fileName: uploadResult.public_id,
          url: uploadResult.secure_url,
          package: newPackage,
        });

        imageEntities.push(imageEntity);
      }

      await this.imageRepository.save(imageEntities);
    }

    // 4) Persistir usageLimitVariables
    let savedVariables = [];
    if (usageLimitVariables && usageLimitVariables.length > 0) {
      savedVariables = await this.usageLimitVariablesService.createForPackage(
        newPackage.id,
        usageLimitVariables,
      );
    }

    return {
      message: 'Package created successfully',
      data: {
        ...newPackage,
        images: imageEntities,
        usageLimitVariables: savedVariables,
      },
    };
  }

  async findAll(paginationDto: PaginationDto) {
    const { limit = 100, offset = 0 } = paginationDto;

    return this.packageRepository.find({
      take: limit,
      skip: offset,
      // Una consulta por relación: en una sola se multiplican las filas y tarda varias veces más
      relationLoadStrategy: 'query',
      relations: [
        'configurations',
        'configurations.rol',
        'configurations.package',
        'images',
        'usageLimitVariables',
      ],
    });
  }

  findOne(id: string) {
    return this.packageRepository.findOne({
      where: { id },
      relations: ['configurations', 'configurations.rol', 'usageLimitVariables', 'images'],
    });
  }

  async update(id: string, updatePackageDto: UpdatePackageDto) {
    const { images, usageLimitVariables: rawVariables, ...packageData } = updatePackageDto;

    // 1) Actualizar solo datos del paquete (exclude nested relations)
    const { configurations, ...scalarPackageData } = packageData as any;
    // '' (sin definir) se guarda como null
    if ('taxTreatment' in scalarPackageData) scalarPackageData.taxTreatment = normalizarTratamiento(scalarPackageData.taxTreatment);
    if ('taxNote' in scalarPackageData) scalarPackageData.taxNote = scalarPackageData.taxNote?.trim() || null;
    if (Object.keys(scalarPackageData).length > 0) {
      await this.packageRepository.update(id, scalarPackageData);
    }

    // 2) Manejar imágenes si vienen
    if (images && images.length > 0) {
      const imageEntities = await Promise.all(
        images.map((urlOrBase64) =>
          this.imageRepository.create({
            fileName: `pkg_${Date.now()}`,
            url: urlOrBase64,
            package: { id },
          }),
        ),
      );
      await this.imageRepository.save(imageEntities);
    }

    // 3) Reemplazar usageLimitVariables si vienen (delete + insert)
    const parsedVariables = this.parseAndValidateUsageLimitVariables(
      rawVariables as any,
    );
    if (parsedVariables !== undefined) {
      await this.usageLimitVariablesService.replaceForPackage(id, parsedVariables);
    }

    // 4) Reemplazar configurations si vienen (delete + insert)
    if (configurations && Array.isArray(configurations) && configurations.length > 0) {
      // Eliminar configuraciones existentes
      await this.configurationRepository.delete({ package: { id } });

      // Crear nuevas configuraciones
      const newConfigurations = await Promise.all(
        configurations.map(async (config) => {
          const rol = await this.configurationRepository.manager.findOne(Rol, {
            where: { id: config.rolId },
          });
          if (!rol) throw new BadRequestException(`Rol not found with id: ${config.rolId}`);

          return this.configurationRepository.create({
            price: config.price,
            totalAccount: config.totalAccount,
            package: { id } as any,
            rol: rol,
          });
        }),
      );
      await this.configurationRepository.save(newConfigurations);
    }

    return this.findOne(id);
  }

  async remove(id: string) {
    const pkg = await this.packageRepository.findOne({
      where: { id },
      relations: ['contracts', 'images']
    });

    if (!pkg) {
      throw new BadRequestException('No se encontró el plan.');
    }

    // Borrar el plan borra en cascada sus contratos y los roles ligados a ellos:
    // no se permite si tiene alguno, en cualquier estado (también los eliminados)
    const contracts = await this.contractRepository.count({
      where: { package: { id } },
      withDeleted: true,
    });

    if (contracts > 0) {
      throw new ConflictException(
        `No se puede eliminar "${pkg.name}": tiene ${contracts} contrato(s), contando los cancelados y suspendidos. Eliminarlo borraría también ese historial.`,
      );
    }

    // Eliminar imágenes de Cloudinary
    if (pkg.images?.length > 0) {
      for (const image of pkg.images) {
        try {
          await cloudinary.uploader.destroy(image.fileName);
        } catch (error) {
          console.warn(`Failed to delete image ${image.fileName}:`, error.message);
        }
      }
    }

    await this.packageRepository.remove(pkg);
    return { message: 'Plan eliminado correctamente.' };
  }

  async findContractedByUser(userId: string) {
    const contracts = await this.contractRepository.find({
      where: { 
        user: { id: userId }
      },
      relations: ['package', 'package.configurations', 'package.configurations.rol']
    });

    // Eliminar duplicados usando un Map
    const uniquePackages = new Map();
    
    contracts.forEach(contract => {
      if (contract.package && !uniquePackages.has(contract.package.id)) {
        uniquePackages.set(contract.package.id, {
          ...contract.package,
          contractDate: contract.createdAt,
          expirationDate: contract.endDate,
          roles: contract.package.configurations?.map(config => config.rol) || []
        });
      }
    });

    return Array.from(uniquePackages.values());
  }

  async checkNameExists(name: string): Promise<boolean> {
    const existing = await this.packageRepository.findOne({
      where: {
        name: ILike(name),
      },
    });

    return !!existing;
  }

  /**
   * Returns packages visible in the landing page.
   * Public endpoint — no authentication required.
   * Filters by package.targetApplication if provided, then by usageLimitVariables.targetApplication.
   */
  async findForLanding(application?: string) {
    const whereCondition: any = { showInLanding: true };
    if (application) {
      whereCondition.targetApplication = application;
    }

    const packages = await this.packageRepository.find({
      where: whereCondition,
      relations: ['usageLimitVariables', 'images'],
      order: { displayOrder: 'ASC' },
    });

    return packages.map(pkg => {
      // Generar features automáticamente desde usageLimitVariables
      // Orden en la tarjeta: funciones, cantidades y al final la duración
      const rank = (v: { variableName: string; limitType: string }) =>
        v.variableName === 'nDiasUso' ? 2 : v.limitType === 'feature' ? 0 : 1;
      const variables = (pkg.usageLimitVariables || [])
        .filter(v => !application || v.targetApplication.toLowerCase() === application.toLowerCase())
        .filter(v => !NOT_ANNOUNCED.has(v.variableName))
        .map((v, i) => ({ v, i }))
        .sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i)
        .map(({ v }) => v);

      const features = variables
        .map(v => {
          // Variable de días de uso: formato especial
          if (v.variableName === 'nDiasUso') {
            if (v.maxValue === 0) return null; // No mostrar si es 0
            return `Disponible por ${v.maxValue} días`;
          }
          // Feature type: show as enabled/disabled
          if (v.limitType === 'feature') {
            if (v.maxValue === 1) return v.displayName;
            return null; // Don't show disabled features
          }
          // Quantity type: show count
          if (v.maxValue === 0) {
            // En Kiri, 0 en una cantidad significa "no incluido" (p. ej. bolsillos compartidos en FREE)
            if (v.targetApplication?.toLowerCase() === 'kiri') return null;
            return `${v.displayName}: Ilimitado`;
          }
          if (v.maxValue >= 999999) {
            return v.targetApplication?.toLowerCase() === 'kiri'
              ? `Sin límite de ${v.displayName}`
              : `${v.displayName} Ilimitados`;
          }
          return `${v.maxValue} ${v.displayName}`;
        })
        .filter(f => f !== null);

      // Para comparar planes en la landing: cada función (incluida o no) y
      // cada cantidad con su valor; sin la duración de la prueba.
      const comparison = variables
        .filter(v => v.variableName !== 'nDiasUso')
        .map(v => ({
          key: v.variableName,
          label: v.displayName,
          kind: v.limitType === 'feature' ? 'feature' : 'quantity',
          included: v.limitType === 'feature' ? v.maxValue === 1 : true,
          value: v.limitType === 'feature' ? null
            : v.maxValue === 0 || v.maxValue >= 999999 ? 'Ilimitado' : String(v.maxValue),
        }));
      const trialDays = variables.find(v => v.variableName === 'nDiasUso')?.maxValue || null;

      return {
        packageId: pkg.id,
        displayName: pkg.displayName || pkg.name,
        name: pkg.name,
        description: pkg.description,
        price: Number(pkg.price),
        annualPrice: pkg.annualPrice != null ? Number(pkg.annualPrice) : null,
        isHighlighted: pkg.isHighlighted,
        displayOrder: pkg.displayOrder,
        badge: pkg.badge || null,
        features,
        comparison,
        trialDays,
        ctaLabel: pkg.ctaLabel || 'Elegir Plan',
        ctaType: pkg.ctaType || 'register',
        images: pkg.images?.map(img => img.url) || [],
      };
    });
  }
}
