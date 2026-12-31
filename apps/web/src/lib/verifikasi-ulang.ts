/**
 * G2 · US-69: verifikasi ulang 60 menit sebelum membuka data dengan identitas peserta.
 *
 * Alur otomatis: `api()` menerima 403 { code: 'perlu_verifikasi_ulang' } → `mintaVerifikasiUlang()` membuka dialog
 * bersama `VerifikasiUlang.vue` (dipasang sekali di App.vue) → kode benar → permintaan semula diulang otomatis.
 * Dibatalkan → permintaan semula gagal dengan ApiError kode 'perlu_verifikasi_ulang' (tampilkan state gagal biasa).
 *
 * Halaman tidak perlu memanggil apa pun selain `get/post` seperti biasa. Untuk meminta kode sebelum memuat data
 * (mis. langkah 1 E10), panggil `await pastikanVerifikasiUlang()`.
 */
import { reactive } from 'vue';

export const verifikasiUlang = reactive({
  /** Dialog sedang tampil. */
  open: false,
  /** Pesan dari server (mengapa kode diminta). */
  pesan: '',
});

let menunggu: Promise<boolean> | null = null;
let selesai: ((ok: boolean) => void) | null = null;

/** Buka dialog kode email. Beberapa permintaan sekaligus berbagi satu dialog. Hasil: true bila kode benar. */
export function mintaVerifikasiUlang(pesan = ''): Promise<boolean> {
  if (menunggu) return menunggu;
  verifikasiUlang.pesan = pesan;
  verifikasiUlang.open = true;
  menunggu = new Promise<boolean>((resolve) => (selesai = resolve));
  return menunggu;
}

/** Dipanggil komponen dialog. */
export function tutupVerifikasiUlang(ok: boolean) {
  verifikasiUlang.open = false;
  const f = selesai;
  menunggu = null;
  selesai = null;
  f?.(ok);
}

/**
 * Periksa izin sebelum membuka layar data dengan identitas; bila habis, dialog kode tampil.
 * Hasil: true bila izin berlaku (jendela 60 menit ikut bergeser), false bila pengguna membatalkan.
 */
export async function pastikanVerifikasiUlang(): Promise<boolean> {
  const { get, ApiError } = await import('./api');
  try {
    await get('/auth/verifikasi-ulang/akses'); // 403 → dialog kode; kode benar → diulang otomatis
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'perlu_verifikasi_ulang') return false;
    throw e;
  }
}

/** Tutup izin data dengan identitas sebelum 60 menit habis (kode diminta lagi saat dibuka berikutnya). */
export async function akhiriVerifikasiUlang() {
  const { post } = await import('./api');
  await post('/auth/verifikasi-ulang/akhiri');
}
