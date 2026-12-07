import { Global, Module } from '@nestjs/common';
import { AccountScope } from './account-scope.service';

/** Disponible en todos los módulos sin importarlo (ver roles.ts). */
@Global()
@Module({
  providers: [AccountScope],
  exports: [AccountScope],
})
export class AccessModule {}
