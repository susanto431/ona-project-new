import { HttpException, HttpStatus } from '@nestjs/common';

/** Error dengan kode yang bisa dibaca UI. message = kalimat untuk pengguna (Bahasa Indonesia). */
export class AppError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, extra: Record<string, unknown> = {}) {
    super({ code, message, ...extra }, status);
  }
}
export const notFound = (msg = 'Data tidak ditemukan.') => new AppError(HttpStatus.NOT_FOUND, 'not_found', msg);
export const forbidden = (msg = 'Anda tidak punya akses ke halaman ini.') => new AppError(HttpStatus.FORBIDDEN, 'forbidden', msg);
export const conflict = (code: string, msg: string, extra: Record<string, unknown> = {}) =>
  new AppError(HttpStatus.CONFLICT, code, msg, extra);
export const badRequest = (code: string, msg: string, extra: Record<string, unknown> = {}) =>
  new AppError(HttpStatus.BAD_REQUEST, code, msg, extra);
export const unauthorized = (msg = 'Silakan masuk terlebih dahulu.') => new AppError(HttpStatus.UNAUTHORIZED, 'unauthorized', msg);
export const tooMany = (msg = 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.') =>
  new AppError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', msg);
