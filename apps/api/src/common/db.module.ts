import { DynamicModule, Global, Module } from '@nestjs/common';
import type { Db, DbHandle } from '../db/client';

export const DB = Symbol('DB');
export type { Db };

@Global()
@Module({})
export class DbModule {
  static forRoot(handle: DbHandle): DynamicModule {
    return { module: DbModule, providers: [{ provide: DB, useValue: handle.db }], exports: [DB] };
  }
}
