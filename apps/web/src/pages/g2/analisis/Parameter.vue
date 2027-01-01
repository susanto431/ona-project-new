<script setup lang="ts">
/**
 * E11 · Parameter analisis (desain MVP-E11), khusus tim analis.
 * Nilai, rekomendasi, dan pratinjau dampak datang dari API (mesin analisis di server); layar ini hanya menyusun dan mengirim perubahan.
 * Batas warna tingkat respons (bagian E) tetap dan baca-saja; ambang tutup pengumpulan milik admin perusahaan.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRouter, type RouteLocationRaw } from 'vue-router';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtNum } from '@/lib/format';
import { useToast } from '@/stores/toast';
import { useLoad } from '@/pages/admin/_komponen/useLoad';
import BarisParameter from './_komponen/BarisParameter.vue';
import type { ButirParameter, DataParameter, HasilSimpan, Pratinjau } from './_komponen/tipe';

const { data, loading, error, load } = useLoad(() => get<DataParameter>('/analisis/parameter'));
const toast = useToast();

const draft = reactive<Record<string, string>>({});
const alasan = reactive<Record<string, string>>({});
const pratinjau = reactive<Record<string, Pratinjau>>({});
const dicoba = ref(false);
const menyimpan = ref(false);
const gagalSimpan = ref('');
const salahServer = ref<Record<string, string>>({});
const bukaB = ref(false);
const info = ref<string | null>(null);

function isiDraft(d: DataParameter) {
  for (const k of Object.keys(draft)) delete draft[k];
  for (const b of d.butir) draft[b.kunci] = b.nilai;
}
watch(data, (d) => d && isiDraft(d), { immediate: true });

const ro = computed(() => !!data.value?.terkunci);
const butir = computed(() => new Map((data.value?.butir ?? []).map((b) => [b.kunci, b])));
const b = (k: string) => butir.value.get(k);
const berubah = computed(() => (data.value?.butir ?? []).filter((x) => draft[x.kunci] !== undefined && draft[x.kunci] !== x.nilai).map((x) => x.kunci));
const kotor = computed(() => !ro.value && berubah.value.length > 0);

// ------------------------------------------------------------------ validasi isian
const jumlahJaringan = computed(() => (draft.nets ?? '').split(',').filter(Boolean).length);
const salahNilai = computed(() => {
  const e: Record<string, string> = {};
  if (!data.value) return e;
  if (b('nets') && jumlahJaringan.value < 2) e.nets = 'Pilih minimal 2 jaringan.';
  if (b('lapis') && Number(draft.lapis) > jumlahJaringan.value) e.lapis = 'Ketiga jaringan hanya bisa dipakai bila ketiganya disatukan.';
  for (const [k, m] of Object.entries(salahServer.value)) if (k.startsWith('nilai.')) e[k.slice(6)] = m;
  return e;
});
const perluAlasan = (k: string) => draft[k] !== b(k)?.nilai && draft[k] !== b(k)?.rekomendasi;
const alasanKurang = computed(() => berubah.value.filter((k) => perluAlasan(k) && (alasan[k] ?? '').trim().length < 10));
const salahAlasan = computed(() => {
  const e: Record<string, string> = {};
  for (const [k, m] of Object.entries(salahServer.value)) if (k.startsWith('alasan.')) e[k.slice(7)] = m;
  return e;
});
const ringkasSalah = computed(() => {
  const bagian = [
    ...(dicoba.value ? alasanKurang.value.map((k) => `alasan untuk ${b(k)?.nama ?? k}`) : []),
    ...(salahNilai.value.nets ? ['pilih minimal 2 jaringan'] : []),
    ...(salahNilai.value.lapis ? ['batas hubungan berlapis'] : []),
  ];
  return bagian.length ? `${bagian.length} isian perlu diperbaiki sebelum disimpan: ${bagian.join(', ')}.` : '';
});

// ------------------------------------------------------------------ pratinjau dampak (dihitung mesin di API)
const timer: Record<string, number> = {};
function mintaPratinjau(k: string) {
  window.clearTimeout(timer[k]);
  const nilai = draft[k];
  const x = b(k);
  if (!x || nilai === x.nilai) {
    delete pratinjau[k];
    return;
  }
  pratinjau[k] = { nilai, memuat: true, gagal: '', dariKe: `${x.nilaiLabel} → …`, dampak: [] };
  timer[k] = window.setTimeout(async () => {
    try {
      const r = await post<{ dariKe: string; dampak: string[] }>('/analisis/parameter/pratinjau', { kunci: k, nilai });
      if (draft[k] === nilai) pratinjau[k] = { nilai, memuat: false, gagal: '', dariKe: r.dariKe, dampak: r.dampak };
    } catch (e) {
      if (draft[k] === nilai) {
        pratinjau[k] = { nilai, memuat: false, gagal: e instanceof ApiError ? e.message : 'Pratinjau dampak belum bisa dihitung. Coba lagi.', dariKe: `${x.nilaiLabel} → …`, dampak: [] };
      }
    }
  }, 350);
}
function ubah(k: string, v: string) {
  draft[k] = v;
  salahServer.value = {};
  gagalSimpan.value = '';
  mintaPratinjau(k);
}
function kembalikan(k: string) {
  const x = b(k);
  if (!x) return;
  draft[k] = x.nilai;
  delete alasan[k];
  delete pratinjau[k];
}
function batalkan() {
  if (data.value) isiDraft(data.value);
  for (const k of Object.keys(alasan)) delete alasan[k];
  for (const k of Object.keys(pratinjau)) delete pratinjau[k];
  dicoba.value = false;
  salahServer.value = {};
  gagalSimpan.value = '';
}

// ------------------------------------------------------------------ simpan
const HITUNG_ULANG: Record<HasilSimpan['hitungUlang'], string> = {
  dijalankan: 'Metrik yang terdampak dihitung ulang; temuan yang terdampak ditandai perlu ditinjau.',
  menunggu: 'Metrik yang terdampak dihitung ulang saat analisis dijalankan berikutnya.',
  gagal: 'Hitung ulang belum berhasil; jalankan ulang dari Ruang analisis.',
  tidak_perlu: '',
};
async function simpan() {
  dicoba.value = true;
  gagalSimpan.value = '';
  if (!berubah.value.length || alasanKurang.value.length || salahNilai.value.nets || salahNilai.value.lapis) return;
  menyimpan.value = true;
  try {
    const perubahan = berubah.value.map((k) => ({ kunci: k, nilai: draft[k], ...(perluAlasan(k) ? { alasan: (alasan[k] ?? '').trim() } : {}) }));
    const r = await put<HasilSimpan>('/analisis/parameter', { perubahan });
    data.value = r;
    batalkan();
    toast.show(`Tersimpan · tercatat di riwayat · ditandai di lampiran laporan. ${r.tersimpan} perubahan disimpan. ${HITUNG_ULANG[r.hitungUlang]}`.trim(), 8000);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'parameter_terkunci') {
      gagalSimpan.value = e.message;
      await load(true);
      return;
    }
    salahServer.value = e instanceof ApiError ? e.fields : {};
    gagalSimpan.value = e instanceof ApiError && e.status < 500 ? e.message : '';
    gagalSimpan.value ||= 'Nilai lama tetap dipakai. Pratinjau dan alasan Anda masih ada; coba simpan lagi.';
  } finally {
    menyimpan.value = false;
  }
}

// ------------------------------------------------------------------ banner dan teks
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** "Senin, 25 Jan 2027" dan "10.00" dalam WIB. */
function wib(d: string | null | undefined) {
  if (!d) return { tgl: '—', jam: '—', singkat: '—' };
  const x = new Date(new Date(d).getTime() + 7 * 3600_000);
  const jam = `${String(x.getUTCHours()).padStart(2, '0')}.${String(x.getUTCMinutes()).padStart(2, '0')}`;
  const singkat = `${x.getUTCDate()} ${BULAN[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
  return { tgl: `${HARI[x.getUTCDay()]}, ${singkat}`, jam, singkat };
}
const menyimpangSimpan = computed(() => (data.value?.butir ?? []).filter((x) => x.menyimpang).length);
const banner = computed(() => {
  const d = data.value;
  if (!d) return null;
  if (d.terkunci && d.versi) {
    return {
      judul: `Parameter dikunci untuk Versi ${d.versi.nomor}`,
      teks: `Perubahan membuat versi baru. Nilai yang dipakai Versi ${d.versi.nomor} tercantum di lampiran laporan.`,
      pil: { cls: 'pill-neutral', icon: 'ri-lock-line', t: `Terbit · ${wib(d.versi.terbitPada).tgl}` },
    };
  }
  if (kotor.value) {
    return {
      judul: `${berubah.value.length} perubahan belum disimpan`,
      teks: 'Periksa pratinjau dampak di setiap baris. Perubahan baru berlaku setelah disimpan.',
      pil: { cls: 'pill-brand', icon: 'ri-edit-line', t: 'Belum disimpan' },
    };
  }
  if (menyimpangSimpan.value) {
    return {
      judul: `${menyimpangSimpan.value} parameter menyimpang dari rekomendasi`,
      teks: 'Nilai, alasan, dan dampaknya disebut di lampiran laporan.',
      pil: { cls: 'pill-brand', icon: 'ri-flag-line', t: 'Ditandai di lampiran laporan' },
    };
  }
  return {
    judul: 'Semua parameter memakai nilai rekomendasi',
    teks: 'Ubah nilai bila perlu; dampaknya tampil sebelum disimpan.',
    pil: { cls: 'pill-info', icon: 'ri-check-line', t: 'Sesuai rekomendasi' },
  };
});
const barisTanggal = computed(() => {
  const d = data.value;
  if (!d) return '';
  const s = wib(d.sekarang);
  return d.terkunci && d.versi ? `Keadaan ${s.tgl} pukul ${s.jam} WIB · Versi ${d.versi.nomor} terbit` : `Keadaan ${s.tgl} pukul ${s.jam} WIB · ${d.gelombang.nama}`;
});

// ------------------------------------------------------------------ bagian
const BAGIAN = [
  { id: 'A', judul: 'A. Data dan responden', desk: 'Siapa yang dihitung dan bagaimana data yang kurang diperlakukan.' },
  { id: 'C', judul: 'C. Pola dan peran', desk: 'Aturan pemberian peran per orang dan label silo per divisi.' },
  { id: 'D', judul: 'D. Gabungan dan multipleksitas', desk: 'Jaringan yang disatukan dan batas hubungan berlapis.' },
] as const;
const INFO: Record<string, [string, string][]> = {
  C: [
    ['Apa yang diatur', 'Kapan seseorang diberi peran (penghubung sentral, penjembatan batas, perantara informasi, pinggiran) dan kapan divisi diberi label silo.'],
    ['Kapan wajar atau perlu perhatian', 'Batas peran ditetapkan sebelum melihat data. Mengubahnya sesudah melihat hasil perlu alasan kuat.'],
    ['Pembanding', 'Label silo dan daftar peran gelombang ini ada di Peta dan pola; pratinjau dampak menunjukkan yang berubah.'],
    ['Bukan ukuran kinerja', 'Peran dan label menggambarkan pola hubungan, bukan kinerja orang atau divisi.'],
  ],
  D: [
    ['Apa yang diatur', 'Jaringan yang disatukan menjadi Gabungan dan berapa jaringan minimal agar hubungan dihitung berlapis.'],
    ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku. Pratinjau dampak menyebut porsi pasangan berlapis sebelum dan sesudah perubahan.'],
    ['Pembanding', 'Jumlah pasangan Gabungan dan per jaringan ada di Peta dan pola.'],
    ['Bukan ukuran kinerja', 'Skor berlapis tidak dipakai memeringkat unit dan tidak ada skor tunggal 0–100.'],
  ],
};
const barisBagian = (id: string) => (data.value?.butir ?? []).filter((x) => x.bagian === id);

// B. Uji kualitas
const KUNCI_B = ['q1', 'q5', 'q8'];
const STATUS_PIL: Record<string, string> = { Lolos: 'pill-good', 'Perlu perhatian': 'pill-warn', Gagal: 'pill-alert', Informasi: 'pill-neutral' };
const ujiB = computed(() => data.value?.uji ?? []);
const bBerubah = computed(() => KUNCI_B.filter((k) => berubah.value.includes(k)));
const bMenyimpang = computed(() => KUNCI_B.filter((k) => b(k)?.menyimpang));
const bTerbuka = computed(() => bukaB.value || bBerubah.value.length > 0);
const bRingkas = computed(() =>
  bBerubah.value.length ? `${bBerubah.value.length} perubahan belum disimpan` : bMenyimpang.value.length ? `${bMenyimpang.value.length} uji memakai nilai sendiri` : 'Semua nilai rekomendasi',
);
const bPil = computed(() =>
  bBerubah.value.length
    ? { cls: 'pill-brand', icon: 'ri-edit-line', t: 'Belum disimpan' }
    : bMenyimpang.value.length
      ? { cls: 'pill-brand', icon: 'ri-flag-line', t: 'Menyimpang dari rekomendasi' }
      : { cls: 'pill-info', icon: 'ri-check-line', t: 'Sesuai rekomendasi' },
);
const hitungStatus = computed(() => {
  const n = { Lolos: 0, 'Perlu perhatian': 0, Informasi: 0, Gagal: 0 } as Record<string, number>;
  for (const u of ujiB.value) if (u.status && u.status in n) n[u.status]++;
  return n;
});
const infoB = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Apakah data cukup kuat untuk menulis temuan: kelengkapan, pola jawaban, kemiripan antarjaringan, ketahanan hasil.'],
  [
    'Kapan wajar atau perlu perhatian',
    `Lolos bila hasil di dalam batas waspada; Perlu perhatian bila melewati batas; Gagal bila data tidak layak dipakai.${
      data.value?.ujiDihitungPada
        ? ` Saat ini ${hitungStatus.value.Lolos} Lolos · ${hitungStatus.value['Perlu perhatian']} Perlu perhatian · ${hitungStatus.value.Informasi} Informasi · ${hitungStatus.value.Gagal} Gagal.`
        : ''
    }`,
  ],
  ['Pembanding', `Nilai rekomendasi diambil dari ${data.value?.sumber ?? 'library metode Capture Network versi 1.0'}.`],
  ['Bukan ukuran kinerja', 'Uji kualitas menilai data, bukan responden atau divisi.'],
]);
const INFO_E: [string, string][] = [
  ['Apa yang diatur', 'Batas warna untuk tingkat respons dan status uji kualitas.'],
  [
    'Kapan wajar atau perlu perhatian',
    'Tingkat respons: Baik 80% atau lebih, Perlu perhatian 60–79%, Perlu perhatian utama di bawah 60%, sama untuk organisasi dan divisi. Ambang tutup pengumpulan diatur terpisah. Selalu dengan label teks dan ikon.',
  ],
  ['Pembanding', 'Warna tingkat respons gelombang ini tampil di Uji kualitas data dan Pemantauan.'],
  ['Bukan ukuran kinerja', 'Warna menunjukkan kelengkapan dan mutu data. Metrik jaringan tidak pernah diberi warna.'],
];

// F. Tingkat keyakinan
const INFO_F = computed<[string, string][]>(() => [
  ['Apa yang diatur', 'Aturan yang menentukan keyakinan setiap temuan: Tinggi, Sedang, Rendah, atau bukan temuan.'],
  ['Kapan wajar atau perlu perhatian', 'Keyakinan dinilai otomatis dari hasil uji. Rendah tidak berarti salah; artinya temuan perlu dikonfirmasi lewat diskusi.'],
  [
    'Pembanding',
    data.value?.keyakinan.length ? `Gelombang ini: ${data.value.keyakinan.map((k) => `${k.kode} ${k.tingkat}`).join(', ')}.` : 'Keyakinan temuan gelombang ini tampil setelah analisis dijalankan.',
  ],
  ['Bukan ukuran kinerja', 'Keyakinan menilai kekuatan bukti, bukan divisi atau orang yang dibahas temuan.'],
]);
const urutan = computed(() => {
  const n = (k: string) => b(k)?.nilai ?? '';
  const q8 = Number(n('q8')) || 95;
  const kmin = data.value?.parameterMesin.kelompokMinimal ?? 5;
  return [
    ['Bukan temuan', 'Tidak berbeda dari pola acak di uji permutasi (uji 9). Tidak boleh disebut pola.'],
    [
      'Rendah',
      `Salah satu: terkena uji kualitas berstatus "Perlu perhatian" (otomatis berlabel "dugaan"); data tipis, yaitu tingkat respons kelompok di bawah ${n('fTipis')}% atau kelompok kurang dari ${kmin} orang; atau daftar orang kunci bertahan di kurang dari ${n('fRendah')}% putaran uji ketahanan (uji 8).`,
    ],
    [
      'Sedang',
      `Lolos uji permutasi dan tanpa catatan uji kualitas, tetapi salah satu: hanya memenuhi sebagian cara uji (misalnya 2 dari 3); angka utama bergantung pada ${n('fSedikit')} orang atau kurang, sehingga satu jawaban bisa menggeser angka; atau bertahan di ${n('fRendah')}–${q8 - 1}% putaran.`,
    ],
    [
      'Tinggi',
      `Memenuhi semua cara uji yang berlaku (misalnya 3 dari 3 untuk silo), lolos uji permutasi, bertahan di ${q8}% putaran atau lebih bila temuan menyebut orang kunci, dan tanpa catatan uji kualitas.`,
    ],
  ];
});

// Baris dikunci: pemicu konfirmasi jawaban ekstrem.
const catatanEkstrem = computed(() => {
  const t = data.value?.ekstrem.dikunciPada;
  return t ? `Dikunci sejak kuesioner dikunci ${wib(t).singkat}.` : 'Dikunci saat kuesioner dikunci.';
});

// ------------------------------------------------------------------ tinggalkan tanpa menyimpan
const router = useRouter();
const keluarKe = ref<RouteLocationRaw | null>(null);
let keluar = false;
onBeforeRouteLeave((to) => {
  if (keluar || !kotor.value) return true;
  keluarKe.value = to.fullPath;
  return false;
});
function tinggalkan() {
  const to = keluarKe.value;
  keluarKe.value = null;
  if (!to) return;
  keluar = true;
  router.push(to);
}
const sebelumTutup = (e: BeforeUnloadEvent) => {
  if (kotor.value) {
    e.preventDefault();
    e.returnValue = '';
  }
};
onMounted(() => window.addEventListener('beforeunload', sebelumTutup));
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', sebelumTutup);
  for (const t of Object.values(timer)) window.clearTimeout(t);
});

const ikatan = (x: ButirParameter) => ({
  b: x,
  nilai: draft[x.kunci] ?? x.nilai,
  alasan: alasan[x.kunci] ?? '',
  pratinjau: pratinjau[x.kunci] ?? null,
  ro: ro.value,
  dicoba: dicoba.value,
  salahNilai: salahNilai.value[x.kunci],
  salahAlasan: salahAlasan.value[x.kunci],
  jaringan: data.value?.jaringan ?? [],
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: data?.gelombang.nama ?? 'Ruang analisis', to: '/analisis' }, { label: 'Lainnya' }, { label: 'Parameter' }]">
    <LoadState :loading="loading" :error="error ? 'Parameter belum bisa dimuat. Perubahan yang belum disimpan tidak hilang. Periksa koneksi, lalu coba lagi.' : null" @retry="load()">
      <template v-if="data && banner">
        <div class="flex flex-col gap-1">
          <h1 class="h1">Parameter analisis</h1>
          <p class="b2 muted m-0">Semua pilihan pengolahan data di satu tempat. Perubahan tercatat dan disebut di lampiran laporan.</p>
          <p class="b3 muted tnum m-0">{{ barisTanggal }}</p>
        </div>

        <!-- Banner tindakan -->
        <section class="card flex flex-col gap-4" aria-labelledby="e11-banner">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
              <div class="flex flex-wrap items-center gap-3">
                <h2 id="e11-banner" class="h2 tnum">{{ banner.judul }}</h2>
                <span class="pill" :class="banner.pil.cls"><i :class="banner.pil.icon" aria-hidden="true"></i>{{ banner.pil.t }}</span>
              </div>
              <p class="b2 m-0">{{ banner.teks }}</p>
            </div>
            <div v-if="kotor" class="flex flex-wrap items-center gap-3">
              <button class="btn btn-secondary" type="button" :disabled="menyimpan" @click="batalkan"><i class="ri-arrow-go-back-line" aria-hidden="true"></i>Batalkan perubahan</button>
              <button class="btn btn-primary" type="button" :disabled="menyimpan" @click="simpan">
                <i class="ri-save-line" aria-hidden="true"></i>{{ menyimpan ? 'Menyimpan…' : `Simpan ${berubah.length} perubahan` }}
              </button>
            </div>
          </div>
          <div v-if="kotor && ringkasSalah" class="error-summary" role="alert">
            <span class="b2 tnum flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px"></i>{{ ringkasSalah }}</span>
          </div>
          <div v-if="gagalSimpan" class="error-summary flex flex-col gap-1" role="alert">
            <span class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px"></i>Perubahan belum tersimpan</span>
            <span class="b2">{{ gagalSimpan }}</span>
          </div>
          <p v-if="!data.bisaPratinjau && !ro" class="b3 muted m-0">Pengumpulan belum ditutup. Dampak dihitung dari data setelah pengumpulan ditutup.</p>
        </section>

        <!-- A, C, D -->
        <template v-for="sec in BAGIAN" :key="sec.id">
          <section class="card flex flex-col gap-3" :aria-labelledby="`e11-${sec.id}`">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 :id="`e11-${sec.id}`" class="h2">{{ sec.judul }}</h2>
                <p class="b2 muted m-0">{{ sec.desk }}</p>
              </div>
            </div>
            <div v-if="INFO[sec.id]" class="cara">
              <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="info === sec.id" :aria-controls="`e11-info-${sec.id}`" @click="info = info === sec.id ? null : sec.id">
                <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
              </button>
              <div v-if="info === sec.id" :id="`e11-info-${sec.id}`" class="section grid gap-3 isi-info" role="region" aria-label="Cara membaca">
                <div v-for="it in INFO[sec.id]" :key="it[0]" class="flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
              </div>
            </div>
            <div class="phead b3s muted" aria-hidden="true"><span>Parameter</span><span>Nilai rekomendasi</span><span>Nilai dipakai</span><span>Status</span></div>
            <BarisParameter
              v-for="x in barisBagian(sec.id)"
              :key="x.kunci"
              v-bind="ikatan(x)"
              @nilai="(v) => ubah(x.kunci, v)"
              @alasan="(v) => (alasan[x.kunci] = v)"
              @kembalikan="kembalikan(x.kunci)"
            />
            <!-- Baris dikunci di bagian A -->
            <div v-if="sec.id === 'A'" class="prow-kunci">
              <div class="flex flex-col gap-1">
                <span class="b2s">Pemicu konfirmasi jawaban ekstrem</span>
                <span class="b3 muted">Saat mengisi, responden diminta memastikan jawabannya (jawaban tetap diterima apa adanya).</span>
              </div>
              <div class="b2 tnum">{{ data.ekstrem.teks }}</div>
              <div class="b2 flex items-start gap-2"><i class="ri-lock-line" aria-hidden="true"></i><span>{{ data.ekstrem.teks }}</span></div>
              <div class="flex flex-col items-start gap-1">
                <span class="pill pill-neutral"><i class="ri-lock-line" aria-hidden="true"></i>Dikunci</span>
                <span class="b3 muted">{{ catatanEkstrem }}</span>
              </div>
            </div>
          </section>

          <!-- B sesudah A -->
          <section v-if="sec.id === 'A'" class="card flex flex-col gap-3" aria-labelledby="e11-b">
            <div>
              <h2 id="e11-b" class="h2">B. Uji kualitas</h2>
              <p class="b2 muted m-0">Batas waspada menentukan kapan sebuah uji berstatus Perlu perhatian. Temuan yang terkena catatan ditandai "dugaan".</p>
            </div>
            <div class="cara">
              <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="info === 'B'" aria-controls="e11-info-b" @click="info = info === 'B' ? null : 'B'">
                <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
              </button>
              <div v-if="info === 'B'" id="e11-info-b" class="section grid gap-3 isi-info" role="region" aria-label="Cara membaca uji kualitas">
                <div v-for="it in infoB" :key="it[0]" class="flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
              </div>
            </div>
            <div class="prow-kunci">
              <div class="flex flex-col gap-1">
                <span class="b2s">Batas waspada 11 uji</span>
                <span class="b3 muted">Ambang peringatan per uji. 3 uji memakai angka yang bisa diubah; sisanya aturan yang dinilai analis.</span>
              </div>
              <div class="b2">Nilai bawaan per uji</div>
              <div class="b2 tnum">{{ bRingkas }}</div>
              <div><span class="pill" :class="bPil.cls"><i :class="bPil.icon" aria-hidden="true"></i>{{ bPil.t }}</span></div>
            </div>
            <button class="btn btn-secondary btn-sm self-start" type="button" style="min-height: 44px" :aria-expanded="bTerbuka" aria-controls="e11-b-tbl" @click="bukaB = !bTerbuka">
              <i :class="bTerbuka ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>{{ bTerbuka ? 'Tutup tabel 11 uji' : 'Lihat dan ubah per uji' }}
            </button>
            <div v-if="bTerbuka" id="e11-b-tbl" class="table-scroll" style="position: relative">
              <table class="t">
                <caption class="sr-only">Batas waspada 11 uji kualitas, nilai rekomendasi, nilai dipakai, dan hasil gelombang ini</caption>
                <thead>
                  <tr><th scope="col" class="num">No</th><th scope="col">Uji</th><th scope="col">Batas waspada (rekomendasi)</th><th scope="col">Nilai dipakai</th><th scope="col">Hasil gelombang ini</th><th scope="col">Status</th></tr>
                </thead>
                <tbody>
                  <tr v-for="u in ujiB" :key="u.no">
                    <td class="num b2 tnum">{{ u.no }}</td>
                    <td class="b2s">{{ u.nama }}</td>
                    <td class="b2">{{ u.batas }}</td>
                    <td>
                      <div v-if="u.kunci && b(u.kunci)" class="flex flex-col items-start gap-1">
                        <label class="sr-only" :for="`e11-q-${u.no}`">Batas waspada uji {{ u.no }}, nilai dipakai</label>
                        <select :id="`e11-q-${u.no}`" class="field" :value="draft[u.kunci]" :disabled="ro" @change="ubah(u.kunci!, ($event.target as HTMLSelectElement).value)">
                          <option v-if="b(u.kunci)!.diLuarPilihan && draft[u.kunci] === b(u.kunci)!.nilai" :value="b(u.kunci)!.nilai">{{ b(u.kunci)!.nilaiLabel }}</option>
                          <option v-for="o in b(u.kunci)!.opsi" :key="o.v" :value="o.v">{{ o.l }}</option>
                        </select>
                        <span v-if="berubah.includes(u.kunci)" class="pill pill-brand"><i class="ri-edit-line" aria-hidden="true"></i>Belum disimpan</span>
                        <span v-else-if="b(u.kunci)!.menyimpang" class="pill pill-brand"><i class="ri-flag-line" aria-hidden="true"></i>Menyimpang dari rekomendasi</span>
                      </div>
                      <span v-else class="b3 muted">Aturan tetap · dinilai analis</span>
                    </td>
                    <td class="b2">{{ u.hasil ?? 'Belum dihitung' }}</td>
                    <td>
                      <span v-if="u.status" class="pill" :class="STATUS_PIL[u.status] ?? 'pill-neutral'">{{ u.status }}</span>
                      <span v-else class="b3 muted">—</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <BarisParameter
              v-for="k in bBerubah"
              :key="k"
              v-bind="ikatan(b(k)!)"
              hanya-pratinjau
              @alasan="(v) => (alasan[k] = v)"
              @kembalikan="kembalikan(k)"
            />
            <p v-for="k in bMenyimpang.filter((x) => !berubah.includes(x) && b(x)?.alasan)" :key="`al-${k}`" class="b3 muted m-0">
              <span class="b3s">Uji {{ b(k)!.no }} menyimpang dari rekomendasi.</span> Alasan: {{ b(k)!.alasan }}
            </p>
          </section>
        </template>

        <!-- E. Kategori warna (baca-saja) -->
        <section class="card flex flex-col gap-3" aria-labelledby="e11-e">
          <div>
            <h2 id="e11-e" class="h2">E. Kategori warna</h2>
            <p class="b2 muted m-0">Warna hanya untuk angka yang punya batas jelas, selalu dengan label teks.</p>
          </div>
          <div class="cara">
            <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="info === 'E'" aria-controls="e11-info-e" @click="info = info === 'E' ? null : 'E'">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
            <div v-if="info === 'E'" id="e11-info-e" class="section grid gap-3 isi-info" role="region" aria-label="Cara membaca kategori warna">
              <div v-for="it in INFO_E" :key="it[0]" class="flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
            </div>
          </div>
          <div class="table-scroll" style="position: relative">
            <table class="t">
              <caption class="sr-only">Batas kategori warna Baik, Perlu perhatian, dan Perlu perhatian utama</caption>
              <thead>
                <tr><th scope="col">Angka</th><th scope="col">Baik</th><th scope="col">Perlu perhatian</th><th scope="col">Perlu perhatian utama</th><th scope="col">Status</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in ['Tingkat respons organisasi', 'Tingkat respons per divisi']" :key="row">
                  <th scope="row" class="b2s">{{ row }}</th>
                  <td><span class="pill pill-good"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>≥ 80%</span></td>
                  <td><span class="pill pill-warn"><i class="ri-error-warning-line" aria-hidden="true"></i>60–79%</span></td>
                  <td><span class="pill pill-alert"><i class="ri-alarm-warning-line" aria-hidden="true"></i>&lt; 60%</span></td>
                  <td class="b3 muted">Batas tetap, sama untuk organisasi dan divisi (keputusan 29 Des 2026)</td>
                </tr>
                <tr>
                  <th scope="row" class="b2s">Uji kualitas</th>
                  <td><span class="pill pill-good"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>Lolos</span></td>
                  <td><span class="pill pill-warn"><i class="ri-error-warning-line" aria-hidden="true"></i>Perlu perhatian</span></td>
                  <td><span class="pill pill-alert"><i class="ri-alarm-warning-line" aria-hidden="true"></i>Gagal</span></td>
                  <td class="b3 muted">Mengikuti batas waspada di bagian B</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="b2 m-0 flex items-start gap-2">
            <i class="ri-information-line" aria-hidden="true"></i>Angka tanpa batas baku tidak diberi warna. Metrik jaringan (kerapatan, ke luar per anggota, hubungan berlapis) selalu netral dengan pembanding median divisi.
          </p>
        </section>

        <!-- F. Tingkat keyakinan temuan (usulan) -->
        <section class="card flex flex-col gap-3" aria-labelledby="e11-f">
          <div>
            <h2 id="e11-f" class="h2">F. Tingkat keyakinan temuan</h2>
            <p class="b2 muted m-0">Aturan yang menentukan Tinggi, Sedang, atau Rendah untuk setiap temuan, dan kapan temuan ditandai "dugaan".</p>
          </div>
          <div class="cara">
            <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="info === 'F'" aria-controls="e11-info-f" @click="info = info === 'F' ? null : 'F'">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
            <div v-if="info === 'F'" id="e11-info-f" class="section grid gap-3 isi-info" role="region" aria-label="Cara membaca">
              <div v-for="it in INFO_F" :key="it[0]" class="flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
            </div>
          </div>
          <span class="pill pill-brand self-start"><i class="ri-time-line" aria-hidden="true"></i>Usulan, belum dikonfirmasi</span>
          <div class="grid gap-6 dua-kolom">
            <div class="flex flex-col gap-2">
              <h3 class="h3">Urutan penilaian</h3>
              <p class="b3 muted m-0">Diperiksa dari atas. Tingkat terendah yang berlaku menjadi keyakinan temuan.</p>
              <ol class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
                <li v-for="(lv, i) in urutan" :key="lv[0]" class="section flex items-start gap-3">
                  <span class="b3s">{{ i + 1 }}</span>
                  <span class="flex flex-col items-start gap-1"><span class="pill pill-neutral">{{ lv[0] }}</span><span class="b2 tnum">{{ lv[1] }}</span></span>
                </li>
              </ol>
              <p class="b3 m-0">
                Uji tampang dengan informan (uji 10) dicatat sebagai pendukung dan tidak menaikkan keyakinan. Tim analis boleh menurunkan keyakinan dengan alasan yang tercatat, tetapi tidak bisa menaikkannya melewati aturan ini.
              </p>
            </div>
            <div class="flex flex-col gap-4">
              <div class="section flex flex-col gap-2">
                <h3 class="h3 flex items-center gap-2"><i class="ri-question-line" aria-hidden="true"></i>Tanda "dugaan"</h3>
                <ul class="b2 m-0 pl-6 flex flex-col gap-1" style="list-style: disc">
                  <li>Muncul otomatis bila uji kualitas yang menyentuh temuan berstatus "Perlu perhatian", dan selalu disertai keyakinan Rendah.</li>
                  <li>Tim analis menyetujuinya di Validasi temuan dengan tombol "Setujui sebagai dugaan".</li>
                  <li>Tidak bisa dihapus tim analis. Tanda hilang hanya bila uji terkait menjadi Lolos setelah data diperbaiki dan dihitung ulang. Tim analis boleh menambahkan catatan, dan catatan itu tercatat.</li>
                  <li>Bagi pembaca: temuan perlu dikonfirmasi lewat diskusi, bukan berarti salah.</li>
                </ul>
              </div>
              <div class="flex flex-col gap-2">
                <h3 class="h3">Keyakinan temuan gelombang ini</h3>
                <div v-if="data.keyakinan.length" class="table-scroll" style="position: relative">
                  <table class="t">
                    <caption class="sr-only">Keyakinan temuan menurut aturan yang sedang dipakai</caption>
                    <thead>
                      <tr><th scope="col">Temuan</th><th scope="col">Keyakinan</th><th scope="col">Dasar</th></tr>
                    </thead>
                    <tbody>
                      <tr v-for="k in data.keyakinan" :key="k.kode">
                        <th scope="row" class="b2s">{{ k.kode }}</th>
                        <td class="b2">{{ k.tingkat }}</td>
                        <td class="b2 tnum">{{ k.dasar }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p v-else class="b2 muted m-0">Belum ada temuan. Keyakinan dinilai setelah analisis dijalankan.</p>
                <RouterLink class="link b3 self-start inline-flex items-center" style="min-height: 44px" to="/analisis/temuan">Lihat di Validasi temuan</RouterLink>
              </div>
            </div>
          </div>
          <h3 class="h3">Batas yang bisa diatur</h3>
          <div class="phead b3s muted" aria-hidden="true"><span>Parameter</span><span>Nilai rekomendasi</span><span>Nilai dipakai</span><span>Status</span></div>
          <BarisParameter
            v-for="x in barisBagian('F')"
            :key="x.kunci"
            v-bind="ikatan(x)"
            @nilai="(v) => ubah(x.kunci, v)"
            @alasan="(v) => (alasan[x.kunci] = v)"
            @kembalikan="kembalikan(x.kunci)"
          />
        </section>

        <!-- Riwayat -->
        <section class="card flex flex-col gap-3" aria-labelledby="e11-h">
          <div>
            <h2 id="e11-h" class="h2">Riwayat perubahan parameter</h2>
            <p class="b2 muted m-0">Setiap perubahan tercatat dengan nilai lama, nilai baru, dan alasan. Tidak bisa dihapus.</p>
          </div>
          <div v-if="!data.riwayat.length" class="section flex items-center gap-2">
            <i class="ri-history-line" aria-hidden="true"></i><span class="b2">Belum ada perubahan untuk gelombang ini</span>
          </div>
          <div v-else class="table-scroll" style="position: relative">
            <table class="t">
              <caption class="sr-only">Riwayat perubahan parameter gelombang ini</caption>
              <thead>
                <tr><th scope="col">Waktu</th><th scope="col">Oleh</th><th scope="col">Parameter</th><th scope="col">Dari → ke</th><th scope="col">Alasan</th></tr>
              </thead>
              <tbody>
                <tr v-for="(h, i) in data.riwayat" :key="i">
                  <td class="b2 tnum">{{ wib(h.waktu).tgl }} {{ wib(h.waktu).jam }}</td>
                  <td class="b2">{{ h.oleh }}</td>
                  <td class="b2">{{ h.parameter }}</td>
                  <td class="b2 tnum">{{ h.dariKe }}</td>
                  <td class="b2">{{ h.alasan }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="b3 muted m-0 tnum">{{ fmtNum(data.riwayat.length) }} perubahan tercatat.</p>
        </section>

        <div class="info flex items-start gap-2" role="note">
          <i class="ri-shield-user-line" aria-hidden="true"></i>
          <span class="b2">Halaman ini hanya untuk tim analis. Peran lain tidak melihat parameter sebelum laporan terbit; sesudahnya mereka membaca daftar parameter dan penyimpangannya di lampiran laporan.</span>
        </div>
      </template>
    </LoadState>
    <ModalDialog :open="!!keluarKe" title="Tinggalkan tanpa menyimpan?" @close="keluarKe = null">
      <p class="b2 m-0">Ada perubahan parameter yang belum disimpan. Bila Anda pindah halaman sekarang, perubahan dan alasannya hilang.</p>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="keluarKe = null">Tetap di sini</button>
        <button class="btn btn-danger" type="button" @click="tinggalkan"><i class="ri-logout-box-r-line" aria-hidden="true"></i>Tinggalkan tanpa menyimpan</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style scoped>
.phead,
.prow-kunci {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.4fr) minmax(0, 1.8fr) minmax(0, 1.3fr);
  gap: 12px 16px;
}
.prow-kunci {
  padding: 16px 0;
  border-top: 1px solid var(--line-grey);
  align-items: start;
}
.isi-info {
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  background: var(--bg-light);
}
.dua-kolom {
  grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr));
}
@media (max-width: 860px) {
  .phead {
    display: none;
  }
  .prow-kunci {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
