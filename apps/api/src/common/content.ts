import type { QuestionItem } from '../db/schema';

/** Pustaka pertanyaan baku v1.0 (kanon §4). A3, B3, B5 memakai teks PERSIS ini. */
export const LIBRARY_VERSION = '1.0';
export const LIBRARY_ITEMS: QuestionItem[] = [
  { code: 'KOL-1', network: 'kolaborasi', networkLabel: 'Kolaborasi kerja', text: 'Dalam 3 bulan terakhir, dengan siapa Anda paling sering bekerja sama untuk menyelesaikan pekerjaan?' },
  { code: 'KOL-2', network: 'kolaborasi', networkLabel: 'Kolaborasi kerja', text: 'Hasil kerja siapa yang paling Anda butuhkan agar pekerjaan Anda bisa selesai?' },
  { code: 'INF-1', network: 'informasi', networkLabel: 'Berbagi informasi', text: 'Kepada siapa Anda biasanya mencari informasi atau pengetahuan yang Anda butuhkan untuk bekerja?' },
  { code: 'INF-2', network: 'informasi', networkLabel: 'Berbagi informasi', text: 'Siapa yang biasanya datang kepada Anda untuk meminta informasi terkait pekerjaan?' },
  { code: 'DUK-1', network: 'dukungan', networkLabel: 'Dukungan dan saran', text: 'Kepada siapa Anda meminta saran saat menghadapi masalah pekerjaan yang sulit?' },
  { code: 'DUK-2', network: 'dukungan', networkLabel: 'Dukungan dan saran', text: 'Siapa yang membantu Anda mempelajari keterampilan atau cara kerja baru?' },
];
export const LIBRARY_NETWORKS = [
  { key: 'kolaborasi', label: 'Kolaborasi kerja' },
  { key: 'informasi', label: 'Berbagi informasi' },
  { key: 'dukungan', label: 'Dukungan dan saran' },
];

export const CONSENT_VERSION = 'v1.0 · 23 Des 2026';

/** Kalimat privasi baku (kanon §5). */
export const PRIVACY_SENTENCE =
  'Nama dan pilihan Anda hanya dibuka oleh tim analis dan HR manager untuk keperluan analisis. Atasan, kepala unit, dan admin tidak melihat jawaban Anda. Admin hanya melihat apakah Anda sudah selesai mengisi. Kepala unit hanya melihat persentase pengisian unitnya, tanpa nama.';

/** Teks persetujuan peserta v1.0 (satu sumber untuk A3 pratinjau dan B2). Hash-nya dicatat di tabel consents. */
export const CONSENT_TEXT = [
  'Survei ini memetakan dengan siapa Anda bekerja sama, berbagi informasi, dan meminta saran, untuk memperbaiki cara kerja organisasi. Ini bukan penilaian kinerja.',
  'Ikut serta bersifat sukarela. Bila Anda memilih tidak ikut, admin tidak melihat nama Anda dan Anda tidak menerima pengingat lagi.',
  PRIVACY_SENTENCE,
  'Data diolah oleh tim analis (HCC dan mitra analis yang ditunjuk perusahaan) dan disimpan di penyedia hosting dengan server di Singapura. Tidak ada pengolahan AI pada gelombang ini; bila nanti ada, persetujuan Anda diminta lagi.',
  'Laporan hanya menampilkan angka gabungan; kelompok kurang dari 5 orang digabung. Anda bisa meminta salinan data atau menarik persetujuan kapan saja dari tautan pribadi Anda (UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi).',
];

/** Batas sesuai kanon §3. */
export const PATTERN_LIMIT_MIN_ITEMS = 3;
export const PATTERN_NONE_MIN_ITEMS = 4;
