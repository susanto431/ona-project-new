/**
 * Mesin analisis jaringan Gelombang 2 (modul murni, tanpa database dan tanpa NestJS).
 * Pintu utama: `analisisGelombang(data, parameter)`; tampilan agregat: `untukManajemen`, `untukKepalaDivisi`.
 */
export * from './tipe';
export * from './parameter';
export { buatAcak, turunanSeed, kocok, sampelIndeks } from './acak';
export type { Acak } from './acak';
export * from './statistik';
export * from './graf';
export * from './ukuran';
export * from './peran';
export * from './permutasi';
export * from './pola';
export * from './warna';
export * from './keyakinan';
export * from './kualitas';
export * from './privasi';
export * from './mesin';
export * from './tampilan';
export * from './perubahan';
