<script setup lang="ts">
/**
 * MVP-E7 · Hasil survei (manajemen, HR manager). Membaca salinan versi terbit dari server apa adanya (GET /hasil).
 * - Kartu "Cara memaknai hasil" pada kunjungan pertama; "Sudah paham, sembunyikan" disimpan per akun.
 * - Ringkasan 10 detik dengan satu tombol utama "Baca temuan utama".
 * - Warna hanya pada tingkat respons (batas 80/60) dan kategori temuan/kecenderungan ke dalam dari server, selalu bertulisan.
 * - State: memuat, gagal memuat, belum terbit (US-50), versi ditarik (US-71). Tanpa nama orang.
 * Rute /hasil/temuan/:kode membuka rincian temuan itu.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import { get, post } from '@/lib/api';
import { IKON_KATEGORI, KPI_KATEGORI, PILL_KATEGORI, tglLengkap, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';
import BelumTerbit from './_komponen/BelumTerbit.vue';
import VersiDitarik from './_komponen/VersiDitarik.vue';
import TemuanKartu from './_komponen/TemuanKartu.vue';
import { dua, persenTampil, porsi, satu } from './_komponen/format';
import { LABEL_KATEGORI, LABEL_PERAN, LABEL_TERTUTUP, URUT_PERAN, judulHasil, type HasilPerusahaan, type JaringanPerusahaan, type Kelompok } from './_komponen/tipe';

const route = useRoute();
const q = useQuery({ queryKey: ['hasil', 'perusahaan'], queryFn: () => get<HasilPerusahaan>('/hasil') });
const d = computed(() => q.data.value);
const h = computed(() => d.value?.hasil ?? null);
const sekarang = new Date();

// ---- Pengantar (US-36)
const pengantar = ref(true);
watch(
  () => d.value?.pengantarDisembunyikan,
  (v) => {
    if (v !== undefined) pengantar.value = !v;
  },
  { immediate: true },
);
const menyimpan = ref(false);
async function sembunyikan() {
  pengantar.value = false;
  if (menyimpan.value) return;
  menyimpan.value = true;
  try {
    await post('/hasil/pengantar/sembunyikan');
  } catch {
    /* pilihan tetap berlaku di layar ini; akan disimpan lagi lain kali */
  } finally {
    menyimpan.value = false;
  }
}
const ITEM_PENGANTAR = [
  { n: '1', h: 'Pola hubungan, bukan kinerja', t: 'Angka menggambarkan siapa bekerja sama, berbagi informasi, dan memberi saran. Angka tidak menilai orang atau divisi.' },
  { n: '2', h: 'Wajar lebih banyak ke dalam', t: 'Tim hampir selalu lebih sering berhubungan dengan anggotanya sendiri. Itu bukan masalah.' },
  {
    n: '3',
    h: 'Selalu dengan pembanding',
    t: 'Setiap angka dibaca bersama pembandingnya, biasanya median (nilai tengah) divisi, bukan dinilai sendirian. Warna hijau, kuning, atau merah muda hanya dipakai bila batasnya punya dasar penelitian atau uji statistik, selalu dengan label.',
  },
  { n: '4', h: 'Pola adalah dugaan awal', t: 'Temuan perlu didiskusikan dengan tim terkait sebelum diambil keputusan.' },
];

// ---- Chip versi dan subjudul
const chip = computed(() => {
  const x = d.value;
  if (!x) return null;
  if (x.keadaan === 'terbit' && x.versi) return { cls: 'pill-brand', ikon: 'ri-git-commit-line', teks: `Versi ${x.versi.versi} · terbit ${tglLengkap(x.versi.terbitPada)}` };
  if (x.keadaan === 'ditarik' && x.ditarik) return { cls: 'pill-neutral', ikon: 'ri-arrow-go-back-line', teks: `Versi ${x.ditarik.versi} · ditarik ${tglLengkap(x.ditarik.ditarikPada)}` };
  return { cls: 'pill-neutral', ikon: 'ri-time-line', teks: 'Belum ada versi terbit' };
});
const catatanVersi = computed(() => (d.value?.keadaan === 'terbit' ? d.value.versi?.catatan : d.value?.keadaan === 'ditarik' ? d.value.ditarik?.catatan : null) ?? null);
const subjudul = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (x.keadaan === 'terbit' && h.value) return `${h.value.respons.selesai} dari ${h.value.respons.diundang} pegawai mengisi · keadaan ${waktuLengkap(sekarang)}`;
  if (x.keadaan === 'ditarik' && x.ditarik) return `Terbit ${tglLengkap(x.ditarik.terbitPada)} · ditarik untuk koreksi`;
  return `Keadaan ${waktuLengkap(sekarang)}`;
});

