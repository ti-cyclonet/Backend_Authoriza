import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { InternalOrAdminGuard } from '../../notifications/guards/internal-or-admin.guard';
import { CreateInvoiceNumberingDto } from './invoice-numbering.dto';
import { InvoiceNumberingService } from './invoice-numbering.service';

/**
 * Numeración de facturas. La administra FactoNet (→ Configuración) llamando
 * con la x-internal-key; FactoNet ya limita el acceso a adminFactonet.
 */
@Controller('invoice-numberings')
@UseGuards(InternalOrAdminGuard)
export class InvoiceNumberingController {
  constructor(private readonly service: InvoiceNumberingService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Post()
  create(@Body() dto: CreateInvoiceNumberingDto) {
    return this.service.create(dto);
  }

  @Post(':id/activate')
  activate(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.activate(id);
  }

  @Post(':id/deactivate')
  deactivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.deactivate(id);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}
