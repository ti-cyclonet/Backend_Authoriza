import {
  Controller,
  Post,
  Body,
  Get,
  Param,
  Put,
  Delete,
  Query,
  Patch,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { ContractService } from './contract.service';
import { CreateContractDto } from './dto/create-contract.dto';
import { UpdateContractDto } from './dto/update-contract.dto';
import { PaginationDto } from 'src/common/dtos/pagination.dto';
import { Public } from '../auth/decorators/public.decorator';
import { InternalKeyGuard, isInternalRequest } from '../common/guards/internal-key.guard';
import { AllowRoles, BILLING_ADMINS, hasRole } from '../common/access/roles';
import { AccountScope } from '../common/access/account-scope.service';
import { JwtService } from '@nestjs/jwt';
import { storeProfileOf } from './store-profile';

@Controller('contracts')
export class ContractController {
  constructor(
    private readonly contractService: ContractService,
    private readonly scope: AccountScope,
    private readonly jwtService: JwtService,
  ) {}

  @AllowRoles(...BILLING_ADMINS)
  @Post()
  create(@Body() dto: CreateContractDto, @Req() req: any) {
    const session: any = this.jwtService.decode(String(req.headers?.authorization || '').replace(/^Bearer /, ''));
    return this.contractService.create(dto, session?.email);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post(':id/pdf')
  async uploadPDF(
    @Param('id') contractId: string,
    @Body() body: { pdfBuffer: string },
    @Req() req: any,
  ) {
    const pdfBuffer = Buffer.from(body.pdfBuffer, 'base64');
    const pdfUrl = await this.contractService.uploadContractPDF(contractId, pdfBuffer, req.user?.id);
    return { pdfUrl };
  }

  /**
   * PDF del contrato: solo con sesión y si el contrato es de la cuenta del
   * usuario (o es administrador de facturación). Antes era público.
   */
  @Get(':id/pdf/download')
  async downloadPDF(
    @Param('id') contractId: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    await this.scope.assertContractInAccount(req, contractId, BILLING_ADMINS);
    const contract = await this.contractService.findOne(contractId);
    if (!contract.pdfUrl) {
      res.status(404).json({ message: 'PDF not found for this contract' });
      return;
    }

    // Fetch PDF from Cloudinary and stream it
    const response = await fetch(this.contractService.pdfFetchUrl(contract.pdfUrl));
    if (!response.ok) {
      res.status(502).json({ message: 'Could not fetch PDF from storage' });
      return;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const filename = `Contrato_${contract.code || contractId}.pdf`;

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': buffer.length.toString(),
    });
    res.send(buffer);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id/sign')
  async signContract(@Param('id') contractId: string) {
    return this.contractService.signContract(contractId);
  }

  @Post(':id/sign-client')
  async signAsClient(
    @Param('id') contractId: string,
    @Body() body: { signedBy: string },
    @Req() req: any,
  ) {
    const ip = req.headers['x-forwarded-for'] || req.connection?.remoteAddress || req.ip || 'unknown';
    // El firmante es SIEMPRE el usuario del JWT; un userId en el body se ignora.
    return this.contractService.signAsClient(contractId, body.signedBy, ip, req.user?.id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Post(':id/sign-admin')
  async signAsAdmin(
    @Param('id') contractId: string,
    @Body() body: { signedBy: string },
    @Req() req: any,
  ) {
    const ip = req.headers['x-forwarded-for'] || req.connection?.remoteAddress || req.ip || 'unknown';
    // El firmante es SIEMPRE el usuario del JWT; un userId en el body se ignora.
    return this.contractService.signAsAdmin(contractId, body.signedBy, ip, req.user?.id);
  }

  @Get(':id/signatures')
  async getSignatures(@Param('id') contractId: string, @Req() req: any) {
    await this.scope.assertContractInAccount(req, contractId, BILLING_ADMINS);
    return this.contractService.getSignatures(contractId);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id/issue')
  async issueContract(@Param('id') contractId: string, @Req() req: any) {
    return this.contractService.issueContract(contractId, req.user?.id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Get('active')
  findActive() {
    return this.contractService.findActive();
  }

  @AllowRoles(...BILLING_ADMINS)
  @Get('validate-prefix/:codePrefix')
  async validateCodePrefix(@Param('codePrefix') codePrefix: string) {
    try {
      await this.contractService.validateCodePrefixPublic(codePrefix);
      return { isAvailable: true };
    } catch (error) {
      return { isAvailable: false, message: error.message };
    }
  }

  @Get('user/:userId')
  async findByUser(@Param('userId') userId: string, @Req() req: any) {
    await this.scope.assertUserInAccount(req, userId, BILLING_ADMINS);
    return this.contractService.findByUser(userId);
  }

  @Public()
  @Get('tenant/:tenantId/limits')
  findTenantLimits(
    @Param('tenantId') tenantId: string,
    @Query('application') application?: string,
  ) {
    return this.contractService.findTenantLimits(tenantId, application);
  }

  /**
   * Interno (x-internal-key): cuánto paga al mes el tenant por su plan de una
   * app. No es público: es información comercial del cliente.
   */
  @Public()
  @UseGuards(InternalKeyGuard)
  @Get('tenant/:tenantId/plan-cost')
  findTenantPlanCost(
    @Param('tenantId') tenantId: string,
    @Query('application') application?: string,
  ) {
    return this.contractService.findTenantPlanCost(tenantId, application || 'InOut');
  }

  /**
   * Interno (x-internal-key): meses gratis en el contrato pago del tenant
   * (Kiri: premios del programa de invitados).
   */
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('tenant/:tenantId/free-months')
  addFreeMonths(
    @Param('tenantId') tenantId: string,
    @Body() body: { months: number; application?: string },
  ) {
    return this.contractService.addFreeMonths(tenantId, body?.application || 'Kiri', body?.months);
  }

  /**
   * Interno (x-internal-key): descuento (%) en la próxima factura del contrato
   * pago del tenant (Kiri: 10% por amigo activo, hasta 50%).
   */
  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('tenant/:tenantId/invoice-discount')
  addNextInvoiceDiscount(
    @Param('tenantId') tenantId: string,
    @Body() body: { pct: number; maxPct?: number; application?: string },
  ) {
    return this.contractService.addNextInvoiceDiscount(tenantId, body?.application || 'Kiri', body?.pct, body?.maxPct);
  }

  /**
   * Contrato de una cuenta. Público porque la tienda de InOut
   * (marketplace/:tenantId) lo pide sin sesión para mostrar el sector y el
   * contacto del negocio. Solo la propia cuenta, administración y los otros
   * backends reciben el contrato completo; los demás, el perfil de tienda.
   */
  @Public()
  @Get('tenant/:tenantId')
  async findByTenant(@Param('tenantId') tenantId: string, @Req() req: any) {
    const contract = await this.contractService.findByTenant(tenantId);
    if (isInternalRequest(req)) return contract;
    const session = this.optionalSession(req);
    const own = !!session && [session.tenantId, session.sub].includes(contract.user?.id);
    if (own || hasRole({ headers: req.headers, user: session && { id: session.sub, rol: session.rol } }, BILLING_ADMINS)) {
      return contract;
    }
    return storeProfileOf(contract);
  }

  /** JWT válido si viene (ruta pública): nunca falla, devuelve null. */
  private optionalSession(req: any): { sub: string; tenantId?: string; rol?: string } | null {
    const auth = String(req.headers?.authorization || '');
    if (!auth.startsWith('Bearer ')) return null;
    try {
      return this.jwtService.verify(auth.slice(7));
    } catch {
      return null;
    }
  }

  @AllowRoles(...BILLING_ADMINS)
  @Get('package/:packageId')
  findByPackage(@Param('packageId') packageId: string) {
    return this.contractService.findByPackage(packageId);
  }

  @Get(':id')
  async findOne(@Param('id') id: string, @Req() req: any) {
    await this.scope.assertContractInAccount(req, id, BILLING_ADMINS);
    return this.contractService.findOne(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Get()
  findAll(@Query() paginationDto: PaginationDto) {
    return this.contractService.findAll(paginationDto);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id/activate')
  activateContract(@Param('id') id: string) {
    return this.contractService.activateContract(id);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() body: { status: string }) {
    return this.contractService.updateStatus(id, body.status);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateContractDto) {
    return this.contractService.update(id, dto);
  }

  @AllowRoles(...BILLING_ADMINS)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.contractService.remove(id);
  }
}
