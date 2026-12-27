/** Format tanggal panjang WIB untuk layar responden: "Selasa, 19 Jan 2027 pukul 17.00". */
const TZ = 'Asia/Jakarta';
export function tanggalPanjang(d: string | Date | null | undefined): string {
  if (!d) return '';
  const x = new Date(d);
  const tgl = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(x);
  const jam = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(x).replace(':', '.');
  return `${tgl} pukul ${jam}`;
}
/** "19 Jan 2027 pukul 17.00" */
export function tanggalPendek(d: string | Date | null | undefined): string {
  if (!d) return '';
  const x = new Date(d);
  const tgl = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(x);
  const jam = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(x).replace(':', '.');
  return `${tgl} pukul ${jam}`;
}
