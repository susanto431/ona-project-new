<script setup lang="ts">
/**
 * MVP-E8 · Hasil divisi (kepala divisi). GET /unit/hasil: server sudah menyaring ke divisi kepala divisi dari sesi.
 * Pembanding hanya median semua divisi; tanpa angka internal divisi lain dan tanpa nama orang.
 * State: memuat, gagal memuat, belum terbit (US-50), unit terlalu kecil, versi ditarik.
 */
import { computed, reactive, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import { get } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { IKON_KATEGORI, KPI_KATEGORI, PILL_KATEGORI, tglLengkap, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';
import BelumTerbit from './_komponen/BelumTerbit.vue';
import VersiDitarik from './_komponen/VersiDitarik.vue';
import TemuanKartu from './_komponen/TemuanKartu.vue';
import { dua, persenTampil, satu } from './_komponen/format';
import { LABEL_KATEGORI, LABEL_PERAN, LABEL_TERTUTUP, URUT_PERAN, type HasilDivisi, type JaringanDivisi, type Peran } from './_komponen/tipe';

const toast = useToast();
const sekarang = new Date();
const q = useQuery({ queryKey: ['hasil', 'divisi'], queryFn: () => get<HasilDivisi>('/unit/hasil') });
const d = computed(() => q.data.value);
const h = computed(() => d.value?.hasil ?? null);
const nama = computed(() => d.value?.divisi.nama ?? '');
const nDiv = computed(() => h.value?.jumlahDivisi ?? 0);

const jar = computed<JaringanDivisi | null>(() => {
  const v = h.value;
  if (!v) return null;
  return v.jaringan.find((j) => j.kunci === v.jaringanUtama) ?? v.jaringan[0] ?? null;
});
const div = computed(() => jar.value?.divisi ?? null);

// ---- Chip versi dan subjudul
const chip = computed(() => {
  const x = d.value;
  if (!x) return null;
  if (x.keadaan === 'terbit' && x.versi) return { cls: 'pill-brand', ikon: 'ri-git-commit-line', teks: `Versi ${x.versi.versi} · terbit ${tglLengkap(x.versi.terbitPada)}` };
  if (x.keadaan === 'ditarik' && x.ditarik) return { cls: 'pill-neutral', ikon: 'ri-arrow-go-back-line', teks: `Versi ${x.ditarik.versi} · ditarik ${tglLengkap(x.ditarik.ditarikPada)}` };
  return { cls: 'pill-neutral', ikon: 'ri-time-line', teks: 'Belum ada versi terbit' };
});
const catatanVersi = computed(() => (d.value?.keadaan === 'terbit' ? d.value.versi?.catatan : null) ?? null);
const subjudul = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (x.keadaan === 'terbit' && h.value?.terlaluKecil) return 'Hasil digabung karena divisi kurang dari 5 orang';
  if (x.keadaan === 'terbit' && h.value) return `${h.value.respons.selesai} dari ${h.value.respons.diundang} anggota mengisi · keadaan ${waktuLengkap(sekarang)}`;
  if (x.keadaan === 'belum_terbit') return `Keadaan ${waktuLengkap(sekarang)}`;
  return '';
});

// ---- Banner
const banner = computed(() => {
  const v = h.value;
  if (!v) return '';
  const k = v.respons.kategori;
  const data = k === 'baik' ? 'Data divisi Anda lengkap.' : k === 'perlu_perhatian' ? 'Data divisi Anda cukup lengkap.' : 'Data divisi Anda belum lengkap; baca hasilnya dengan hati-hati.';
  const n = v.temuanSendiri.length;
  const label = (j: string) => j.charAt(0).toLowerCase() + j.slice(1);
  if (n === 1) return `${data} Satu temuan untuk dibahas bersama tim: ${label(v.temuanSendiri[0]!.labelJaringan)} dengan divisi lain.`;
  if (n > 1) return `${data} ${n} temuan untuk dibahas bersama tim.`;
  if (v.temuanLintas.length) return `${data} Tidak ada temuan khusus divisi Anda; ada temuan lintas divisi yang melibatkan divisi Anda.`;
  return `${data} Tidak ada temuan khusus divisi Anda di versi ini.`;
});
const terbitTgl = computed(() => (d.value?.versi ? tglLengkap(d.value.versi.terbitPada).replace(/^[A-Za-z]+, /, '') : ''));

