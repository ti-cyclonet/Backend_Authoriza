import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards, Query, Request, UseInterceptors, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InvoicesService } from './invoices.service';
import { InvoiceGeneratorService } from './invoice-generator.service';
import { InvoiceSweepService } from './invoice-sweep.service';
import { InvoiceLifecycleCron } from './invoice-lifecycle.cron';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { UpdateInvoiceDto } from './dto/update-invoice.dto';
import { RegisterPaymentDto } from './dto/register-payment.dto';
import { InternalOrAdminGuard } from '../notifications/guards/internal-or-admin.guard';
import { CloudinaryService } from '../cloudinary/cloudinary.service';

/**
 * Facturas del ecosistema. Antes varias rutas eran públicas (listar todas,
 * cambiar estado, registrar/confirmar pagos) porque FactoNet las llamaba sin
 * credenciales. Ahora todo el controlador exige la `x-internal-key` de otro
 * servicio (FactoNet, Shotra) o la sesión de un administrador de Authoriza;
 * los clientes llegan siempre a través de FactoNet, que filtra por su tenant.
 */
@Controller('invoices')
@UseGuards(InternalOrAdminGuard)
export class InvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly invoiceGeneratorService: InvoiceGeneratorService,
    private readonly invoiceSweepService: InvoiceSweepService,
    private readonly invoiceLifecycleCron: InvoiceLifecycleCron,
    private readonly cloudinaryService: CloudinaryService
  ) {}

  @Post()
  create(@Body() createInvoiceDto: CreateInvoiceDto) {
    return this.invoicesService.create(createInvoiceDto);
  }

  @Get()
  async findAll(@Query('tenantId') tenantId?: string) {
    const result = await this.invoicesService.findAll(tenantId);
    console.log(`[InvoicesController] findAll returning ${result.length} invoices for tenantId: ${tenantId}`);
    return result;
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.invoicesService.findOne(+id);
  }

  @Get(':id/voucher-url')
  async getVoucherSignedUrl(@Param('id') id: string) {
    return this.invoicesService.getVoucherSignedUrl(+id);
  }

  @Get('user/:userId')
  findByUser(@Param('userId') userId: string) {
    return this.invoicesService.findByUser(userId);
  }

  /** Facturas de una app para una cuenta (Kiri: vista previa en Mi plan) */
  @Get('tenant/:tenantId/application/:application')
  findForApplication(
    @Param('tenantId') tenantId: string,
    @Param('application') application: string,
    @Query('limit') limit?: string,
  ) {
    return this.invoicesService.findForApplication(tenantId, application, Number(limit) || 24);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateInvoiceDto: UpdateInvoiceDto) {
    return this.invoicesService.update(+id, updateInvoiceDto);
  }

  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() body: { status: string }) {
    return this.invoicesService.updateStatus(+id, body.status);
  }

  @Post(':id/register-payment')
  @UseInterceptors(FileInterceptor('voucher'))
  async registerPayment(
    @Param('id') id: string,
    @Body() dto: RegisterPaymentDto,
    @UploadedFile() file?: Express.Multer.File
  ) {
    let voucherUrl: string | undefined = dto.paymentVoucherUrl;

    // Antes de subir la imagen: el soporte no puede estar ya usado en otra factura
    await this.invoicesService.assertReferenceUnused(+id, dto.paymentReference);

    // If a file was uploaded, upload to Cloudinary
    if (file) {
      const uploadResult = await this.cloudinaryService.uploadImage(file, 'payment-vouchers');
      voucherUrl = uploadResult.secure_url;
    }

    return this.invoicesService.registerPayment(+id, dto.paymentDate, dto.paidAmount, voucherUrl, dto.paymentReference);
  }

  /** ¿La referencia ya se usó en el pago de otra factura? Para avisar antes de enviar. */
  @Get(':id/payment-reference/check')
  async checkPaymentReference(@Param('id') id: string, @Query('ref') ref: string) {
    const use = await this.invoicesService.findReferenceUse(+id, ref);
    return { used: !!use, message: use?.message ?? null };
  }

  @Post(':id/confirm-payment')
  confirmPayment(@Param('id') id: string) {
    return this.invoicesService.confirmPayment(+id);
  }

  @Post(':id/reject-payment')
  rejectPayment(@Param('id') id: string, @Body() body: { reason?: string }) {
    return this.invoicesService.rejectPayment(+id, body.reason);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.invoicesService.remove(+id);
  }

  @Post('generate/:contractId')
  generateForContract(@Param('contractId') contractId: string) {
    return this.invoiceGeneratorService.generateInvoiceForContract(contractId.trim());
  }

  @Get('contract/:contractId')
  findByContract(@Param('contractId') contractId: string) {
    return this.invoicesService.findByContract(contractId.trim());
  }

  @Post('test-generate/:contractId')
  async testGenerate(@Param('contractId') contractId: string) {
    try {
      const cleanId = contractId.trim();
      const invoice = await this.invoiceGeneratorService.generateInvoiceForContract(cleanId);
      return { success: true, invoice, message: 'Invoice generated successfully' };
    } catch (error) {
      return { success: false, error: error.message, message: 'Generation failed' };
    }
  }

  @Post('sweep')
  async sweepInvoices() {
    console.log('Sweep endpoint called');
    return await this.invoiceSweepService.sweepAndGenerateInvoices();
  }

  @Post('lifecycle-check')
  async lifecycleCheck() {
    console.log('Lifecycle check endpoint called');
    await this.invoiceLifecycleCron.handleInvoiceLifecycle();
    return { message: 'Invoice lifecycle check completed' };
  }

  @Get('check-period')
  checkInvoicesInPeriod(@Query('startDate') startDate: string, @Query('endDate') endDate: string) {
    return this.invoicesService.checkInvoicesInPeriod(startDate, endDate);
  }

  @Get('profit-report')
  getProfitReport(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('contractId') contractId?: string
  ) {
    return this.invoicesService.getProfitReport(startDate, endDate, contractId);
  }

  @Get('test')
  testEndpoint() {
    return { message: 'Authoriza backend is running', timestamp: new Date() };
  }
}