// ---- Cara membaca
const perDivisiTeks = computed(() => {
  const per = h.value?.respons.perKelompok ?? [];
  const baik = per.filter((k) => k.kategori === 'baik' && !k.digabung);
  const lain = per.filter((k) => k.kategori !== 'baik' && !k.digabung && k.kategori);
  if (!per.length) return '';
  return `${baik.length} divisi Baik${lain.length ? `; ${lain.map((k) => `${k.nama} ${persenTampil(k.persen, true)} ${k.kategori === 'alert' ? LABEL_KATEGORI.alert : LABEL_KATEGORI.perlu_perhatian}`).join(', ')}` : ''}.`;
});
function caraRespons(diundang: number, batasDivisi = 70): [string, string][] {
  return [
    ['Apa yang diukur', `Persentase pegawai yang diundang (${diundang} orang) dan menyelesaikan keenam pertanyaan. Jawaban sebagian tidak dipakai dalam perhitungan.`],
    [
      'Kapan wajar atau perlu perhatian',
      `Baik 80% atau lebih, Perlu perhatian 60–79%, Perlu perhatian utama di bawah 60%, sama untuk perusahaan dan per divisi. ${perDivisiTeks.value} Dasar batas: penelitian tentang data jaringan yang hilang menunjukkan ukuran posisi orang dalam jaringan mulai tidak bisa diandalkan bila pengisian di bawah sekitar 70–80%.`,
    ],
    ['Pembanding', `Batas warna tetap 80% dan 60%. Ambang tutup pengumpulan (bawaan 80% total, ${batasDivisi}% per divisi) diatur terpisah oleh admin perusahaan.`],
    ['Bukan ukuran kinerja', 'Angka ini menunjukkan seberapa lengkap peta hubungan, bukan kedisiplinan atau kinerja divisi.'],
  ];
}
const gabungan = computed(() => h.value?.jaringan.find((j) => j.kunci.startsWith('__')) ?? h.value?.jaringan[0] ?? null);
const berlapis = computed(() => {
  const b = h.value?.berlapis;
  if (!b) return null;
  const total = b.perJumlahJaringan.reduce((a, x) => a + x, 0);
  const pct = (i: number) => (total ? porsi((b.perJumlahJaringan[i] ?? 0) / total) : '–');
  return { porsi: porsi(b.porsi), dua: pct(2), tiga: pct(3) };
});
const nDiv = computed(() => h.value?.jumlahDivisi ?? 0);
/** Nama jaringan sumber kartu "Hubungan lintas divisi" (E4 menampilkan angka per jaringan; definisinya sama). */
const jaringanLintas = computed(() => {
  const g = gabungan.value;
  if (!g) return '';
  if (!g.kunci.startsWith('__')) return `Jaringan ${g.label}.`;
  const n = (h.value?.jaringan.length ?? 1) - 1;
  return `Jaringan gabungan: ${n === 3 ? 'ketiga' : n} jaringan disatukan, satu pasangan dihitung sekali.`;
});
const lintasPerJaringan = computed(() =>
  (h.value?.jaringan ?? [])
    .filter((j) => !j.kunci.startsWith('__'))
    .map((j) => `${j.label} ${porsi(j.porsiLintasDivisi)}`)
    .join(' · '),
);
const caraLintas = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Porsi pasangan rekan di jaringan gabungan (${new Intl.NumberFormat('id-ID').format(gabungan.value?.jumlahHubungan ?? 0)} pasangan) yang berasal dari divisi berbeda. Cara hitungnya sama dengan angka per jaringan.`],
  ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi angka ini tidak diberi warna dan dibaca bersama acuan acak. Tim wajar lebih banyak berhubungan ke dalam. Warna per divisi ada di Perbandingan antardivisi.'],
  ['Pembanding', `Per jaringan: ${lintasPerJaringan.value}. Bila hubungan terbentuk acak tanpa memandang divisi (hanya mengikuti ukuran divisi), porsi lintas divisi sekitar ${porsi(gabungan.value?.acuanAcakLintasDivisi)}. Angka acak ini acuan untuk membaca, bukan target.`],
  ['Bukan ukuran kinerja', 'Lebih banyak hubungan lintas divisi tidak otomatis lebih baik.'],
]);
const caraBerlapis = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Porsi pasangan rekan yang terhubung di minimal 2 dari 3 jaringan (kolaborasi kerja, berbagi informasi, dukungan dan saran): ${berlapis.value?.dua} di dua jaringan, ${berlapis.value?.tiga} di ketiganya.`],
  ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi angka ini tidak diberi warna. Hubungan berlapis biasanya lebih erat dan saling percaya; hubungan satu lapis tetap berguna untuk tugas tertentu.'],
  ['Pembanding', 'Angka per divisi tidak ditampilkan karena tidak dipakai untuk memeringkat. Gelombang berikutnya menjadi pembanding tambahan. Gabungan memakai ketiga jaringan.'],
  ['Bukan ukuran kinerja', 'Tidak dipakai untuk memeringkat divisi dan tidak diubah menjadi skor tunggal 0–100.'],
]);