// ---- Cara membaca
function caraRespons(diundang: number, persen: number | null, label: string | null): [string, string][] {
  return [
    ['Apa yang diukur', `Persentase anggota Divisi ${nama.value} yang diundang (${diundang} orang) dan menyelesaikan survei, dibulatkan.`],
    [
      'Kapan wajar atau perlu perhatian',
      `Baik 80% atau lebih, Perlu perhatian 60–79%, Perlu perhatian utama di bawah 60%, sama dengan batas perusahaan. Divisi ${nama.value} ${persenTampil(persen, true)}${label ? `: ${label}` : ''}. Dasar batas: penelitian tentang data jaringan yang hilang menunjukkan ukuran posisi orang dalam jaringan mulai tidak bisa diandalkan bila pengisian terlalu rendah.`,
    ],
    ['Pembanding', 'Batas warna tetap. Ambang tutup per divisi (bawaan 70%) diatur terpisah oleh admin perusahaan.'],
    ['Bukan ukuran kinerja', 'Angka ini hanya kelengkapan data, bukan kinerja Anda atau tim.'],
  ];
}
const labelJar = computed(() => jar.value?.label ?? '');
const kecilJar = computed(() => labelJar.value.charAt(0).toLowerCase() + labelJar.value.slice(1));
const caraKeluar = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Rata-rata jumlah hubungan ${kecilJar.value} setiap anggota ${nama.value} dengan rekan di divisi lain.`],
  [
    'Kapan wajar atau perlu perhatian',
    'Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi angka ini sendiri tanpa warna dan dibandingkan dengan median. Warna diberikan pada gabungan kedua ukuran, di grafik di bawah. Angka jauh di bawah median, bersama kerapatan interaksi dalam divisi yang tinggi, bisa berarti informasi jarang mengalir ke dan dari divisi lain.',
  ],
  ['Pembanding', `Median (nilai tengah) ${nDiv.value} divisi: ${satu(jar.value?.medianKeLuar)}. Angka divisi lain tidak ditampilkan.`],
  ['Bukan ukuran kinerja', 'Bukan ukuran kinerja. Hubungan ke luar yang sedikit bisa wajar untuk pekerjaan yang terpusat di dalam divisi.'],
]);
const caraRapat = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Kerapatan interaksi: seberapa banyak anggota ${nama.value} saling menyebut sebagai rekan, dibanding semua kemungkinan, dari 0 (tidak ada yang saling menyebut) sampai 1 (semua saling menyebut).`],
  [
    'Kapan wajar atau perlu perhatian',
    'Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi angka ini sendiri tanpa warna dan dibandingkan dengan median. Warna diberikan pada gabungan kedua ukuran, di grafik di bawah. Kerapatan interaksi tinggi menandakan anggota banyak saling menyebut sebagai rekan di dalam divisi. Perlu dibahas hanya bila hubungan ke luar sekaligus rendah.',
  ],
  ['Pembanding', `Median ${nDiv.value} divisi: ${dua(jar.value?.medianKerapatan)}.`],
  ['Bukan ukuran kinerja', `Bukan ukuran kinerja atau keakraban tim; hanya pola hubungan ${kecilJar.value} di dalam divisi.`],
]);
const caraGrafik = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Dua ukuran Divisi ${nama.value} di jaringan ${labelJar.value}, masing-masing di samping median ${nDiv.value} divisi.`],
  [
    'Kapan wajar atau perlu perhatian',
    `Batang ${nama.value} yang jauh lebih pendek pada hubungan ke luar dan lebih panjang pada kerapatan interaksi dalam divisi membentuk pola "cenderung tertutup ke luar kelompoknya". Kode warna Perlu perhatian utama diberikan bila hubungan divisi ke luar terbatas, jauh lebih sedikit daripada porsi yang akan terjadi bila pegawai memilih rekan secara asal, dengan memperhitungkan ukuran divisinya (uji statistik yang sudah dikoreksi karena ${nDiv.value} divisi diuji sekaligus), dan sifat kerjanya menuntut kerja lintas divisi. Perlu perhatian bila sifat kerja tidak menuntut itu atau pola belum lolos uji; Baik bila hubungan ke luar terbuka, tidak lebih sedikit daripada porsi pilihan asal itu.`,
  ],
  ['Pembanding', `Median ${nDiv.value} divisi. Tidak ada peringkat dan tidak ada angka divisi lain.`],
  ['Bukan ukuran kinerja', 'Grafik ini menggambarkan pola hubungan, bukan kinerja divisi.'],
]);
const caraPeran = computed<[string, string][]>(() => [
  [
    'Apa yang diukur',
    `Jumlah orang ${nama.value} per peran. Paling sering dipilih rekan (paling banyak disebut rekan sebagai tempat bekerja sama atau bertanya), jembatan antarkelompok (menghubungkan kelompok yang jarang terhubung satu sama lain), dan penyambung jalur informasi (sering berada di jalur informasi antarkelompok): orang yang masuk 10% teratas jaringan untuk peran itu. Sedikit terhubung: orang yang terhubung dengan paling banyak ${batasPinggiran.value} rekan di jaringan ini.`,
  ],
  ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi jumlah ini tidak diberi warna. Sedikit terhubung tidak otomatis negatif. Pegawai baru tidak diberi label ini.'],
  ['Pembanding', `Dari ${div.value?.responden ?? 0} responden ${nama.value}. Aturan peran ditetapkan sebelum melihat data dan diuji ketahanannya.`],
  ['Bukan ukuran kinerja', 'Daftar jumlah, bukan peringkat dan bukan penilaian orang. Nama tidak dibuka untuk kepala divisi.'],
]);

// ---- Grafik dua pasangan
const tabel = ref(false);
const skalaRapi = (m: number) => {
  if (m <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(m)));
  for (const f of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (f * p >= m * 1.1) return f * p;
  return 10 * p;
};
const pasangan = computed(() => {
  const j = jar.value;
  const v = j?.divisi;
  if (!j || !v) return [];
  const P: [string, number | null, number | null, (x: number | null) => string][] = [
    ['Hubungan ke luar per anggota', v.keLuarPerAnggota, j.medianKeLuar, satu],
    ['Kerapatan interaksi dalam divisi', v.kerapatanDalam, j.medianKerapatan, dua],
  ];
  return P.map(([judul, a, b, f]) => {
    const s = skalaRapi(Math.max(a ?? 0, b ?? 0));
    const w = (x: number | null) => `${(((x ?? 0) / s) * 100).toFixed(1)}%`;
    return { judul, a: f(a), b: f(b), lebarA: w(a), lebarB: w(b), aria: `${judul}, jaringan ${j.label}: Divisi ${nama.value} ${f(a)}, median ${nDiv.value} divisi ${f(b)}.` };
  });
});
const kecenderungan = computed(() => {
  const v = div.value;
  if (!v?.kategoriKecenderungan) return null;
  const teks = LABEL_KATEGORI[v.kategoriKecenderungan];
  return { cls: PILL_KATEGORI[v.kategoriKecenderungan], ikon: IKON_KATEGORI[v.kategoriKecenderungan], teks: v.labelSilo ? `${teks} · ${LABEL_TERTUTUP}` : teks };
});

// ---- Peran
const batasPinggiran = computed(() => h.value?.batasPinggiran ?? 2);
const DESK = computed<Record<Peran, string>>(() => ({
  penghubung_sentral: 'Paling banyak disebut rekan di jaringan ini',
  penjembatan_batas: 'Menghubungkan kelompok yang jarang terhubung',
  perantara_informasi: 'Sering dilalui informasi antarkelompok',
  pinggiran: `Paling banyak ${batasPinggiran.value} rekan`,
}));

// ---- Bahan diskusi tim
const pertanyaan = computed(() => {
  const v = h.value;
  if (!v) return [];
  return [
    ...v.temuanSendiri.flatMap((t) => t.pertanyaan.map((p, i) => ({ id: `${t.kode}-${i}`, teks: p, sumber: `${t.kode} · ${t.labelJaringan}`, awal: true }))),
    ...v.temuanLintas.flatMap((t) => t.pertanyaan.map((p, i) => ({ id: `${t.kode}-${i}`, teks: p, sumber: `Temuan lintas divisi · ${t.labelJaringan}`, awal: false }))),
  ];
});
const pilih = reactive<Record<string, boolean>>({});
watch(
  pertanyaan,
  (ps) => {
    for (const p of ps) if (!(p.id in pilih)) pilih[p.id] = p.awal;
  },
  { immediate: true },
);
const jumlahPilih = computed(() => pertanyaan.value.filter((p) => pilih[p.id]).length);
const galatSalin = ref(false);
watch(jumlahPilih, (n) => {
  if (n) galatSalin.value = false;
});
async function salin() {
  const dipilih = pertanyaan.value.filter((p) => pilih[p.id]);
  if (!dipilih.length) {
    galatSalin.value = true;
    return;
  }
  galatSalin.value = false;
  const teks = ['Pertanyaan untuk diskusi tim', ...dipilih.map((p, i) => `${i + 1}. ${p.teks}`)].join('\n');
  try {
    await navigator.clipboard.writeText(teks);
    toast.show(`${dipilih.length} pertanyaan disalin. Tempel di undangan rapat atau pesan tim.`);
  } catch {
    toast.show('Pertanyaan belum tersalin. Izinkan akses papan klip di browser, lalu coba lagi.');
  }
}

const unduhTeks = computed(() => {
  const u = d.value?.unduhTerakhir;
  return u ? `Terakhir Anda unduh: ${waktuLengkap(u.pada)} · Versi ${u.versi}` : 'Anda belum pernah mengunduh laporan divisi.';
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Hasil divisi' }]">
    <div v-if="q.isPending.value" class="flex flex-col gap-4" aria-busy="true">
      <span class="sr-only" role="status">Memuat hasil divisi</span>
      <div class="skeleton" style="height: 120px"></div>
      <div class="kartu-3"><div class="skeleton" style="height: 140px"></div><div class="skeleton" style="height: 140px"></div><div class="skeleton" style="height: 140px"></div></div>
      <div class="skeleton" style="height: 280px"></div>
    </div>

    <section v-else-if="q.isError.value || !d" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h3 flex items-center gap-2"><i class="ri-error-warning-line" style="font-size: 24px; color: var(--status-alert-text)" aria-hidden="true"></i>Hasil divisi belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi.</p>
      <button class="btn btn-secondary" style="min-height: 44px" type="button" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else class="flex flex-col gap-6">
      <div class="flex flex-col gap-2">
        <h1 class="h1">Hasil Divisi {{ nama }}</h1>
        <div class="flex flex-wrap items-center gap-2">
          <span v-if="chip" :class="['pill', chip.cls]"><i :class="chip.ikon" aria-hidden="true"></i>{{ chip.teks }}</span>
          <span v-if="catatanVersi" class="b2">Catatan versi: {{ catatanVersi }}</span>
          <span class="b2 muted tnum">{{ subjudul }}</span>
        </div>
      </div>

      <!-- Belum terbit (US-50) -->
      <BelumTerbit
        v-if="d.keadaan === 'belum_terbit' && d.belum"
        judul="Hasil divisi belum dirilis"
        :kalimat="d.kalimatBelum"
        :tahap="d.belum.tahap"
        :respons="d.belum.respons"
        label-respons="Tingkat respons akhir divisi"
        :keterangan-respons="`${d.belum.respons.selesai} dari ${d.belum.respons.diundang} anggota · Baik mulai 80%.`"
        :cara="caraRespons(d.belum.respons.diundang, d.belum.respons.persen, d.belum.respons.labelKategori)"
        bulat
      />

      <VersiDitarik v-if="d.ditarik" :d="d.ditarik" :ada-versi-lain="d.keadaan === 'terbit' ? (d.versi?.versi ?? null) : null" />

      <!-- Unit terlalu kecil -->
      <section v-if="d.keadaan === 'terbit' && h?.terlaluKecil" class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="kecil-judul">
        <h2 id="kecil-judul" class="h2 inline-flex items-center gap-2"><i class="ri-group-line" style="font-size: 24px" aria-hidden="true"></i>Hasil digabung dengan unit lain</h2>
        <p class="b2 m-0">Divisi Anda kurang dari {{ h.kelompokMinimal }} orang. Hasil digabung dengan unit lain agar tidak bisa ditebak siapa menjawab apa. Angka divisi sendiri tidak ditampilkan, juga di laporan PDF.</p>
      </section>

      <template v-if="d.keadaan === 'terbit' && h && !h.terlaluKecil">
        <!-- Banner -->
        <section class="card flex flex-wrap items-center justify-between gap-4 banner" style="padding: 24px" aria-label="Ringkasan divisi">
          <div class="flex flex-col gap-2" style="flex: 1 1 520px; min-width: 0">
            <p class="h3 m-0">{{ banner }}</p>
            <p class="b2 m-0">Pakai bahan diskusi siap pakai di bawah. Angka ini menggambarkan pola interaksi, bukan penilaian kinerja Anda atau tim.</p>
            <ul class="b3 muted m-0 flex flex-wrap gap-x-4 gap-y-1" style="list-style: none; padding: 0">
              <li class="inline-flex items-center gap-1"><i class="ri-check-line" aria-hidden="true"></i>Pola hubungan, bukan kinerja</li>
              <li class="inline-flex items-center gap-1"><i class="ri-check-line" aria-hidden="true"></i>Selalu dibaca dengan median (nilai tengah) {{ nDiv }} divisi</li>
              <li class="inline-flex items-center gap-1"><i class="ri-check-line" aria-hidden="true"></i>Pola adalah dugaan awal untuk didiskusikan</li>
              <li class="inline-flex items-center gap-1"><i class="ri-check-line" aria-hidden="true"></i>Angka divisi yang anggotanya sedikit dibaca sebagai kecenderungan</li>
            </ul>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <a class="btn btn-primary" style="min-height: 44px" href="#e8-diskusi"><i class="ri-discuss-line" aria-hidden="true"></i>Siapkan diskusi tim</a>
            <!-- Keputusan PO 31 Des: jalan dari temuan ke program divisi (tautan sekunder). -->
            <RouterLink to="/unit/program" class="link b2 inline-flex items-center gap-1" style="min-height: 44px"><i class="ri-flag-line" aria-hidden="true"></i>Program divisi</RouterLink>
          </div>
        </section>

        <!-- Tiga kartu -->
        <section class="kartu-3" aria-label="Angka utama divisi">
          <div :class="['kpi flex flex-col gap-2', h.respons.kategori ? KPI_KATEGORI[h.respons.kategori] : '']" style="min-width: 0">
            <span class="b2s">Tingkat respons divisi</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ persenTampil(h.respons.persen, true) }}</span>
              <span v-if="h.respons.kategori" :class="['pill', PILL_KATEGORI[h.respons.kategori]]"><i :class="IKON_KATEGORI[h.respons.kategori]" aria-hidden="true"></i>{{ h.respons.labelKategori }}</span>
            </div>
            <p class="b2 tnum m-0">{{ h.respons.selesai }} dari {{ h.respons.diundang }} anggota · Baik mulai 80%.</p>
            <div style="margin-top: auto"><CaraMembaca judul="Tingkat respons divisi" :isi="caraRespons(h.respons.diundang, h.respons.persen, h.respons.labelKategori)" /></div>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Hubungan ke luar per anggota</span>
            <span class="h1 tnum">{{ satu(div?.keLuarPerAnggota) }}</span>
            <p class="b2 tnum m-0">Median {{ nDiv }} divisi: {{ satu(jar?.medianKeLuar) }} · jaringan {{ labelJar }}.</p>
            <div style="margin-top: auto"><CaraMembaca judul="Hubungan ke luar per anggota" :isi="caraKeluar" /></div>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Kerapatan interaksi dalam divisi</span>
            <span class="h1 tnum">{{ dua(div?.kerapatanDalam) }}</span>
            <p class="b2 tnum m-0">Median {{ nDiv }} divisi: {{ dua(jar?.medianKerapatan) }} · jaringan {{ labelJar }}.</p>
            <div style="margin-top: auto"><CaraMembaca judul="Kerapatan interaksi dalam divisi" :isi="caraRapat" /></div>
          </div>
        </section>

        <!-- Temuan -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e8-temuan">
          <div class="flex flex-col gap-1">
            <h2 id="e8-temuan" class="h2">Temuan untuk divisi Anda</h2>
            <p class="b2 muted m-0">Diperiksa tim analis dan terbit {{ terbitTgl }}. Dugaan awal untuk didiskusikan bersama tim, bukan penilaian.</p>
          </div>
          <TemuanKartu v-for="t in h.temuanSendiri" :key="t.kode" :t="t" lengkap tautan-diskusi="#e8-diskusi" />
          <p v-if="!h.temuanSendiri.length" class="b2 m-0">Tidak ada temuan khusus Divisi {{ nama }} di versi ini.</p>
          <div v-for="t in h.temuanLintas" :key="t.kode" class="section flex flex-col gap-2 lintas">
            <div class="flex flex-wrap items-center gap-2">
              <span class="b2s">Temuan lintas divisi</span>
              <span v-if="t.kategori" :class="['pill', PILL_KATEGORI[t.kategori]]" style="white-space: normal; max-width: 100%"><i :class="IKON_KATEGORI[t.kategori]" aria-hidden="true"></i>{{ t.labelKategori }}</span>
              <span v-if="t.dugaan" class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>Dugaan</span>
            </div>
            <p class="b2 tnum m-0">{{ t.apa }}<template v-if="t.keyakinan"> Keyakinan: {{ t.labelKeyakinan }}.</template></p>
            <p class="b3 muted m-0">{{ t.dasarWarna }} Angka internal unit pasangan dan nama orang tidak ditampilkan.</p>
          </div>
        </section>

        <!-- Grafik pasangan -->
        <section v-if="jar && div" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e8-banding">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex flex-col gap-1" style="flex: 1 1 420px; min-width: 0">
              <h2 id="e8-banding" class="h2">{{ nama }} dibandingkan median {{ nDiv }} divisi</h2>
              <p class="b2 muted m-0">Jaringan {{ labelJar }}. Angka divisi lain tidak ditampilkan; hanya mediannya.</p>
            </div>
            <button class="btn btn-secondary btn-sm" style="min-height: 44px" type="button" :aria-pressed="tabel" aria-controls="e8-grafik" @click="tabel = !tabel">
              <i :class="tabel ? 'ri-bar-chart-horizontal-line' : 'ri-table-line'" aria-hidden="true"></i>{{ tabel ? 'Lihat sebagai grafik' : 'Lihat sebagai tabel' }}
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="b2">Kecenderungan ke dalam:</span>
            <span v-if="kecenderungan" :class="['pill', kecenderungan.cls]" style="white-space: normal; max-width: 100%"><i :class="kecenderungan.ikon" aria-hidden="true"></i>{{ kecenderungan.teks }}</span>
            <span v-else class="pill pill-neutral">{{ div.digabung ? 'Digabung, tanpa warna sendiri' : 'Tanpa kode warna' }}</span>
          </div>
          <CaraMembaca :judul="`${nama} dibandingkan median`" :isi="caraGrafik" />
          <div id="e8-grafik">
            <div v-if="!tabel" class="pasangan">
              <div v-for="p in pasangan" :key="p.judul" class="flex flex-col gap-2" role="img" :aria-label="p.aria">
                <span class="b2s" aria-hidden="true">{{ p.judul }}</span>
                <div class="pbaris" aria-hidden="true">
                  <span class="b3">{{ nama }}</span>
                  <div class="ptrack">
                    <div class="pbar pbar-a" :style="{ width: p.lebarA }"></div>
                    <span class="b2s tnum pval" :style="{ left: `calc(${p.lebarA} + 8px)` }">{{ p.a }}</span>
                  </div>
                </div>
                <div class="pbaris" aria-hidden="true">
                  <span class="b3">Median {{ nDiv }} divisi</span>
                  <div class="ptrack">
                    <div class="pbar pbar-b" :style="{ width: p.lebarB }"></div>
                    <span class="b2 tnum pval" :style="{ left: `calc(${p.lebarB} + 8px)` }">{{ p.b }}</span>
                  </div>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-4 b3 muted" style="grid-column: 1 / -1">
                <span class="inline-flex items-center gap-2"><span class="sw sw-a" aria-hidden="true"></span>Divisi {{ nama }}</span>
                <span class="inline-flex items-center gap-2"><span class="sw sw-b" aria-hidden="true"></span>Median {{ nDiv }} divisi</span>
                <span>Skala tiap pasangan dimulai dari 0.</span>
              </div>
            </div>
            <div v-else class="table-scroll relative">
              <table class="t">
                <caption class="sr-only">Divisi {{ nama }} dibandingkan median {{ nDiv }} divisi, jaringan {{ labelJar }}</caption>
                <thead>
                  <tr>
                    <th scope="col">Ukuran</th>
                    <th scope="col" class="num">Divisi {{ nama }}</th>
                    <th scope="col" class="num">Median {{ nDiv }} divisi</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="p in pasangan" :key="p.judul">
                    <td class="b2s">{{ p.judul }}</td>
                    <td class="num">{{ p.a }}</td>
                    <td class="num">{{ p.b }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- Peran -->
        <section v-if="div" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e8-peran">
          <div class="flex flex-col gap-1">
            <h2 id="e8-peran" class="h2">Peran dalam jaringan</h2>
            <p class="b2 muted m-0">Jumlah orang di {{ nama }}, {{ labelJar }}. Tanpa nama.</p>
          </div>
          <CaraMembaca judul="Peran dalam jaringan" :isi="caraPeran" />
          <ul class="kartu-4" style="list-style: none; padding: 0; margin: 0">
            <li v-for="r in URUT_PERAN" :key="r" class="section flex flex-col gap-1">
              <span class="h2 tnum">{{ div.peran[r] }}</span>
              <span class="b2s">{{ LABEL_PERAN[r] }}</span>
              <span class="b3 muted">{{ DESK[r] }}</span>
            </li>
          </ul>
          <p class="b3 muted m-0">Sedikit terhubung berarti terhubung dengan paling banyak {{ batasPinggiran }} rekan di jaringan ini. Bukan berarti negatif: bisa karena tugas yang mandiri atau lokasi kerja.</p>
        </section>

        <!-- Bahan diskusi + Laporan -->
        <div class="flex flex-wrap items-start gap-6">
          <section id="e8-diskusi" class="card flex flex-col gap-4" style="flex: 3 1 520px; min-width: 0; padding: 24px; scroll-margin-top: 24px" aria-labelledby="e8-diskusi-h">
            <div class="flex flex-col gap-1">
              <h2 id="e8-diskusi-h" class="h2">Bahan diskusi tim</h2>
              <p class="b2 muted m-0">Pilih pertanyaan untuk rapat tim, lalu salin. Pertanyaan tidak menyebut nama siapa pun.</p>
            </div>
            <fieldset class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0" :aria-describedby="galatSalin ? 'e8-galat' : undefined">
              <legend class="b2s" style="margin-bottom: 8px">Pertanyaan untuk diskusi tim</legend>
              <label v-for="p in pertanyaan" :key="p.id" :class="['section flex items-start gap-3 pilihan', { 'pilihan-on': pilih[p.id] }]">
                <input v-model="pilih[p.id]" type="checkbox" class="check" style="flex: none" />
                <span class="flex flex-col gap-1">
                  <span class="b2">{{ p.teks }}</span>
                  <span class="b3 muted">{{ p.sumber }}</span>
                </span>
              </label>
              <p v-if="!pertanyaan.length" class="b2 m-0">Belum ada pertanyaan pendalaman untuk divisi Anda di versi ini.</p>
            </fieldset>
            <p v-if="galatSalin" id="e8-galat" class="b2 m-0 inline-flex items-center gap-2" style="color: var(--status-alert-text)" role="alert">
              <i class="ri-error-warning-line" aria-hidden="true"></i>Pilih minimal satu pertanyaan untuk disalin.
            </p>
            <div class="flex flex-wrap items-center gap-3">
              <button class="btn btn-secondary" style="min-height: 44px" type="button" :disabled="!pertanyaan.length" @click="salin"><i class="ri-file-copy-line" aria-hidden="true"></i>Salin pertanyaan</button>
              <span class="b3 muted tnum" aria-live="polite">{{ jumlahPilih }} dari {{ pertanyaan.length }} pertanyaan dipilih</span>
            </div>
          </section>
          <section class="card flex flex-col gap-4" style="flex: 2 1 300px; min-width: 0; padding: 24px" aria-labelledby="e8-lap">
            <div class="flex flex-col gap-1">
              <h2 id="e8-lap" class="h2">Laporan divisi</h2>
              <p class="b2 muted m-0">Hanya berisi Divisi {{ nama }}, tanpa nama. Setiap halaman diberi watermark nama Anda dan tanggal unduh.</p>
            </div>
            <RouterLink class="btn btn-secondary self-start" style="min-height: 44px; white-space: normal; max-width: 100%; text-align: left" to="/unit/laporan">
              <i class="ri-file-download-line" aria-hidden="true"></i>Unduh laporan divisi (PDF{{ d.halamanPdf ? `, ${d.halamanPdf} halaman` : '' }})
            </RouterLink>
            <span class="b3 muted tnum">{{ unduhTeks }}</span>
          </section>
        </div>
      </template>

      <div class="info flex items-start gap-3" role="note">
        <i class="ri-shield-check-line" style="font-size: 20px" aria-hidden="true"></i>
        <div class="flex flex-col gap-1">
          <span class="b2s">Anda hanya melihat Divisi {{ nama }}, tanpa nama. Jawaban per orang tidak dibuka untuk kepala divisi.</span>
          <span class="b2">
            Pembanding hanya median {{ nDiv || 'semua' }} divisi; angka internal divisi lain tidak ditampilkan. Nama divisi atau departemen lain hanya muncul di temuan lintas divisi, bersama angka hubungan kedua unit. Divisi
            dengan kurang dari {{ h?.kelompokMinimal ?? 5 }} orang digabung.
          </span>
        </div>
      </div>
    </div>
  </AppShell>
</template>

<style scoped>
.kartu-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
.kartu-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
@media (max-width: 960px) {
  .kartu-3,
  .kartu-4 {
    grid-template-columns: minmax(0, 1fr);
  }
}
.banner {
  border-left: 4px solid var(--action);
}
.lintas {
  border-left: 4px solid var(--status-warn-text);
}
.pasangan {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
}
@media (max-width: 960px) {
  .pasangan {
    grid-template-columns: minmax(0, 1fr);
  }
}
.pbaris {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 36px;
}
.ptrack {
  position: relative;
  height: 28px;
  margin-right: 56px;
}
.pbar {
  position: absolute;
  left: 0;
  top: 2px;
  height: 24px;
  border-radius: 0 4px 4px 0;
}
.pbar-a,
.sw-a {
  background: var(--action);
}
.pbar-b,
.sw-b {
  background: var(--line-grey);
}
.pval {
  position: absolute;
  top: 4px;
  white-space: nowrap;
}
.sw {
  width: 12px;
  height: 12px;
  border-radius: 2px;
  display: inline-block;
}
.pilihan {
  cursor: pointer;
  min-height: 44px;
  border-left: 3px solid var(--line-grey);
}
.pilihan-on {
  border-left-color: var(--action);
}
</style>
