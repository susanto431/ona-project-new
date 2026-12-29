/** Klien API: cookie sesi (HttpOnly) ikut otomatis. Error dikembalikan dalam bentuk ApiError dengan pesan Indonesia. */
import { mintaVerifikasiUlang } from './verifikasi-ulang';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
    public data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

type Opts = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** Jangan buka dialog kode email saat 403 perlu_verifikasi_ulang (dipakai dialog itu sendiri dan pemeriksaan izin). */
  tanpaVerifikasiUlang?: boolean;
};

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: opts.body instanceof FormData || opts.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: opts.body instanceof FormData ? opts.body : opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch {
    throw new ApiError(0, 'network', 'Tidak tersambung ke server. Periksa koneksi internet Anda, lalu coba lagi.');
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* bukan JSON */
  }
  if (!res.ok) {
    // G2 · US-69: data dengan identitas peserta tidak dipakai > 60 menit → minta kode email, lalu ulangi permintaan ini.
    if (res.status === 403 && data.code === 'perlu_verifikasi_ulang' && !opts.tanpaVerifikasiUlang) {
      if (await mintaVerifikasiUlang(typeof data.message === 'string' ? data.message : '')) return api<T>(path, { ...opts, tanpaVerifikasiUlang: true });
    }
    const msg = typeof data.message === 'string' ? data.message : res.status >= 500 ? 'Terjadi gangguan di server. Coba lagi sebentar lagi.' : 'Permintaan tidak bisa diproses.';
    throw new ApiError(res.status, String(data.code ?? res.status), msg, (data.fields as Record<string, string>) ?? {}, data);
  }
  return data as T;
}

export const get = <T>(p: string) => api<T>(p);
export const post = <T>(p: string, body: unknown = {}) => api<T>(p, { method: 'POST', body });
export const put = <T>(p: string, body: unknown = {}) => api<T>(p, { method: 'PUT', body });
export const patch = <T>(p: string, body: unknown = {}) => api<T>(p, { method: 'PATCH', body });
export const del = <T>(p: string) => api<T>(p, { method: 'DELETE' });
