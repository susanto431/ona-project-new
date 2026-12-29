/**
 * Tipe masukan dan keluaran mesin analisis Gelombang 2.
 *
 * Masukan sengaja dibuat dekat dengan data yang tersimpan (schema.ts):
 * - `OrangGelombang` ≈ wave_employee_snapshots + respondents.status
 * - `UnitGelombang` ≈ units (+ sifat kerja dari MVP-A2/B4e/E3)
 * - `ButirJaringan` ≈ questionnaires.items (QuestionItem) berjenis "rekan"
 * - `PilihanRekan` ≈ picks (pemilih = employee id responden, bukan respondent id)
 * - `StatusButir` ≈ answer_items (unanswered / none = "Tidak ada yang sesuai" / picked)
 *
 * Modul ini murni: tidak membaca database dan tidak bergantung pada NestJS.
 */

/** Status pengisian responden, sama dengan enum respondent_status. */
export type StatusRespons = 'not_started' | 'partial' | 'complete' | 'declined';

/** Sifat kerja divisi (MVP-E3). `tidak_tahu` hanya mungkin dari isian admin. */
export type SifatKerja = 'mandiri' | 'saling' | 'melayani' | 'tidak_tahu';

/** Asal isian sifat kerja. Label silo hanya dipakai bila sifat kerja sudah tervalidasi (bukan isian admin saja). */
export type StatusSifatKerja = 'isian_admin' | 'dikonfirmasi' | 'dikoreksi_kepala' | 'diisi_analis' | 'direvisi_analis';

export interface OrangGelombang {
  /** employee_id. Hanya dipakai di dalam mesin dan tampilan tim analis. */
  id: string;
  /**
   * Kode pegawai (wave_employee_snapshots.code). Dipakai untuk mengurutkan orang secara stabil agar hasil
   * tidak bergantung pada urutan id acak (UUID). Bila kosong, urutan memakai id.
   */
  kode?: string | null;
  divisiId: string | null;
  departemenId?: string | null;
  cabang?: string | null;
  /** Masa kerja dalam bulan saat gelombang dijadwalkan (wave_employee_snapshots.tenure_months). */
  masaKerjaBulan?: number | null;
  /** Termasuk peserta yang diundang (penyebut tingkat respons). */
  diundang: boolean;
  status: StatusRespons;
}

export interface UnitGelombang {
  id: string;
  nama: string;
  jenis: 'division' | 'department';
  indukId?: string | null;
  /** employee_id kepala unit, untuk konsentrasi "tanpa kepala divisi". */
  kepalaId?: string | null;
  sifatKerja?: SifatKerja;
  statusSifatKerja?: StatusSifatKerja;
}

export interface ButirJaringan {
  code: string;
  network: string;
  networkLabel: string;
  /** Jenis jawaban; hanya `rekan` (atau kosong) yang membentuk jaringan. */
  kind?: 'rekan' | 'ya_tidak' | 'divisi' | 'teks';
  /**
   * Bila true, pilihan "A memilih B" dibaca sebagai hubungan B → A (mis. "Siapa yang datang kepada Anda").
   * Bawaan false: papan E4 mendefinisikan hubungan sebagai "A memilih B".
   */
  balikArah?: boolean;
}

export interface PilihanRekan {
  /** employee_id responden yang memilih. */
  pemilihId: string;
  itemCode: string;
  /** employee_id rekan yang dipilih. */
  rekanId: string;
}

export interface StatusButir {
  pemilihId: string;
  itemCode: string;
  status: 'unanswered' | 'none' | 'picked';
}

/** Hasil uji tampang dengan informan (uji 10), diisi tim analis. */
export interface HasilInforman {
  mengenali: number;
  jumlahInforman: number;
}

export interface DataGelombang {
  orang: OrangGelombang[];
  unit: UnitGelombang[];
  butir: ButirJaringan[];
  pilihan: PilihanRekan[];
  statusButir?: StatusButir[];
  /** Batas pilihan rekan per pertanyaan (waves.pick_limit). */
  batasPilihan: number;
  informan?: HasilInforman | null;
}

/** Cara memperlakukan orang yang belum selesai mengisi saat membentuk graf. */
export type ModeData = 'apa_adanya' | 'imputasi_timbal_balik' | 'responden_lengkap';

/** Kategori warna per angka (MVP-E0). `null` = netral (tanpa warna). */
export type KategoriWarna = 'baik' | 'perlu_perhatian' | 'alert';

export type StatusUji = 'lolos' | 'perlu_perhatian' | 'gagal' | 'informasi' | 'belum_dijalankan';

export type TingkatKeyakinan = 'tinggi' | 'sedang' | 'rendah' | 'bukan_temuan';

export type Peran = 'penghubung_sentral' | 'penjembatan_batas' | 'perantara_informasi' | 'pinggiran';
