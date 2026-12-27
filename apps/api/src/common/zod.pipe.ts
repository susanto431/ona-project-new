import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';

/** Validasi body/query dengan Zod. Pesan error dikembalikan per field untuk ringkasan error di UI. */
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (!r.success) {
      const fields: Record<string, string> = {};
      for (const i of r.error.issues) {
        const k = i.path.join('.') || '_';
        if (!fields[k]) fields[k] = i.message;
      }
      throw new BadRequestException({ code: 'validation', message: 'Periksa isian yang ditandai.', fields });
    }
    return r.data;
  }
}