// ---- Perbandingan antardivisi
const pilihJaringan = ref<string | null>(null);
watch(
  h,
  (v) => {
    if (v && !pilihJaringan.value) pilihJaringan.value = v.jaringanUtama ?? v.jaringan[0]?.kunci ?? null;
  },
  { immediate: true },
);
const jar = computed<JaringanPerusahaan | null>(() => h.value?.jaringan.find((j) => j.kunci === pilihJaringan.value) ?? null);
const tabel = ref(false);
const pusat = computed(() => new Set((h.value?.temuan ?? []).filter((t) => t.jenis === 'pusat_informasi' && t.jaringan === pilihJaringan.value).flatMap((t) => t.unit)));
const kodePusat = computed(() => (h.value?.temuan ?? []).find((t) => t.jenis === 'pusat_informasi' && t.jaringan === pilihJaringan.value)?.kode ?? null);
const urut = computed(() => [...(jar.value?.kelompok ?? [])].sort((a, b) => (b.keLuarPerAnggota ?? -1) - (a.keLuarPerAnggota ?? -1)));
const skala = computed(() => {
  const vals = urut.value.map((k) => k.keLuarPerAnggota ?? 0).concat(jar.value?.medianKeLuar ?? 0);
  const m = Math.max(1, ...vals);
  return Math.ceil((m * 1.05) / 2) * 2;
});
const lebar = (x: number | null | undefined) => `${Math.max(0, Math.min(100, ((x ?? 0) / skala.value) * 100)).toFixed(2)}%`;
const labelKecenderungan = (k: Kelompok) => {
  if (k.digabung) return { cls: 'pill-neutral', ikon: 'ri-group-line', teks: 'Digabung', ket: 'tanpa warna sendiri' };
  if (!k.kategoriKecenderungan) return { cls: 'pill-neutral', ikon: 'ri-subtract-line', teks: 'Tanpa kode warna', ket: '' };
  const teks = LABEL_KATEGORI[k.kategoriKecenderungan];
  const ket = k.labelSilo ? 'Cenderung tertutup ke luar kelompoknya' : pusat.value.has(k.nama) ? `Pusat informasi lintas divisi${kodePusat.value ? ` (${kodePusat.value})` : ''}` : '';
  return { cls: PILL_KATEGORI[k.kategoriKecenderungan], ikon: IKON_KATEGORI[k.kategoriKecenderungan], teks, ket };
};
const ariaGrafik = computed(() => {
  const j = jar.value;
  if (!j) return '';
  return `Grafik batang mendatar, hubungan ke luar per anggota di jaringan ${j.label}, dari terbesar: ${urut.value
    .map((k) => `${k.nama} ${satu(k.keLuarPerAnggota)} (${labelKecenderungan(k).teks}${k.labelSilo ? `, ${LABEL_TERTUTUP}` : ''})`)
    .join('; ')}. Median ${nDiv.value} divisi ${satu(j.medianKeLuar)}.`;
});
const caraGrafik = computed<[string, string][]>(() => [
  [
    'Apa yang diukur',
    'Grafik: rata-rata jumlah hubungan setiap anggota dengan rekan di divisi lain. Tabel juga memuat kerapatan interaksi dalam divisi: seberapa banyak anggota saling menyebut sebagai rekan, dibanding semua kemungkinan, dari 0 (tidak ada yang saling menyebut) sampai 1 (semua saling menyebut).',
  ],
  [
    'Kapan wajar atau perlu perhatian',
    'Warna menunjukkan kecenderungan ke dalam tiap divisi. Perlu perhatian utama (cenderung tertutup ke luar kelompoknya): hubungan divisi ke luar terbatas, jauh lebih sedikit daripada porsi yang akan terjadi bila pegawai memilih rekan secara asal, dengan memperhitungkan ukuran divisinya; aturan labelnya terpenuhi; dan sifat kerja "saling bergantung dengan divisi lain" sudah dikonfirmasi. Perlu perhatian: lebih terbatas ke luar tetapi sifat kerjanya tidak menuntut kerja lintas divisi, atau polanya belum lolos uji (dugaan). Baik: terbuka ke luar, tidak lebih sedikit daripada porsi pilihan asal itu. Dasar warna: ukuran hubungan ke dalam dan ke luar yang lazim di penelitian jaringan organisasi, diuji terhadap pilihan asal dan dikoreksi karena beberapa divisi diuji sekaligus.',
  ],
  ['Pembanding', `Garis putus-putus = median (nilai tengah) ${nDiv.value} divisi: ${satu(jar.value?.medianKeLuar)} untuk hubungan ke luar, ${dua(jar.value?.medianKerapatan)} untuk kerapatan interaksi dalam divisi. Bukan angka ideal.`],
  ['Bukan ukuran kinerja', 'Angka tinggi tidak berarti lebih baik. Divisi yang melayani banyak divisi wajar tinggi.'],
]);

