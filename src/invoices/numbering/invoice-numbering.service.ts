import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { EntityCodeService } from '../../entity-codes/services/entity-code.service';
import { Invoice } from '../entities/invoice.entity';
import { CreateInvoiceNumberingDto } from './invoice-numbering.dto';
import { InvoiceNumbering, NumberingSnapshot, formatInvoiceCode, snapshotOf } from './invoice-numbering.entity';

/** Fecha de hoy en Bogotá (YYYY-MM-DD), para comparar con la vigencia. */
export function hoyBogota(now = new Date()): string {
  return new Date(now.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

/** Reglas de una numeración nueva. Devuelve los problemas (vacío = válida). */
export function problemasDeNumeracion(d: CreateInvoiceNumberingDto): string[] {
  const p: string[] = [];
  if (d.rangeTo < d.rangeFrom) p.push('El número final del rango debe ser mayor o igual al inicial.');
  const next = d.nextNumber ?? d.rangeFrom;
  if (next < d.rangeFrom || next > d.rangeTo) p.push('El próximo número debe estar dentro del rango.');
  if (d.kind === 'DIAN') {
    if (!d.resolutionNumber?.trim()) p.push('Falta el número de la resolución DIAN.');
    if (!d.resolutionDate) p.push('Falta la fecha de la resolución DIAN.');
    if (!d.validFrom || !d.validTo) p.push('Falta la vigencia (desde y hasta) de la resolución.');
    else if (d.validTo < d.validFrom) p.push('La vigencia termina antes de empezar.');
  }
  return p;
}

/** Por qué una numeración no puede emitir hoy (null = puede). */
export function bloqueoParaEmitir(n: Pick<InvoiceNumbering, 'kind' | 'nextNumber' | 'rangeTo' | 'validFrom' | 'validTo'>, hoy: string): string | null {
  if (n.nextNumber > n.rangeTo) return 'Se agotó el rango de numeración de facturas.';
  if (n.kind === 'DIAN') {
    if (n.validFrom && hoy < n.validFrom) return 'La resolución DIAN todavía no está vigente.';
    if (n.validTo && hoy > n.validTo) return 'La resolución DIAN de numeración está vencida.';
  }
  return null;
}

@Injectable()
export class InvoiceNumberingService {
  constructor(
    @InjectRepository(InvoiceNumbering) private readonly repo: Repository<InvoiceNumbering>,
    @InjectRepository(Invoice) private readonly invoices: Repository<Invoice>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly entityCodeService: EntityCodeService,
  ) {}

  async list() {
    const hoy = hoyBogota();
    const rows = await this.repo.find({ order: { createdAt: 'DESC' } });
    const usos = await this.usosPorNumeracion();
    return rows.map((n) => ({
      ...n,
      used: (usos.get(n.id) || 0) > 0,
      remaining: Math.max(0, n.rangeTo - n.nextNumber + 1),
      nextCode: n.nextNumber <= n.rangeTo ? formatInvoiceCode(n.prefix, n.nextNumber, n.digitLength) : null,
      blocked: bloqueoParaEmitir(n, hoy),
    }));
  }

  async create(dto: CreateInvoiceNumberingDto) {
    const problemas = problemasDeNumeracion(dto);
    if (problemas.length) throw new BadRequestException(problemas.join(' '));
    const prefix = (dto.prefix || '').toUpperCase();
    const nextNumber = dto.nextNumber ?? dto.rangeFrom;
    const digitLength = dto.digitLength ?? (dto.kind === 'DIAN' ? 0 : 5);
    await this.assertCodigoLibre(prefix, nextNumber, digitLength);
    // Si se pide activarla, validar antes de guardar: así un error no deja
    // creada una numeración que el usuario cree que no se guardó.
    if (dto.activate) {
      const bloqueo = bloqueoParaEmitir({ kind: dto.kind, nextNumber, rangeTo: dto.rangeTo, validFrom: dto.validFrom ?? null, validTo: dto.validTo ?? null }, hoyBogota());
      if (bloqueo) throw new BadRequestException(`${bloqueo} Créala sin activarla y actívala cuando esté vigente.`);
    }

    const n = this.repo.create({
      kind: dto.kind, prefix, rangeFrom: dto.rangeFrom, rangeTo: dto.rangeTo, nextNumber, digitLength,
      resolutionNumber: dto.kind === 'DIAN' ? dto.resolutionNumber!.trim() : null,
      resolutionDate: dto.kind === 'DIAN' ? dto.resolutionDate! : null,
      validFrom: dto.kind === 'DIAN' ? dto.validFrom! : null,
      validTo: dto.kind === 'DIAN' ? dto.validTo! : null,
      notes: dto.notes?.trim() || null,
      active: false,
    });
    const saved = await this.repo.save(n);
    if (dto.activate) await this.activate(saved.id);
    return this.repo.findOneByOrFail({ id: saved.id });
  }

  /** Activa una numeración y desactiva las demás (solo una a la vez). */
  async activate(id: string) {
    const n = await this.repo.findOneBy({ id });
    if (!n) throw new NotFoundException('Numeración no encontrada.');
    const bloqueo = bloqueoParaEmitir(n, hoyBogota());
    if (bloqueo) throw new BadRequestException(bloqueo);
    await this.dataSource.transaction(async (m) => {
      await m.update(InvoiceNumbering, { active: true }, { active: false });
      await m.update(InvoiceNumbering, { id }, { active: true });
    });
    return this.repo.findOneByOrFail({ id });
  }

  /** Deja de usar la numeración activa: se vuelve al consecutivo DF de siempre. */
  async deactivate(id: string) {
    const res = await this.repo.update({ id }, { active: false });
    if (!res.affected) throw new NotFoundException('Numeración no encontrada.');
    return this.repo.findOneByOrFail({ id });
  }

  /** Solo se borra si nunca se usó. */
  async remove(id: string) {
    const n = await this.repo.findOneBy({ id });
    if (!n) throw new NotFoundException('Numeración no encontrada.');
    if ((await this.usosPorNumeracion()).get(id)) throw new ConflictException('Esta numeración ya se usó en facturas; no se puede borrar. Desactívala.');
    await this.repo.delete({ id });
    return { deleted: true };
  }

  /**
   * Siguiente código de factura. Con una numeración activa, toma el número
   * con bloqueo de fila (dos facturas a la vez no reciben el mismo) y
   * devuelve la foto que se guarda en la factura. Sin numeración activa,
   * usa el consecutivo DF de entity_codes, como siempre.
   */
  async nextCode(): Promise<{ code: string; numbering: NumberingSnapshot | null }> {
    const result = await this.dataSource.transaction(async (m: EntityManager) => {
      const n = await m.getRepository(InvoiceNumbering)
        .createQueryBuilder('n')
        .setLock('pessimistic_write')
        .where('n.active = true')
        .getOne();
      if (!n) return null;
      const bloqueo = bloqueoParaEmitir(n, hoyBogota());
      if (bloqueo) throw new BadRequestException(`${bloqueo} Actualiza la numeración en FactoNet → Configuración.`);
      // Salta códigos que ya existan (p. ej. una interna "DF" que retoma el
      // consecutivo de antes): el código de factura es único.
      let next = n.nextNumber;
      let code = formatInvoiceCode(n.prefix, next, n.digitLength);
      while (await m.exists(Invoice, { where: { code } })) {
        next += 1;
        if (next > n.rangeTo) throw new BadRequestException('Se agotó el rango de numeración de facturas. Actualiza la numeración en FactoNet → Configuración.');
        code = formatInvoiceCode(n.prefix, next, n.digitLength);
      }
      await m.update(InvoiceNumbering, { id: n.id }, { nextNumber: next + 1 });
      return { code, numbering: snapshotOf(n) };
    });
    if (result) return result;
    // Consecutivo DF de siempre; si una numeración interna "DF" ya usó ese
    // código mientras estuvo activa, se sigue al próximo libre.
    for (let i = 0; i < 1000; i++) {
      const code = await this.entityCodeService.generateCode('Invoice');
      if (!(await this.invoices.exists({ where: { code } }))) return { code, numbering: null };
    }
    throw new ConflictException('No se encontró un número de factura libre en el consecutivo DF.');
  }

  /** Cuántas facturas salieron con cada numeración. */
  private async usosPorNumeracion(): Promise<Map<string, number>> {
    const rows: { id: string; n: string }[] = await this.invoices
      .createQueryBuilder('i')
      .select("i.numbering->>'id'", 'id')
      .addSelect('COUNT(*)', 'n')
      .where('i.numbering IS NOT NULL')
      .groupBy("i.numbering->>'id'")
      .getRawMany();
    return new Map(rows.map((r) => [r.id, Number(r.n)]));
  }

  private async assertCodigoLibre(prefix: string, n: number, digitLength: number) {
    const code = formatInvoiceCode(prefix, n, digitLength);
    if (await this.invoices.exists({ where: { code } })) {
      throw new ConflictException(`Ya existe una factura ${code}. Elige otro prefijo o próximo número.`);
    }
  }
}
