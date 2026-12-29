/** Format angka dan waktu Indonesia (WIB) untuk layar hasil dan laporan PDF. */
const TZ = 'Asia/Jakarta';
type D = Date | string | null | undefined;

const nf = (min: number, max: number) => new Intl.NumberFormat('id-ID', { minimumFractionDigits: min, maximumFractionDigits: max });

/** 83,6 → "83,6%"; 78 → "78%". */
export const persen1 = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${nf(0, 1).format(Math.round(x * 10) / 10)}%`);
/** Persen bulat dari 0–100: "78%". */
export const persenBulat = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${Math.round(x)}%`);
/** Porsi 0–1 → "39%". */
export const porsi = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
/** "0,44" */
export const desimal = (x: number | null | undefined, d = 2) => (x === null || x === undefined ? '–' : nf(d, d).format(x));
/** "1,8" */
export const satuDesimal = (x: number | null | undefined) => desimal(x, 1);
export const ribuan = (x: number) => nf(0, 0).format(x);

/** "Senin, 25 Jan 2027" */
export const tglLengkap = (d: D) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—';
/** "25 Jan 2027" */
export const tgl = (d: D) => (d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—');
/** "5 Jan" */
export const tglPendek = (d: D) => (d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(d)) : '—');
/** "10.00" */
export const jam = (d: D) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)).replace(':', '.') : '—';
/** "Senin, 25 Jan 2027 pukul 10.00 WIB" */
export const waktuLengkap = (d: D) => (d ? `${tglLengkap(d)} pukul ${jam(d)} WIB` : '—');
/** "27 Jan 2027 pukul 10.00 WIB" */
export const waktuWib = (d: D) => (d ? `${tgl(d)} pukul ${jam(d)} WIB` : '—');

/** "A, B dan C" */
export const gabung = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);
