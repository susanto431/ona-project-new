import type { QuestionItem } from '../db/schema';

/** Pustaka pertanyaan baku v1.0 (kanon §4). A3, B3, B5 memakai teks PERSIS ini. */
export const LIBRARY_VERSION = '1.0';
export const LIBRARY_ITEMS: QuestionItem[] = [
  { code: 'KOL-1', network: 'kolaborasi', networkLabel: 'Kolaborasi kerja', text: 'Dalam 3 bulan terakhir, dengan siapa Anda paling sering bekerja sama untuk menyelesaikan pekerjaan?', aspect: 'Kerja sama rutin' },
  { code: 'KOL-2', network: 'kolaborasi', networkLabel: 'Kolaborasi kerja', text: 'Hasil kerja siapa yang paling Anda butuhkan agar pekerjaan Anda bisa selesai?', aspect: 'Ketergantungan hasil kerja' },
  { code: 'INF-1', network: 'informasi', networkLabel: 'Berbagi informasi', text: 'Kepada siapa Anda biasanya mencari informasi atau pengetahuan yang Anda butuhkan untuk bekerja?', aspect: 'Sumber informasi' },
  { code: 'INF-2', network: 'informasi', networkLabel: 'Berbagi informasi', text: 'Siapa yang biasanya datang kepada Anda untuk meminta informasi terkait pekerjaan?', aspect: 'Rujukan informasi' },
  { code: 'DUK-1', network: 'dukungan', networkLabel: 'Dukungan dan saran', text: 'Kepada siapa Anda meminta saran saat menghadapi masalah pekerjaan yang sulit?', aspect: 'Saran saat ada masalah' },
  { code: 'DUK-2', network: 'dukungan', networkLabel: 'Dukungan dan saran', text: 'Siapa yang membantu Anda mempelajari keterampilan atau cara kerja baru?', aspect: 'Belajar dari rekan' },
];
export const LIBRARY_NETWORKS = [
  { key: 'kolaborasi', label: 'Kolaborasi kerja' },
  { key: 'informasi', label: 'Berbagi informasi' },
  { key: 'dukungan', label: 'Dukungan dan saran' },
];

export const CONSENT_VERSION = 'v1.3 · 28 Des 2026';

/**
 * Siapa yang boleh membuka data dengan identitas peserta, diambil dari pengaturan akses perusahaan (keputusan 27 Des 2026):
 * tim analis selalu; HR manager hanya bila perusahaan itu memberi peran HR manager.
 */
export function namedDataViewers(hasHrManager: boolean): string[] {
  return hasHrManager ? ['Tim analis', 'HR manager'] : ['Tim analis'];
}
const daftarKata = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);

/** Kalimat privasi baku (kanon §5), menyesuaikan pengaturan akses perusahaan. */
export function privacySentence(viewers: string[]) {
  return `Nama dan pilihan Anda hanya dibuka oleh ${daftarKata(viewers.map((v) => (v === 'Tim analis' ? 'tim analis' : v)))} untuk keperluan analisis. Atasan, kepala unit, dan admin tidak melihat jawaban Anda. Admin hanya melihat apakah Anda sudah selesai mengisi. Kepala unit hanya melihat persentase pengisian unitnya, tanpa nama.`;
}

/** Kalimat ringkas untuk undangan dan pengingat (tidak menyebut peran, karena bergantung pengaturan perusahaan). */
export const INVITE_PRIVACY_LINE = 'Ini bukan penilaian kinerja. Atasan, kepala unit, dan admin tidak melihat jawaban Anda.';

/**
 * Teks pemberitahuan peserta (satu sumber untuk A3 pratinjau dan B2). Hash-nya dicatat di tabel consents.
 * Sejak 27 Des 2026 berupa pemberitahuan (survei wajib); hak tarik, salinan, dan hapus diatur di perjanjian kerja sama
 * dengan perusahaan, bukan di bagian responden.
 */
export const CONSENT_TEXT = [
  'Survei ini memetakan alur komunikasi dan kerja sama dalam organisasi: siapa berbagi informasi, saran, dan dukungan dengan siapa. Hasilnya berupa peta jaringan, dan nama tidak tampil di laporan untuk manajemen.',
  'Ini bukan penilaian kinerja. Rekan yang Anda sebut tidak diberi tahu siapa yang menyebutnya.',
  'Siapa yang bisa membuka nama dan pilihan Anda mengikuti pengaturan akses perusahaan untuk survei ini, dan disebutkan di lembar ini. Atasan, kepala unit, dan admin tidak melihat jawaban Anda.',
  'Data diolah oleh tim analis (HCC dan mitra analis yang ditunjuk perusahaan) dan disimpan di penyedia hosting platform. Laporan hanya menampilkan angka gabungan; kelompok kurang dari 5 orang digabung.',
  'Jawaban disimpan sesuai perjanjian kerja sama antara perusahaan dan penyedia platform. Setelah masa itu berakhir, jawaban dengan identitas peserta dihapus.',
  'Bila nanti ada peran lain yang perlu melihat data dengan identitas peserta, Anda akan menerima email pemberitahuan berisi peran tersebut dan alasannya, dan diminta persetujuan. Bila Anda tidak menyetujui, peran tersebut tidak mendapat akses ke data Anda. Bila keberatan, hubungi PIC perusahaan.',
  'Izin memakai jawaban untuk riset gabungan tanpa nama diminta terpisah dan boleh ditolak. Dasar hukum: UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.',
];

/** Batas sesuai kanon §3. */
export const PATTERN_LIMIT_MIN_ITEMS = 3;
export const PATTERN_NONE_MIN_ITEMS = 4;
