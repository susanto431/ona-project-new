/** Format angka layar hasil (Indonesia). */
const nf = (min: number, max: number) => new Intl.NumberFormat('id-ID', { minimumFractionDigits: min, maximumFractionDigits: max });

/** 83,57 → "83,6%"; bulat: 77,5 → "78%". */
export const persenTampil = (x: number | null | undefined, bulat = false) =>
  x === null || x === undefined ? '–' : bulat ? `${Math.round(x)}%` : `${nf(0, 1).format(Math.round(x * 10) / 10)}%`;
/** Porsi 0–1 → "39%". */
export const porsi = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
/** "0,44" */
export const dua = (x: number | null | undefined) => (x === null || x === undefined ? '–' : nf(2, 2).format(x));
/** "1,8" */
export const satu = (x: number | null | undefined) => (x === null || x === undefined ? '–' : nf(1, 1).format(x));