// ---- Sebaran peran
const batasPinggiran = computed(() => h.value?.batasPinggiran ?? 2);
const jumlahPeran = computed(() => {
  const ks = jar.value?.kelompok ?? [];
  return { responden: ks.reduce((a, k) => a + k.responden, 0), ...Object.fromEntries(URUT_PERAN.map((r) => [r, ks.reduce((a, k) => a + k.peran[r], 0)])) } as Record<string, number>;
});
const caraPeran = computed<[string, string][]>(() => [
  [
    'Apa yang diukur',
    `Jumlah orang per peran. Paling sering dipilih rekan: paling banyak disebut rekan sebagai tempat bekerja sama atau bertanya. Jembatan antarkelompok: menghubungkan kelompok yang jarang terhubung satu sama lain. Penyambung jalur informasi: sering berada di jalur informasi antarkelompok. Tiga peran ini = 10% teratas di jaringan ini. Sedikit terhubung: paling banyak ${batasPinggiran.value} rekan di jaringan ini.`,
  ],
  [
    'Kapan wajar atau perlu perhatian',
    `Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi jumlah ini tidak diberi warna dan dibaca terhadap kolom Responden. Perhatikan bila hubungan bertumpu pada sedikit orang: 10% teratas menerima ${porsi(jar.value?.konsentrasi10)} sebutan${jar.value?.konsentrasi10TanpaKepala !== null && jar.value?.konsentrasi10TanpaKepala !== undefined ? ` (${porsi(jar.value.konsentrasi10TanpaKepala)} bila kepala divisi tidak dihitung)` : ''}. Sedikit terhubung tidak otomatis negatif; pegawai baru tidak diberi label ini.`,
  ],
  ['Pembanding', 'Bandingkan dengan kolom Responden. Aturan peran ditetapkan sebelum melihat data dan diuji ketahanannya.'],
  ['Bukan ukuran kinerja', 'Peran menggambarkan posisi dalam jaringan, bukan penilaian orang. Daftar jumlah, bukan peringkat; nama tidak ditampilkan.'],
]);

// ---- /hasil/temuan/:kode → buka dan gulir ke temuan itu
const kodeRute = computed(() => (typeof route.params.kode === 'string' ? route.params.kode.toUpperCase() : null));
watch(
  [kodeRute, h],
  async ([k, v]) => {
    if (!k || !v) return;
    await nextTick();
    document.getElementById(`temuan-${k}`)?.scrollIntoView({ block: 'start' });
  },
  { immediate: true },
);

