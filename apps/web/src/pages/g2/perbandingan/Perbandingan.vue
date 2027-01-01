<script setup lang="ts">
/**
 * MVP-E15 Layar 2 · Perbandingan antargelombang (manajemen, HR manager, kepala divisi untuk divisinya).
 * GET /hasil/perbandingan: angka dari salinan versi terbit kedua gelombang (server sudah menyaring per peran).
 * State: memuat, gagal memuat, belum ada ukur ulang, ukur ulang dijadwalkan/berjalan, ditutup belum terbit, siap, unit terlalu kecil.
 * Uji perubahan: salinan /2 gelombang ukur ulang memuat hasil uji permutasi (dihitung saat terbit) → "Berubah nyata",
 * "Belum berubah nyata", "Belum bisa disimpulkan". Tanpa uji (salinan /1): selisih netral seperti sebelumnya. Warna hanya untuk
 * tingkat respons, kategori temuan yang terbit, dan perubahan yang lolos uji (batasnya punya dasar), selalu dengan label teks.
 * HR manager: perubahan posisi per orang lewat kode email + sesi data dengan identitas peserta (E10), tercatat di riwayat akses.
 */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import LoadState from '@/components/ui/LoadState.vue';
import { ApiError, get } from '@/lib/api';
import { IKON_KATEGORI, KPI_KATEGORI, PILL_KATEGORI, tglLengkap, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';

type Kategori = 'baik' | 'perlu_perhatian' | 'alert' | null;
type Gelombang = {
  nomor: number; nama: string; bulan: string | null; sebutan: string; status: string; dibukaTeks: string | null; ditutupTeks: string | null;
  versi: string | null; terbitPada: string | null; terbitTeks: string | null;
};
type Tahap = { label: string; keterangan: string; status: 'selesai' | 'berjalan' | 'menunggu' };
type Respons = { persen: number | null; teks: string; selesai: number; diundang: number; kategori: Kategori; labelKategori: string | null };
type Selisih = { nilai: number | null; arah: 'naik' | 'turun' | 'tetap' | null; teks: string };
type Program = { nama: string; penanggungJawab: string; target: string | null; status: string; statusLabel: string };
type Uji = { status: string; label: string; nada: 'baik' | 'perhatian' | 'info' | 'netral'; ikon: string; kalimat: string };
type UjiRingkas =
  | { tersedia: false; kalimat: string }
  | { tersedia: true; kalimat: string; judul: string; berubahNyata: number; total: number; putaran: number; kartu: { judul: string; isi: string } };
type Temuan = {
  kode: string; judul: string; jaringan: string; labelJaringan: string; ukuran: string; bisaDibandingkan: boolean; catatan: string | null;
  lama: { teks: string; kategori: Kategori; labelKategori: string | null; dugaan: boolean };
  baru: { teks: string; kategori: Kategori; labelKategori: string | null; dugaan: boolean; terbitLagi: boolean; kode: string | null } | null;
  selisih: Selisih | null;
  pembanding: { label: string; lama: string; baru: string } | null;
  program: Program[];
  uji?: Uji | null;
};
type BarisDivisi = { nama: string; digabung: boolean; respons: { lama: string; baru: string }; lamaTeks: string; baruTeks: string; selisih: Selisih; uji?: Uji | null };
type DivisiJaringan = {
  kunci: string; label: string; bisaDibandingkan: boolean; baris: BarisDivisi[]; median: { lama: string; baru: string; selisih: string };
  dihitungUlang?: { butirSama: string[] } | null; kalimatUji?: string | null;
};
type Res = {
  sekarang: string;
  peran: 'management' | 'hr_manager' | 'unit_head';
  keadaan: 'belum_ada' | 'dijadwalkan' | 'belum_terbit' | 'siap';
  kalimat: string | null;
  tautan: { hasil: string; program: string };
  gelombangLama: Gelombang | null;
  gelombangBaru: Gelombang | null;
  tahap: Tahap[];
  berikutnya: (Gelombang & { kalimat: string }) | null;
  divisiAnda?: string | null;
  terlaluKecil?: boolean;
  kalimatTerlaluKecil?: string;
  dibandingkan?: { jaringan: { kunci: string; label: string; status: string; bisaDibandingkan: boolean }[]; jaringanSama: number; pertanyaanSama: number; pertanyaanTidak: number; kalimat: string };
  respons?: { lama: Respons; baru: Respons } | null;
  peserta?: { keduaGelombang: number; pegawaiBaru: number; pegawaiBaruMengisi: number; keluar: number } | null;
  temuan?: Temuan[];
  divisi?: DivisiJaringan[];
  ujiPerubahan?: UjiRingkas;
  perOrang?: { tersedia: boolean };
};
type PerOrang = {
  lingkupLabel: string; disembunyikan: number; kalimat: string;
  orang: { id: string; nama: string; kode: string; posisi: string; divisi: string; berubah: boolean; jaringan: { jaringan: string; label: string; peranLama: string; peranBaru: string; berubah: boolean }[] }[];
};

const q = useQuery({ queryKey: ['hasil', 'perbandingan'], queryFn: () => get<Res>('/hasil/perbandingan') });
const d = computed(() => q.data.value ?? null);
const gagal = computed(() =>
  q.isError.value ? `${q.error.value instanceof ApiError ? q.error.value.message : 'Periksa koneksi, lalu coba lagi.'} Data hasil survei Anda aman.` : null,
);

// Keputusan PO 31 Des: gelombang disebut dengan bulan dan tahun ("Survei Jan 2027"), tanpa nomor.
const sL = computed(() => d.value?.gelombangLama?.sebutan ?? 'survei sebelumnya');
const sB = computed(() => d.value?.gelombangBaru?.sebutan ?? 'survei ukur ulang');
const bulanL = computed(() => d.value?.gelombangLama?.bulan ?? '');
const bulanB = computed(() => d.value?.gelombangBaru?.bulan ?? '');
const siap = computed(() => d.value?.keadaan === 'siap');
const kepala = computed(() => d.value?.peran === 'unit_head');

const chip = computed(() => {
  const x = d.value;
  if (!x) return null;
  if (x.keadaan === 'siap' && x.gelombangBaru)
    return { cls: 'pill-brand', ikon: 'ri-git-commit-line', teks: `${sB.value} · versi ${x.gelombangBaru.versi} · terbit ${x.gelombangBaru.terbitTeks}` };
  if (x.keadaan === 'belum_ada') return { cls: 'pill-neutral', ikon: 'ri-time-line', teks: 'Ukur ulang belum dijadwalkan' };
  return { cls: 'pill-neutral', ikon: 'ri-time-line', teks: `${sB.value} belum terbit` };
});
const subjudul = computed(() => {
  const x = d.value;
  if (!x) return '';
  const keadaan = `keadaan ${waktuLengkap(x.sekarang)}`;
  if (x.keadaan === 'siap' && x.gelombangLama)
    return `Dibandingkan dengan ${sL.value} versi ${x.gelombangLama.versi} (terbit ${x.gelombangLama.terbitTeks}) · ${keadaan}`;
  return `Keadaan ${waktuLengkap(x.sekarang)}`;
});
const judul = computed(() =>
  kepala.value && d.value?.divisiAnda ? `Perbandingan Divisi ${d.value.divisiAnda}: ${sL.value} dan ${sB.value}` : `Perbandingan ${sL.value} dan ${sB.value}`,
);

// ---- Ringkasan
const temuan = computed(() => d.value?.temuan ?? []);
const dibandingkanTemuan = computed(() => temuan.value.filter((t) => t.bisaDibandingkan && t.selisih));
const ringkasJudul = computed(() => {
  const n = temuan.value.length;
  if (!n) return kepala.value ? 'Tidak ada temuan gelombang sebelumnya untuk divisi Anda.' : 'Tidak ada temuan gelombang sebelumnya yang terbit.';
  return `${dibandingkanTemuan.value.length} dari ${n} temuan bisa dibandingkan sejak ${bulanL.value || sL.value}.`;
});
const ringkasIsi = computed(() => {
  const naik = dibandingkanTemuan.value.filter((t) => t.selisih?.arah === 'naik').length;
  const turun = dibandingkanTemuan.value.filter((t) => t.selisih?.arah === 'turun').length;
  const tetap = dibandingkanTemuan.value.filter((t) => t.selisih?.arah === 'tetap').length;
  const bagian = [naik ? `${naik} naik` : '', turun ? `${turun} turun` : '', tetap ? `${tetap} tidak berubah` : ''].filter(Boolean).join(', ');
  return `${bagian ? `Angkanya: ${bagian}. ` : ''}${d.value?.ujiPerubahan?.kalimat ?? ''}`;
});
const jumlahProgram = computed(() => temuan.value.reduce((a, t) => a + t.program.length, 0));
const uji = computed(() => (d.value?.ujiPerubahan?.tersedia ? d.value.ujiPerubahan : null));
const PILL_NADA: Record<Uji['nada'], string> = { baik: 'pill-good', perhatian: 'pill-warn', info: 'pill-info', netral: 'pill-neutral' };

// ---- Cara membaca
const CARA_RESPONS: [string, string][] = [
  ['Apa yang diukur', 'Persentase pegawai yang diundang dan menyelesaikan keenam pertanyaan, di tiap gelombang.'],
  ['Kapan wajar atau perlu perhatian', 'Baik 80% atau lebih, Perlu perhatian 60–79%, Perlu perhatian utama di bawah 60%. Batasnya sama untuk kedua gelombang.'],
  ['Pembanding', 'Yang mengisi tidak persis sama: ada pegawai baru dan pegawai yang sudah keluar. Angka di halaman ini memakai semua yang mengisi di tiap gelombang, sama dengan yang terbit.'],
  ['Bukan ukuran kinerja', 'Angka ini menunjukkan seberapa lengkap peta hubungan, bukan kedisiplinan atau kinerja divisi.'],
];
const CARA_PERUBAHAN: [string, string][] = [
  ['Apa yang diukur', 'Selisih angka gelombang baru dan gelombang sebelumnya untuk ukuran yang sama, di jaringan dan pertanyaan yang sama.'],
  [
    'Kapan disebut berubah nyata',
    'Bila selisihnya lebih besar daripada yang bisa muncul karena kebetulan, diuji dengan mengacak ulang data 1.000 kali. Uji ini belum ada di hasil terbit, jadi halaman ini belum menyebut perubahan mana pun berubah nyata.',
  ],
  ['Kode warna', 'Selisih tampil tanpa kode warna sampai uji perubahan tersedia. Kategori temuan (Perlu perhatian utama, Perlu perhatian) mengikuti hasil terbit tiap gelombang. Status program selalu abu-abu, karena target ditetapkan manajemen. Angka dan program dibaca sebagai keterkaitan, bukan sebab-akibat.'],
  ['Bukan ukuran kinerja', 'Angka yang belum bergerak tidak berarti program gagal. Enam bulan bisa terlalu singkat. Angka ini menggambarkan pola interaksi, bukan penilaian kinerja.'],
];
const CARA_PERUBAHAN_UJI: [string, string][] = [
  ['Apa yang diukur', 'Selisih angka gelombang baru dan gelombang sebelumnya untuk ukuran yang sama, di jaringan dan pertanyaan yang sama.'],
  [
    'Kapan disebut berubah nyata',
    'Bila selisihnya lebih besar daripada yang bisa muncul karena kebetulan. Sistem mengacak ulang data 1.000 kali (uji permutasi) pada orang yang mengisi di kedua gelombang. Berubah nyata bila selisih sebesar itu jarang muncul saat diacak. Batasnya dikoreksi karena banyak angka diuji sekaligus.',
  ],
  ['Kode warna', 'Hijau "Berubah nyata · sesuai arah program": lolos uji dan searah perbaikan temuan yang punya program. Kuning "Berubah nyata · berlawanan arah". Abu-abu "Belum berubah nyata" dan "Belum bisa disimpulkan" (terlalu sedikit orang yang mengisi di kedua gelombang). Status program selalu abu-abu, karena target ditetapkan manajemen. Keterkaitan, bukan sebab-akibat: "sesuai arah program" berarti angka bergerak searah tujuan program, belum tentu karena program itu.'],
  ['Bukan ukuran kinerja', '"Belum berubah nyata" tidak berarti program gagal. Enam bulan bisa terlalu singkat. Angka ini menggambarkan pola interaksi, bukan penilaian kinerja.'],
];
const CARA_DIVISI_UJI: [string, string][] = [
  ['Apa yang diukur', 'Rata-rata hubungan setiap anggota dengan rekan di divisi lain, di gelombang sebelumnya dan gelombang baru.'],
  ['Kapan disebut berubah nyata', 'Sama dengan temuan: uji permutasi 1.000 putaran pada orang yang mengisi di kedua gelombang, dikoreksi karena semua divisi diuji sekaligus.'],
  ['Pembanding', 'Median (nilai tengah) semua divisi di tiap gelombang. Bukan angka ideal. Angka divisi yang anggotanya sedikit dibaca sebagai kecenderungan.'],
  ['Bukan ukuran kinerja', 'Angka naik tidak otomatis lebih baik. Divisi yang melayani banyak divisi, seperti Teknologi Informasi, wajar tinggi.'],
];
const CARA_DIVISI: [string, string][] = [
  ['Apa yang diukur', 'Rata-rata hubungan setiap anggota dengan rekan di divisi lain, di gelombang sebelumnya dan gelombang baru.'],
  ['Kapan disebut berubah nyata', 'Sama dengan temuan: perlu uji pengacakan 1.000 putaran. Uji ini belum ada di hasil terbit, jadi selisih tampil netral.'],
  ['Pembanding', 'Median (nilai tengah) semua divisi di tiap gelombang. Bukan angka ideal. Angka divisi yang anggotanya sedikit dibaca sebagai kecenderungan.'],
  ['Bukan ukuran kinerja', 'Angka naik tidak otomatis lebih baik. Divisi yang melayani banyak divisi, seperti Teknologi Informasi, wajar tinggi.'],
];

// ---- Per divisi
const divisi = computed(() => d.value?.divisi ?? []);
const pilihJaringan = ref<string | null>(null);
const jaringanAktif = computed(() => divisi.value.find((j) => j.kunci === pilihJaringan.value) ?? divisi.value.find((j) => j.kunci === 'informasi') ?? divisi.value[0] ?? null);

const IKON_ARAH: Record<string, string> = { naik: 'ri-arrow-up-line', turun: 'ri-arrow-down-line', tetap: 'ri-subtract-line' };
const pillKat = (k: Kategori) => (k ? PILL_KATEGORI[k] : 'pill-neutral');

// ---- HR manager: per orang
const po = ref<PerOrang | null>(null);
const poMemuat = ref(false);
const poGagal = ref<{ pesan: string; perluAlasan: boolean } | null>(null);
const hanyaBerubah = ref(false);
const poBaris = computed(() => (po.value?.orang ?? []).filter((o) => !hanyaBerubah.value || o.berubah));
async function bukaPerOrang() {
  if (poMemuat.value) return;
  poMemuat.value = true;
  poGagal.value = null;
  try {
    po.value = await get<PerOrang>('/hasil/perbandingan/per-orang');
  } catch (e) {
    const perluAlasan = e instanceof ApiError && (e.code === 'perlu_alasan' || e.code === 'sesi_berakhir');
    poGagal.value = {
      perluAlasan,
      pesan:
        e instanceof ApiError && e.code === 'perlu_verifikasi_ulang'
          ? 'Masukkan kode dari email untuk membuka perubahan per orang. Tekan tombol lagi untuk meminta kode.'
          : e instanceof ApiError
            ? e.message
            : 'Periksa koneksi, lalu coba lagi.',
    };
  } finally {
    poMemuat.value = false;
  }
}
</script>

<template>
  <AppShell :breadcrumb="d?.gelombangLama ? [{ label: d.gelombangLama.nama }, { label: 'Perbandingan antargelombang' }] : [{ label: 'Perbandingan antargelombang' }]">
    <div class="flex flex-col gap-2" style="min-width: 0">
      <h1 class="h1">{{ judul }}</h1>
      <div v-if="d && chip" class="flex flex-wrap items-center gap-2">
        <span class="pill" :class="chip.cls"><i :class="chip.ikon" aria-hidden="true"></i>{{ chip.teks }}</span>
        <span class="b2 muted tnum">{{ subjudul }}</span>
      </div>
    </div>

    <LoadState :loading="q.isPending.value" :error="gagal" @retry="q.refetch()">
      <template v-if="d">
        <div v-if="d.berikutnya" class="info flex items-start gap-2" role="note">
          <i class="ri-information-line" aria-hidden="true" style="font-size: 20px"></i><span class="b2">{{ d.berikutnya.kalimat }}</span>
        </div>

        <!-- State: belum ada / dijadwalkan / berjalan / ditutup belum terbit -->
        <template v-if="!siap">
          <section class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" aria-labelledby="pb-belum">
            <div class="flex flex-col gap-2" style="flex: 1 1 480px; min-width: 0">
              <h2 id="pb-belum" class="h2">Perbandingan belum tersedia</h2>
              <p class="b2 tnum m-0">{{ d.kalimat }}</p>
            </div>
            <RouterLink v-if="d.gelombangLama?.versi" :to="d.tautan.hasil" class="btn btn-secondary" style="min-height: 44px">
              <i class="ri-pie-chart-line" aria-hidden="true"></i>Lihat hasil {{ sL }}
            </RouterLink>
          </section>
          <section v-if="d.tahap.length" class="card flex flex-col gap-4" aria-labelledby="pb-tahap">
            <h2 id="pb-tahap" class="h3">Tahap {{ sB }}</h2>
            <ol class="flex flex-col gap-3 m-0 p-0" style="list-style: none">
              <li v-for="s in d.tahap" :key="s.label" class="flex items-start gap-3">
                <span :class="['titik', `titik-${s.status}`]" aria-hidden="true">
                  <i :class="s.status === 'selesai' ? 'ri-check-line' : s.status === 'berjalan' ? 'ri-loader-4-line' : 'ri-lock-line'"></i>
                </span>
                <span class="flex flex-col">
                  <span :class="s.status === 'menunggu' ? 'b2' : 'b2s'">{{ s.label }}<span class="sr-only">, {{ s.status === 'selesai' ? 'selesai' : s.status === 'berjalan' ? 'sedang berjalan' : 'belum' }}</span></span>
                  <span class="b3 muted tnum">{{ s.keterangan }}</span>
                </span>
              </li>
            </ol>
          </section>
        </template>

        <!-- State: unit terlalu kecil -->
        <section v-else-if="d.terlaluKecil" class="card flex flex-col gap-2" style="padding: 24px" aria-labelledby="pb-kecil">
          <h2 id="pb-kecil" class="h2">Unit terlalu kecil untuk ditampilkan</h2>
          <p class="b2 m-0">{{ d.kalimatTerlaluKecil }}</p>
        </section>

        <!-- State: siap -->
        <template v-else>
          <section class="card flex flex-col gap-5" style="padding: 24px" aria-labelledby="pb-ringkas">
            <div class="flex flex-wrap items-center justify-between gap-4">
              <div class="flex flex-col gap-1" style="flex: 1 1 520px; min-width: 0">
                <h2 id="pb-ringkas" class="h2">{{ uji ? uji.judul : ringkasJudul }}</h2>
                <p class="b2 m-0">{{ ringkasIsi }}</p>
              </div>
              <a v-if="temuan.length" class="btn btn-primary" href="#pb-temuan" style="min-height: 44px"><i class="ri-arrow-down-line" aria-hidden="true"></i>Lihat perubahan per temuan</a>
            </div>
            <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
              <div class="section flex flex-col gap-2">
                <span class="b3s muted">1 · Yang dibandingkan</span>
                <span class="b2s tnum">{{ d.dibandingkan?.jaringanSama }} jaringan dan {{ d.dibandingkan?.pertanyaanSama }} pertanyaan yang sama</span>
                <span class="b2">{{ d.dibandingkan?.kalimat }}</span>
              </div>
              <div v-if="uji" class="section flex flex-col gap-2">
                <span class="b3s muted">2 · Berubah nyata</span>
                <span class="b2s">{{ uji.kartu.judul }}</span>
                <span class="b2">{{ uji.kartu.isi }}</span>
              </div>
              <div v-else class="section flex flex-col gap-2">
                <span class="b3s muted">2 · Uji perubahan</span>
                <span class="b2s">Belum tersedia</span>
                <span class="b2">Selisih tampil tanpa kode warna dan belum disebut berubah nyata.</span>
              </div>
              <div class="section flex flex-col gap-2">
                <span class="b3s muted">3 · Program tindak lanjut</span>
                <span class="b2s tnum">{{ jumlahProgram ? `${jumlahProgram} program terkait temuan` : 'Belum ada program terkait temuan' }}</span>
                <RouterLink :to="d.tautan.program" class="link b2" style="min-height: 44px; display: inline-flex; align-items: center">Buka program tindak lanjut</RouterLink>
              </div>
            </div>
          </section>

          <section v-if="d.respons" aria-label="Dasar perbandingan" class="flex flex-col gap-3">
            <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr))">
              <div class="kpi flex flex-col gap-2" :class="d.respons.baru.kategori ? KPI_KATEGORI[d.respons.baru.kategori] : ''" style="min-width: 0">
                <span class="b2s">Tingkat respons</span>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="h1 tnum">{{ d.respons.baru.teks }}</span>
                  <span v-if="d.respons.baru.kategori" class="pill" :class="PILL_KATEGORI[d.respons.baru.kategori]">
                    <i :class="IKON_KATEGORI[d.respons.baru.kategori]" aria-hidden="true"></i>{{ d.respons.baru.labelKategori }}
                  </span>
                </div>
                <p class="b2 tnum m-0">
                  {{ sB }}: {{ d.respons.baru.selesai }} dari {{ d.respons.baru.diundang }} {{ kepala ? 'anggota' : 'pegawai' }}. {{ sL }}: {{ d.respons.lama.teks }}
                  ({{ d.respons.lama.selesai }} dari {{ d.respons.lama.diundang }}).
                </p>
                <CaraMembaca judul="Tingkat respons dua gelombang" :isi="CARA_RESPONS" />
              </div>
              <div v-if="d.peserta" class="kpi flex flex-col gap-2" style="min-width: 0">
                <span class="b2s">Mengisi di kedua gelombang</span>
                <span class="h1 tnum">{{ d.peserta.keduaGelombang }} orang</span>
                <p class="b2 m-0">Angka di halaman ini memakai semua yang mengisi di tiap gelombang, sama dengan yang terbit.{{ uji ? ' Uji perubahan memakai orang-orang ini saja, agar tidak tercampur pegawai baru atau yang keluar.' : '' }}</p>
              </div>
              <div v-if="d.peserta" class="kpi flex flex-col gap-2" style="min-width: 0">
                <span class="b2s">Pegawai berganti</span>
                <span class="h1 tnum">{{ d.peserta.pegawaiBaru }} baru · {{ d.peserta.keluar }} keluar</span>
                <p class="b2 tnum m-0">{{ d.peserta.pegawaiBaruMengisi }} pegawai baru mengisi {{ sB }}.</p>
              </div>
            </div>
          </section>

          <!-- Per temuan -->
          <section id="pb-temuan" class="card flex flex-col gap-4" style="padding: 24px; scroll-margin-top: 24px" aria-labelledby="pb-temuan-h">
            <div class="flex flex-col gap-1">
              <h2 id="pb-temuan-h" class="h2">Perubahan per temuan</h2>
              <p class="b2 muted m-0">
                Temuan {{ sL }} yang terbit{{ kepala ? ' untuk divisi Anda' : '' }}. Setiap temuan memakai ukuran, jaringan, dan pertanyaan yang sama dengan
                {{ sL }}.
              </p>
              <p class="b2 m-0">Belum bisa disimpulkan: selisih kecil bisa terjadi karena kebetulan.</p>
            </div>
            <CaraMembaca judul="Perubahan" :isi="uji ? CARA_PERUBAHAN_UJI : CARA_PERUBAHAN" />
            <p v-if="!temuan.length" class="section b2 m-0">Tidak ada temuan untuk dibandingkan.</p>
            <article v-for="t in temuan" :key="t.kode" class="section flex flex-col gap-3" :aria-labelledby="`pb-${t.kode}`" style="padding: 16px 20px">
              <div class="flex items-start gap-4">
                <span class="b2s idx" aria-hidden="true">{{ t.kode }}</span>
                <div class="flex flex-col gap-3" style="flex: 1 1 auto; min-width: 0">
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="flex flex-col gap-1" style="flex: 1 1 420px; min-width: 0">
                      <h3 :id="`pb-${t.kode}`" class="h3"><span class="sr-only">Temuan {{ t.kode }}: </span>{{ t.judul }}</h3>
                      <span class="b3 muted">{{ t.labelJaringan }} · {{ t.ukuran }}</span>
                    </div>
                    <span v-if="t.uji" class="pill" :class="PILL_NADA[t.uji.nada]"><i :class="t.uji.ikon" aria-hidden="true"></i>{{ t.uji.label }}</span>
                    <span v-else class="pill pill-neutral">
                      <i :class="t.bisaDibandingkan ? 'ri-subtract-line' : 'ri-forbid-line'" aria-hidden="true"></i>{{ t.bisaDibandingkan ? 'Belum bisa disimpulkan' : 'Tidak bisa dibandingkan' }}
                    </span>
                  </div>
                  <div class="banding">
                    <div class="flex flex-col gap-1">
                      <span class="b3 muted">{{ sL }}</span>
                      <span class="h2 tnum">{{ t.lama.teks }}</span>
                      <span class="flex flex-wrap gap-1">
                        <span v-if="t.lama.labelKategori" class="pill" :class="pillKat(t.lama.kategori)">{{ t.lama.labelKategori }}</span>
                        <span v-else class="b3 muted">Tanpa kode warna</span>
                        <span v-if="t.lama.dugaan" class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>Dugaan</span>
                      </span>
                    </div>
                    <i class="ri-arrow-right-line muted" style="font-size: 24px; justify-self: center" aria-hidden="true"></i>
                    <div class="flex flex-col gap-1">
                      <span class="b3 muted">{{ sB }}</span>
                      <span class="h2 tnum">{{ t.baru ? t.baru.teks : '–' }}</span>
                      <span class="flex flex-wrap gap-1">
                        <template v-if="t.baru?.terbitLagi">
                          <span v-if="t.baru.labelKategori" class="pill" :class="pillKat(t.baru.kategori)">{{ t.baru.labelKategori }}</span>
                          <span v-else class="b3 muted">Tanpa kode warna</span>
                          <span v-if="t.baru.dugaan" class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>Dugaan</span>
                        </template>
                        <span v-else-if="t.baru" class="b3 muted">Tidak terbit sebagai temuan</span>
                        <span v-else class="b3 muted">Tidak dibandingkan</span>
                      </span>
                    </div>
                    <div class="flex flex-col gap-1">
                      <span v-if="t.selisih" class="b2s tnum flex items-center gap-2">
                        <i :class="IKON_ARAH[t.selisih.arah ?? 'tetap']" style="font-size: 20px" aria-hidden="true"></i>{{ t.selisih.teks }}
                      </span>
                      <span v-if="t.pembanding" class="b3 muted tnum">{{ t.pembanding.label }}: {{ t.pembanding.lama }} → {{ t.pembanding.baru }}</span>
                    </div>
                  </div>
                  <p v-if="t.uji" class="b2 tnum m-0"><span class="b2s">Hasil uji:</span> {{ t.uji.kalimat }}</p>
                  <p v-if="t.catatan" class="b2 m-0"><span class="b2s">Catatan:</span> {{ t.catatan }}</p>
                  <div v-for="p in t.program" :key="p.nama" class="card flex flex-wrap items-center justify-between gap-3" style="padding: 12px 16px">
                    <div class="flex items-start gap-2" style="flex: 1 1 380px; min-width: 0">
                      <i class="ri-flag-line" style="font-size: 20px; color: var(--action)" aria-hidden="true"></i>
                      <div class="flex flex-col gap-1">
                        <span class="b2s">Program: {{ p.nama }}</span>
                        <span class="b3 muted tnum">Penanggung jawab: {{ p.penanggungJawab }}{{ p.target ? ` · Target: ${p.target}` : '' }}</span>
                      </div>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="pill pill-neutral"><i class="ri-time-line" aria-hidden="true"></i>{{ p.statusLabel }}</span>
                      <RouterLink :to="d.tautan.program" class="btn btn-ghost btn-sm" style="min-height: 44px">Lihat program<i class="ri-arrow-right-s-line" aria-hidden="true"></i></RouterLink>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          </section>

          <!-- Per divisi -->
          <section v-if="divisi.length" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="pb-divisi-h">
            <div class="flex flex-col gap-1">
              <h2 id="pb-divisi-h" class="h2">{{ kepala ? 'Perubahan divisi Anda' : 'Perubahan per divisi' }}</h2>
              <p class="b2 muted m-0">Hubungan ke luar per anggota: rata-rata hubungan setiap anggota dengan rekan di divisi lain.</p>
            </div>
            <CaraMembaca judul="Perubahan per divisi" :isi="uji ? CARA_DIVISI_UJI : CARA_DIVISI" />
            <div class="flex flex-wrap gap-2" role="tablist" aria-label="Pilih jaringan">
              <button
                v-for="j in divisi"
                :key="j.kunci"
                type="button"
                role="tab"
                class="btn btn-sm"
                :class="jaringanAktif?.kunci === j.kunci ? 'btn-secondary' : 'btn-ghost'"
                :aria-selected="jaringanAktif?.kunci === j.kunci"
                style="min-height: 44px"
                @click="pilihJaringan = j.kunci"
              >
                {{ j.label }}
              </button>
            </div>
            <template v-if="jaringanAktif">
              <p v-if="jaringanAktif.dihitungUlang" class="info b2 m-0">
                Sebagian pertanyaan jaringan {{ jaringanAktif.label }} diubah. Angka kedua gelombang dihitung ulang hanya dengan pertanyaan yang sama ({{ jaringanAktif.dihitungUlang.butirSama.join(', ') }}).
              </p>
              <p v-if="!jaringanAktif.bisaDibandingkan" class="info b2 m-0">Pertanyaan jaringan {{ jaringanAktif.label }} tidak sama dengan {{ sL }}, jadi tampil tanpa perbandingan.</p>
              <div class="table-scroll">
                <table class="t">
                  <caption class="sr-only">Perubahan hubungan ke luar per anggota per divisi, jaringan {{ jaringanAktif.label }}, {{ sL }} dan {{ sB }}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Divisi</th>
                      <th scope="col" class="num">Tingkat respons {{ bulanL || sL }} → {{ bulanB || sB }}</th>
                      <th scope="col" class="num">{{ sL }}</th>
                      <th scope="col" class="num">{{ sB }}</th>
                      <th scope="col">Perubahan</th>
                      <th v-if="uji" scope="col">Hasil uji</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="r in jaringanAktif.baris" :key="r.nama">
                      <th scope="row" class="b2s">{{ r.nama }}<span v-if="r.digabung" class="b3 muted"> · digabung</span></th>
                      <td class="num">{{ r.respons.lama }} → {{ r.respons.baru }}</td>
                      <td class="num">{{ r.lamaTeks }}</td>
                      <td class="num">{{ r.baruTeks }}</td>
                      <td class="tnum">
                        <span class="flex items-center gap-1"><i v-if="r.selisih.arah" :class="IKON_ARAH[r.selisih.arah]" aria-hidden="true"></i>{{ r.selisih.teks }}</span>
                      </td>
                      <td v-if="uji">
                        <span v-if="r.uji" class="pill" :class="PILL_NADA[r.uji.nada]" :title="r.uji.kalimat"><i :class="r.uji.ikon" aria-hidden="true"></i>{{ r.uji.label }}</span>
                      </td>
                    </tr>
                    <tr>
                      <th scope="row" class="b2">Median {{ kepala ? 'semua divisi' : `${jaringanAktif.baris.length} divisi` }}</th>
                      <td class="num">—</td>
                      <td class="num">{{ jaringanAktif.median.lama }}</td>
                      <td class="num">{{ jaringanAktif.median.baru }}</td>
                      <td class="tnum">{{ jaringanAktif.median.selisih }}</td>
                      <td v-if="uji"></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-if="uji && jaringanAktif.kalimatUji" class="b2 m-0">{{ jaringanAktif.kalimatUji }}</p>
              <p v-if="!uji" class="b3 muted m-0">Belum bisa disimpulkan: selisih kecil bisa terjadi karena kebetulan.</p>
            </template>
          </section>

          <!-- HR manager: per orang -->
          <section v-if="d.perOrang?.tersedia" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="pb-orang-h">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-col gap-1" style="flex: 1 1 420px; min-width: 0">
                <h2 id="pb-orang-h" class="h2">Perubahan posisi jaringan per orang</h2>
                <p class="b2 m-0">
                  Hanya peserta yang menyetujui akses HR manager di kedua gelombang. Perlu kode email dan sesi data dengan identitas peserta; setiap pembukaan tercatat di riwayat akses.
                </p>
              </div>
              <button type="button" class="btn btn-secondary" style="min-height: 44px" :aria-busy="poMemuat" @click="bukaPerOrang">
                <i class="ri-user-search-line" aria-hidden="true"></i>{{ poMemuat ? 'Membuka…' : po ? 'Muat ulang' : 'Buka perubahan per orang' }}
              </button>
            </div>
            <div v-if="poGagal" class="error-summary b2 flex flex-col gap-2" role="alert">
              <span>{{ poGagal.pesan }}</span>
              <RouterLink v-if="poGagal.perluAlasan" to="/hr/data-identitas" class="link b2" style="min-height: 44px; display: inline-flex; align-items: center">Buka data dengan identitas peserta</RouterLink>
            </div>
            <template v-if="po">
              <p class="b2 m-0">
                {{ po.lingkupLabel }} · {{ po.orang.length }} orang. {{ po.disembunyikan }} orang disembunyikan karena belum menyetujui di kedua gelombang. {{ po.kalimat }}
              </p>
              <label class="flex items-center gap-2 b2" style="min-height: 44px">
                <input v-model="hanyaBerubah" type="checkbox" />Hanya yang perannya berubah
              </label>
              <p v-if="!poBaris.length" class="section b2 m-0">Tidak ada orang yang cocok.</p>
              <div v-else class="table-scroll">
                <table class="t">
                  <caption class="sr-only">Peran jaringan per orang di dua gelombang, hanya peserta yang menyetujui</caption>
                  <thead>
                    <tr>
                      <th scope="col">Peserta</th>
                      <th v-for="j in poBaris[0].jaringan" :key="j.jaringan" scope="col">{{ j.label }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="o in poBaris" :key="o.id">
                      <th scope="row"><div class="b2s">{{ o.nama }}</div><div class="b3 muted tnum">{{ o.kode }} · {{ o.divisi }}</div></th>
                      <td v-for="j in o.jaringan" :key="j.jaringan" class="b3">
                        {{ j.peranLama }} → {{ j.peranBaru }}<span v-if="j.berubah" class="b3s"> · berubah</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="b3 muted m-0">Untuk pengembangan, bukan penilaian kinerja. Tidak bisa diunduh.</p>
            </template>
          </section>

          <section class="section flex flex-col gap-2" aria-label="Privasi">
            <span class="b2s flex items-center gap-2"><i class="ri-shield-user-line" aria-hidden="true" style="font-size: 20px"></i>Semua angka di halaman ini agregat, tanpa nama.</span>
            <ul class="b3 m-0 pl-5 flex flex-col gap-1" style="list-style: disc">
              <li>Divisi atau tim dengan kurang dari 5 orang digabung agar tidak bisa ditebak, di kedua gelombang.</li>
              <li>Perbandingan hanya untuk jaringan dan pertanyaan yang sama. Pertanyaan yang diubah atau ditambah tampil tanpa perbandingan.</li>
              <li>Kepala divisi hanya melihat perbandingan divisinya sendiri. Admin perusahaan tidak melihat hasil.</li>
            </ul>
          </section>
          <p class="b3 muted m-0">Hasil {{ sL }} terbit {{ tglLengkap(d.gelombangLama?.terbitPada ?? null) }}; hasil {{ sB }} terbit {{ tglLengkap(d.gelombangBaru?.terbitPada ?? null) }}.</p>
        </template>
      </template>
    </LoadState>
  </AppShell>
</template>

<style scoped>
.banding {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 32px minmax(0, 1fr) minmax(0, 1.2fr);
  gap: 12px 16px;
  align-items: center;
}
@media (max-width: 720px) {
  .banding {
    grid-template-columns: minmax(0, 1fr);
  }
}
.idx {
  min-width: 40px;
  height: 40px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-light-secondary);
}
.titik {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  border: 1px solid var(--line-grey);
  background: var(--bg-light);
  font-size: 16px;
}
.titik-selesai {
  background: var(--action);
  border-color: var(--action);
  color: var(--text-light);
}
.titik-berjalan {
  border-color: var(--action);
  color: var(--action);
}
</style>