const unduhTeks = computed(() => {
  const u = d.value?.unduhTerakhir;
  return u ? `Terakhir Anda unduh: ${waktuLengkap(u.pada)} · Versi ${u.versi}` : 'Anda belum pernah mengunduh laporan ini.';
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Hasil survei' }]">
    <div v-if="q.isPending.value" class="flex flex-col gap-4" aria-busy="true">
      <span class="sr-only" role="status">Memuat hasil survei</span>
      <div class="skeleton" style="height: 160px"></div>
      <div class="kartu-3"><div class="skeleton" style="height: 140px"></div><div class="skeleton" style="height: 140px"></div><div class="skeleton" style="height: 140px"></div></div>
      <div class="skeleton" style="height: 320px"></div>
    </div>

    <section v-else-if="q.isError.value || !d" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h3 flex items-center gap-2"><i class="ri-error-warning-line" style="font-size: 24px; color: var(--status-alert-text)" aria-hidden="true"></i>Hasil survei belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi. Bila masih gagal, hubungi tim analis.</p>
      <button class="btn btn-secondary" style="min-height: 44px" type="button" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else class="flex flex-col gap-6">
      <!-- Judul -->
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-2" style="flex: 1 1 560px; min-width: 0">
          <h1 class="h1">{{ judulHasil(d.gelombang.nama) }}</h1>
          <div class="flex flex-wrap items-center gap-2">
            <span v-if="chip" :class="['pill', chip.cls]"><i :class="chip.ikon" aria-hidden="true"></i>{{ chip.teks }}</span>
            <span v-if="catatanVersi" class="b2">Catatan versi: {{ catatanVersi }}</span>
            <span class="b2 muted tnum">{{ subjudul }}</span>
          </div>
        </div>
        <button v-if="h" class="btn btn-ghost btn-sm" style="min-height: 44px" type="button" :aria-expanded="pengantar" aria-controls="e7-pengantar" @click="pengantar = !pengantar">
          <i class="ri-book-open-line" aria-hidden="true"></i>Cara memaknai hasil
        </button>
      </div>

      <!-- Belum terbit (US-50) -->
      <BelumTerbit
        v-if="d.keadaan === 'belum_terbit' && d.belum"
        judul="Hasil analisis belum dirilis"
        :kalimat="d.kalimatBelum"
        :tahap="d.belum.tahap"
        :respons="d.belum.respons"
        label-respons="Tingkat respons akhir"
        :keterangan-respons="`${d.belum.respons.selesai} dari ${d.belum.respons.diundang} pegawai · batas ${d.belum.respons.batas}%.`"
        :cara="caraRespons(d.belum.respons.diundang)"
      />

      <!-- Versi ditarik (US-71) -->
      <VersiDitarik v-if="d.ditarik" :d="d.ditarik" :ada-versi-lain="d.keadaan === 'terbit' ? (d.versi?.versi ?? null) : null" />

      <!-- Hasil terbit -->
      <template v-if="d.keadaan === 'terbit' && h">
        <section v-if="pengantar" id="e7-pengantar" class="card flex flex-col gap-4 pengantar" style="padding: 24px" aria-labelledby="pengantar-judul">
          <div class="flex flex-col gap-1">
            <h2 id="pengantar-judul" class="h2">Cara memaknai hasil</h2>
            <p class="b2 muted m-0">Baca sekali sebelum melihat angka. Sekitar 1 menit.</p>
          </div>
          <div class="kartu-4">
            <div v-for="it in ITEM_PENGANTAR" :key="it.n" class="section flex flex-col gap-2" style="background: var(--bg-light)">
              <span class="inline-flex items-center gap-2"><span class="idx b2s" aria-hidden="true">{{ it.n }}</span><span class="b2s">{{ it.h }}</span></span>
              <span class="b2">{{ it.t }}</span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <button class="btn btn-secondary" style="min-height: 44px" type="button" @click="sembunyikan"><i class="ri-check-line" aria-hidden="true"></i>Sudah paham, sembunyikan</button>
            <span class="b3 muted">Bisa dibuka lagi lewat tombol "Cara memaknai hasil" di kanan atas.</span>
          </div>
        </section>

        <!-- Ringkasan 10 detik -->
        <section class="card flex flex-col gap-5" style="padding: 24px" aria-labelledby="ringkas-judul">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="flex flex-col gap-1" style="flex: 1 1 520px; min-width: 0">
              <h2 id="ringkas-judul" class="h2">{{ h.ringkasan.judul }}</h2>
              <p class="b2 muted m-0">Ringkasan ini dibaca dari kiri ke kanan: keandalan data, temuan, lalu apa yang dibahas berikutnya.</p>
            </div>
            <a class="btn btn-primary" style="min-height: 44px" href="#e7-temuan"><i class="ri-arrow-down-line" aria-hidden="true"></i>Baca temuan utama</a>
          </div>
          <div class="kartu-3">
            <div class="section flex flex-col gap-2">
              <span class="b3s muted">1 · Keandalan data</span>
              <span class="b2s tnum">{{ h.ringkasan.keandalan.judul }}</span>
              <span class="b2">{{ h.ringkasan.keandalan.isi }}</span>
            </div>
            <div class="section flex flex-col gap-2">
              <span class="b3s muted">2 · Temuan utama</span>
              <ul v-if="h.temuan.length" class="b2 m-0 flex flex-col gap-1" style="padding-left: 18px; list-style: disc">
                <li v-for="t in h.temuan" :key="t.kode">{{ t.judul }}{{ t.dugaan ? ' (dugaan)' : '' }}</li>
              </ul>
              <span v-else class="b2">Belum ada temuan di versi ini.</span>
            </div>
            <div class="section flex flex-col gap-2">
              <span class="b3s muted">3 · Bahas berikutnya</span>
              <span class="b2">{{ h.ringkasan.bahas }}</span>
              <!-- Keputusan PO 31 Des: jalan dari temuan ke program (manajemen saja; HR manager tanpa tautan ini). -->
              <RouterLink v-if="d.peran === 'management'" to="/program" class="link b2 inline-flex items-center gap-1 self-start" style="min-height: 44px; margin-top: auto">
                <i class="ri-flag-line" aria-hidden="true"></i>Program tindak lanjut
              </RouterLink>
            </div>
          </div>
        </section>

        <!-- Tiga kartu -->
        <section class="kartu-3" aria-label="Angka utama">
          <div :class="['kpi flex flex-col gap-2', h.respons.kategori ? KPI_KATEGORI[h.respons.kategori] : '']" style="min-width: 0">
            <span class="b2s">Tingkat respons</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ persenTampil(h.respons.persen) }}</span>
              <span v-if="h.respons.kategori" :class="['pill', PILL_KATEGORI[h.respons.kategori]]"><i :class="IKON_KATEGORI[h.respons.kategori]" aria-hidden="true"></i>{{ h.respons.labelKategori }}</span>
            </div>
            <p class="b2 tnum m-0">
              {{ h.respons.selesai }} dari {{ h.respons.diundang }} pegawai · batas {{ h.respons.batas }}%.<template v-if="h.respons.semuaDivisiDiAtasBatas"> Semua divisi {{ h.respons.batasDivisi }}% atau lebih.</template>
            </p>
            <div style="margin-top: auto"><CaraMembaca judul="Tingkat respons" :isi="caraRespons(h.respons.diundang, h.respons.batasDivisi)" /></div>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Hubungan lintas divisi</span>
            <span class="h1 tnum">{{ porsi(gabungan?.porsiLintasDivisi) }}</span>
            <p class="b3 muted m-0">{{ jaringanLintas }}</p>
            <p class="b2 tnum m-0">Bila hubungan terbentuk acak tanpa memandang divisi, sekitar {{ porsi(gabungan?.acuanAcakLintasDivisi) }}. Tim wajar lebih banyak berhubungan ke dalam.</p>
            <div style="margin-top: auto"><CaraMembaca judul="Hubungan lintas divisi" :isi="caraLintas" /></div>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Hubungan berlapis</span>
            <span class="h1 tnum">{{ berlapis?.porsi }}</span>
            <p class="b2 tnum m-0">Tidak dipakai untuk memeringkat divisi.</p>
            <p class="b3 muted tnum m-0">Pasangan rekan di minimal 2 jaringan: {{ berlapis?.dua }} di dua jaringan, {{ berlapis?.tiga }} di ketiganya.</p>
            <div style="margin-top: auto"><CaraMembaca judul="Hubungan berlapis" :isi="caraBerlapis" /></div>
          </div>
        </section>

        <!-- Temuan utama (US-70) -->
        <section id="e7-temuan" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="temuan-judul">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div class="flex flex-col gap-1" style="flex: 1 1 520px; min-width: 0">
              <h2 id="temuan-judul" class="h2">Temuan utama</h2>
              <p class="b2 muted m-0">
                {{ h.temuan.length ? `${h.temuan.length} temuan yang sudah diperiksa tim analis.` : 'Belum ada temuan di versi ini.' }} Setiap temuan adalah dugaan awal untuk didiskusikan. Angka ini menggambarkan pola interaksi, bukan penilaian kinerja. Angka divisi yang anggotanya sedikit dibaca sebagai kecenderungan.
              </p>
            </div>
            <span class="b3 muted" style="flex: 1 1 320px">
              Keyakinan = kekuatan bukti: konsistensi antaruji, ketahanan hasil, dan catatan uji kualitas. Aturannya sama untuk semua temuan dan tercantum di lampiran laporan. Label "Dugaan" berarti temuan perlu dikonfirmasi lewat diskusi, bukan berarti salah.
            </span>
          </div>
          <div class="flex flex-col gap-3">
            <TemuanKartu v-for="t in h.temuan" :key="t.kode" :t="t" :terbuka="kodeRute === t.kode" />
          </div>
        </section>

        <!-- Perbandingan antardivisi (US-37) -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="banding-judul">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex flex-col gap-1" style="flex: 1 1 520px; min-width: 0">
              <h2 id="banding-judul" class="h2">Perbandingan antardivisi</h2>
              <p class="b2 muted m-0">Seberapa banyak setiap divisi berhubungan dengan divisi lain, dibandingkan dengan median {{ nDiv }} divisi.</p>
            </div>
            <button class="btn btn-secondary btn-sm" style="min-height: 44px" type="button" :aria-pressed="tabel" aria-controls="e7-grafik" @click="tabel = !tabel">
              <i :class="tabel ? 'ri-bar-chart-horizontal-line' : 'ri-table-line'" aria-hidden="true"></i>{{ tabel ? 'Lihat sebagai grafik' : 'Lihat sebagai tabel' }}
            </button>
          </div>
          <div role="tablist" aria-label="Jaringan" class="tabs">
            <button
              v-for="j in h.jaringan"
              :key="j.kunci"
              :class="['tab', { 'tab-on': j.kunci === pilihJaringan }]"
              type="button"
              role="tab"
              :aria-selected="j.kunci === pilihJaringan"
              @click="pilihJaringan = j.kunci"
            >
              {{ j.label }}
            </button>
          </div>
          <CaraMembaca judul="Hubungan ke luar per anggota" :isi="caraGrafik" />
          <div v-if="jar" id="e7-grafik" class="flex flex-col gap-2">
            <h3 class="h3">Hubungan ke luar per anggota · {{ jar.label }}</h3>
            <template v-if="!tabel">
              <div role="img" :aria-label="ariaGrafik" class="flex flex-col">
                <div class="hrow" aria-hidden="true" style="min-height: 28px">
                  <span></span>
                  <div class="htrack" style="height: 28px">
                    <span class="b3s tnum median-label" :style="{ left: lebar(jar.medianKeLuar) }">Median {{ nDiv }} divisi: {{ satu(jar.medianKeLuar) }}</span>
                  </div>
                </div>
                <div v-for="k in urut" :key="k.nama" class="hrow" aria-hidden="true" :class="{ sorot: k.labelSilo }">
                  <span :class="k.labelSilo ? 'b2s' : 'b2'" style="padding-left: 8px">{{ k.nama }}</span>
                  <div class="htrack">
                    <div class="hmed" :style="{ left: lebar(jar.medianKeLuar) }"></div>
                    <div class="hbar" :style="{ width: lebar(k.keLuarPerAnggota) }"></div>
                    <span class="hval" :style="{ left: `calc(${lebar(k.keLuarPerAnggota)} + 4px)` }">
                      <span class="b2s tnum">{{ satu(k.keLuarPerAnggota) }}</span>
                      <span v-if="!k.labelSilo && pusat.has(k.nama)" class="b3 muted">pusat informasi</span>
                      <span v-if="k.digabung" class="b3 muted">digabung</span>
                    </span>
                  </div>
                  <span v-if="k.labelSilo" class="pill pill-alert pil-hp"><i class="ri-alarm-warning-line"></i>{{ LABEL_KATEGORI.alert }} · {{ LABEL_TERTUTUP }}</span>
                </div>
                <div class="hrow" aria-hidden="true" style="min-height: 24px">
                  <span></span>
                  <div class="htrack b3 muted tnum" style="height: 24px; border-top: 1px solid var(--line-grey)">
                    <span style="position: absolute; left: 0; top: 4px">0</span>
                    <span style="position: absolute; left: 50%; top: 4px; transform: translateX(-50%)">{{ skala / 2 }}</span>
                    <span style="position: absolute; right: 0; top: 4px">{{ skala }}</span>
                  </div>
                </div>
              </div>
              <p class="b3 muted m-0">
                Diurutkan dari terbesar. Garis putus-putus = median {{ nDiv }} divisi. Label "cenderung tertutup ke luar kelompoknya" hanya muncul bila memenuhi aturan labelnya dan sifat kerja divisi sudah dikonfirmasi. Kategori setiap divisi ada di Lihat sebagai tabel.
              </p>
            </template>
            <div v-else class="table-scroll relative">
              <table class="t">
                <caption class="sr-only">Perbandingan antardivisi, jaringan {{ jar.label }}</caption>
                <thead>
                  <tr>
                    <th scope="col">Divisi</th>
                    <th scope="col" class="num">Responden</th>
                    <th scope="col" class="num">Kerapatan interaksi dalam</th>
                    <th scope="col" class="num">Ke luar per anggota</th>
                    <th scope="col">Kecenderungan ke dalam</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="k in jar.kelompok" :key="k.nama">
                    <td class="b2s">{{ k.nama }}</td>
                    <td class="num">{{ k.responden }}</td>
                    <td class="num">{{ dua(k.kerapatanDalam) }}</td>
                    <td class="num">{{ satu(k.keLuarPerAnggota) }}</td>
                    <td class="b2">
                      <span class="inline-flex flex-wrap items-center gap-2">
                        <span :class="['pill', labelKecenderungan(k).cls]"><i :class="labelKecenderungan(k).ikon" aria-hidden="true"></i>{{ labelKecenderungan(k).teks }}</span>
                        <span>{{ labelKecenderungan(k).ket }}</span>
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td class="b2s baris-median">Median {{ nDiv }} divisi</td>
                    <td class="num baris-median">{{ jumlahPeran.responden }} total</td>
                    <td class="num b2s baris-median">{{ dua(jar.medianKerapatan) }}</td>
                    <td class="num b2s baris-median">{{ satu(jar.medianKeLuar) }}</td>
                    <td class="baris-median"></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- Sebaran peran + Laporan lengkap -->
        <div class="flex flex-wrap items-start gap-6">
          <section class="card flex flex-col gap-4" style="flex: 3 1 560px; min-width: 0; padding: 24px" aria-labelledby="peran-judul">
            <div class="flex flex-col gap-1">
              <h2 id="peran-judul" class="h2">Sebaran peran per divisi</h2>
              <p class="b2 muted m-0">Jumlah orang per peran di jaringan {{ jar?.label }}. Tanpa nama; daftar jumlah, bukan peringkat.</p>
            </div>
            <CaraMembaca judul="Sebaran peran per divisi" :isi="caraPeran" />
            <div class="table-scroll relative">
              <table class="t">
                <caption class="sr-only">Sebaran peran per divisi, jaringan {{ jar?.label }}, jumlah orang</caption>
                <thead>
                  <tr>
                    <th scope="col">Divisi</th>
                    <th scope="col" class="num">Responden</th>
                    <th v-for="r in URUT_PERAN" :key="r" scope="col" class="num">{{ LABEL_PERAN[r] }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="k in jar?.kelompok ?? []" :key="k.nama">
                    <td class="b2s">{{ k.nama }}</td>
                    <td class="num">{{ k.responden }}</td>
                    <td v-for="r in URUT_PERAN" :key="r" class="num">{{ k.peran[r] }}</td>
                  </tr>
                  <tr>
                    <td class="b2s baris-median">Jumlah</td>
                    <td class="num b2s baris-median">{{ jumlahPeran.responden }}</td>
                    <td v-for="r in URUT_PERAN" :key="r" class="num b2s baris-median">{{ jumlahPeran[r] }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="b3 muted m-0">Sedikit terhubung berarti terhubung dengan paling banyak {{ batasPinggiran }} rekan di jaringan ini; tidak otomatis negatif.</p>
          </section>

          <div class="flex flex-col gap-6" style="flex: 2 1 320px; min-width: 0">
            <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="lap-judul">
              <div class="flex flex-col gap-1">
                <h2 id="lap-judul" class="h2">Laporan lengkap</h2>
                <p class="b2 muted m-0">PDF{{ d.halamanPdf ? ` ${d.halamanPdf} halaman` : '' }}: temuan, perbandingan antardivisi, dan lampiran metode. Isinya sama dengan versi terbit di layar ini.</p>
              </div>
              <ul class="b2 m-0 flex flex-col gap-1" style="padding-left: 18px; list-style: disc">
                <li>Setiap halaman memuat versi dan tanggal terbit.</li>
                <li>Watermark nama Anda dan tanggal unduh.</li>
                <li>Unduhan tercatat di riwayat.</li>
              </ul>
              <div class="flex flex-col gap-2">
                <RouterLink class="btn btn-secondary self-start" style="min-height: 44px" to="/hasil/laporan"><i class="ri-file-download-line" aria-hidden="true"></i>Unduh laporan PDF</RouterLink>
                <span class="b3 muted tnum">{{ unduhTeks }}</span>
              </div>
            </section>
            <section v-if="d.peran === 'hr_manager'" class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="identitas-judul">
              <div class="flex flex-col gap-1">
                <h2 id="identitas-judul" class="h3 inline-flex items-center gap-2"><i class="ri-user-search-line" style="font-size: 20px" aria-hidden="true"></i>Data dengan identitas peserta</h2>
                <p v-if="d.persetujuan" class="b2 tnum m-0">Hanya peserta yang menyetujui: {{ d.persetujuan.setuju }} dari {{ d.persetujuan.terdampak }}.</p>
              </div>
              <RouterLink class="btn btn-secondary self-start" style="min-height: 44px" to="/hr/data-identitas"><i class="ri-user-search-line" aria-hidden="true"></i>Buka data dengan identitas peserta</RouterLink>
            </section>
          </div>
        </div>
      </template>

      <!-- Privasi -->
      <div class="info flex items-start gap-3" role="note">
        <i class="ri-shield-check-line" style="font-size: 20px" aria-hidden="true"></i>
        <div class="flex flex-col gap-1">
          <span class="b2s">Semua angka di halaman ini agregat, tanpa nama.</span>
          <ul class="b2 m-0 flex flex-col gap-1" style="padding-left: 18px; list-style: disc">
            <li>
              Divisi dengan kurang dari {{ h?.kelompokMinimal ?? 5 }} orang digabung agar tidak bisa ditebak.<template v-if="h && !h.adaDigabung"> Di {{ d.perusahaan }} tidak ada divisi yang perlu digabung.</template>
            </li>
            <li>Data dengan identitas peserta hanya dibuka tim analis dan HR manager; HR manager hanya melihat data peserta yang menyetujui.</li>
            <li>Kepala divisi hanya melihat hasil divisinya sendiri. Admin perusahaan tidak melihat hasil.</li>
          </ul>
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
.pengantar {
  border-top: 4px solid var(--color-accent-yellow-500);
}
.idx {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--action-soft);
  color: var(--action);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--line-grey);
}
.tab {
  min-height: 44px;
  padding: 10px 16px;
  border: 0;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  background: transparent;
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  color: var(--text-black);
  cursor: pointer;
}
.tab:hover {
  background: var(--bg-light-secondary);
}
.tab-on {
  border-bottom-color: var(--action);
  color: var(--action);
  font-weight: 600;
}
.hrow {
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr);
  align-items: center;
  min-height: 44px;
  border-radius: 8px;
}
.sorot {
  background: var(--bg-info);
}
.htrack {
  position: relative;
  height: 44px;
  margin-right: 200px;
}
.hbar {
  position: absolute;
  left: 0;
  top: 10px;
  height: 24px;
  background: var(--action);
  border-radius: 0 4px 4px 0;
}
.hval {
  position: absolute;
  top: 10px;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text-black);
  padding: 2px 6px 2px 2px;
  z-index: 1;
}
.hmed {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 2px dashed var(--text-black-secondary);
}
.median-label {
  position: absolute;
  top: 4px;
  transform: translateX(-50%);
  white-space: nowrap;
  padding: 0 4px;
  background: var(--bg-light);
}
.baris-median {
  background: var(--bg-light-secondary);
}
.pil-hp {
  /* Label "Perlu perhatian utama · cenderung tertutup ke luar kelompoknya" cukup panjang: di baris sendiri, di bawah batang. */
  grid-column: 2;
  justify-self: start;
  margin: 0 0 6px;
  white-space: normal;
}
@media (max-width: 640px) {
  /* Ponsel: nama divisi di atas batang supaya batang cukup panjang; label warna di baris sendiri. */
  .hrow {
    grid-template-columns: minmax(0, 1fr);
    padding: 4px 0;
  }
  .htrack {
    margin-right: 120px;
  }
  .pil-hp {
    grid-column: auto;
    margin: 0 0 4px 8px;
  }
}
</style>
