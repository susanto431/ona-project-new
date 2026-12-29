<script setup lang="ts">
/**
 * MVP-E2 · Uji kualitas data (tim analis). Sebelas uji otomatis, empat kartu sama besar, tabel dengan saringan dan rincian,
 * uji 10 dicatat analis, catatan untuk analisis, dan teks keterbatasan yang otomatis masuk laporan.
 * Warna hanya untuk kategori uji yang punya batas (kode kategori dari API). Status selalu ikon + teks.
 */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import KeadaanAnalisis from './_komponen/KeadaanAnalisis.vue';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { KPI_KATEGORI, PILL_KATEGORI, IKON_KATEGORI, STATUS_UJI, jam, tglLengkap, tglPendek, waktuLengkap, type Kategori } from './_komponen/format';

type StatusSimpan = 'lolos' | 'warn' | 'info' | 'gagal' | 'belum';
type Perubahan = { kelompok: string; jaringan: string; sebelum: string; sesudah: string };
type Uji = {
  no: number;
  nama: string;
  hasil: string;
  batas: string;
  status: StatusSimpan;
  statusLabel: string;
  kategori: Kategori;
  temuanTerkait: string[];
  catatan: string | null;
  rincian:
    | null
    | { batasPenuh?: number; tidakAdaSesuai?: number }
    | { perubahan: Perubahan[]; belumMengisi: number | null; diundang: number | null; responden: number | null }
    | { input: { mengenali: number; jumlahInforman: number; informan?: string | null } | null; diisiOleh: string | null; diisiPada: string | null };
};
type Kartu = { jumlah: number; kategori: Kategori; label: string | null; uji?: { no: number; nama: string }[] };
type DataUji = {
  keadaan: 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';
  gelombang: { nama: string; tutup: string | null; ditutupPada: string | null; mulai: string | null };
  run?: { selesaiPada: string };
  pertama?: { pada: string; otomatis: boolean };
  jalanUlangPada?: string | null;
  ditinjau?: { oleh: string | null; pada: string } | null;
  rekap?: { lolos: number; perluPerhatian: number; informasi: number; gagal: number; belum: number; total: number };
  kartu?: { lolos: Kartu; perluPerhatian: Kartu; gagal: Kartu; informasi: Kartu };
  uji?: Uji[];
  catatanAnalisis?: { pegawaiBaru: number; batasPegawaiBaruBulan: number; tanggalAcuan: string | null; tidakIkut: number; belumSelesai: number; sebagian: number; belumMulai: number; diundang: number };
  keterbatasan?: string | null;
};

/** Cara tiap uji bekerja (papan MVP-E2), tanpa angka gelombang tertentu. */
const CARA: Record<number, string> = {
  1: 'Membandingkan jumlah yang selesai dengan yang diundang, total dan per divisi.',
  2: 'Melihat seberapa sering orang yang belum selesai dipilih oleh rekan. Bila mereka jauh lebih sering dipilih daripada median organisasi, peta bisa kehilangan orang penting.',
  3: 'Mencari pola yang mungkin tidak mencerminkan keadaan kerja: memakai semua pilihan di banyak pertanyaan, atau memilih "Tidak ada yang sesuai" di banyak pertanyaan.',
  4: 'Persentase hubungan yang disebut oleh kedua orang. Hubungan satu arah tidak berarti salah: orang lebih mudah mengingat ke mana ia bertanya daripada siapa yang bertanya kepadanya. Dibaca bersama timbal balik di Peta dan pola.',
  5: 'Mengukur seberapa mirip pola hubungan di dua jaringan (0 = tidak mirip, 1 = sama persis). Di atas 0,9 berarti responden kemungkinan memahami dua pertanyaan sebagai hal yang sama.',
  6: 'Menghitung berapa banyak hubungan yang berada di dalam divisi yang sama. Tidak punya batas; angkanya membantu membaca hubungan lintas divisi di Peta dan pola.',
  7: 'Responden yang memakai semua pilihan mungkin ingin memilih lebih banyak. Label dihitung ulang tanpa mereka untuk melihat apakah batas pilihan mengubah hasil.',
  8: 'Daftar orang kunci (10% teratas per jaringan) dihitung ulang berkali-kali, tiap putaran tanpa satu responden (jackknife). Nama yang bertahan di 95% putaran atau lebih dianggap stabil. Hasil dilaporkan sebagai daftar, bukan peringkat.',
  9: 'Pola satu divisi dibandingkan dengan 2.000 kelompok acak berukuran sama. Pola yang tidak berbeda dari acak tidak disebut pola.',
  10: 'Pola utama ditunjukkan tanpa nama kepada informan, yang menjawab apakah pola itu sesuai dengan pengalaman mereka. Hasilnya dicatat analis.',
  11: 'Membandingkan hasil data apa adanya dengan hasil setelah imputasi timbal balik (hubungan yang disebut pihak lain dianggap ada untuk orang yang belum selesai). Bila kategori sama, hasil dianggap stabil.',
};

const toast = useToast();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['analisis', 'uji'], queryFn: () => get<DataUji>('/analisis/uji') });
const d = computed(() => q.data.value);
const k = computed(() => d.value?.kartu);
const r = computed(() => d.value?.rekap);

const subjudul = computed(() => {
  const x = d.value;
  if (!x?.pertama) return '';
  const awal = `Sebelas uji berjalan ${x.pertama.otomatis ? 'otomatis ' : ''}${waktuLengkap(x.pertama.pada)}. Hasilnya mengisi bagian keterbatasan di laporan.`;
  return x.jalanUlangPada ? `${awal} Dijalankan ulang ${waktuLengkap(x.jalanUlangPada)}.` : awal;
});
const catatanJumlah = computed(() => (r.value ? r.value.perluPerhatian + r.value.gagal : 0));
const kesimpulan = computed(() => {
  if (!r.value) return '';
  if (r.value.gagal) return 'Temuan terkait perlu catatan sebelum disetujui';
  if (catatanJumlah.value) return `Temuan boleh ditulis, dengan ${catatanJumlah.value} catatan`;
  return 'Temuan boleh ditulis';
});
const kesimpulanSub = computed(() => {
  if (!r.value) return '';
  if (r.value.gagal) return 'Temuan terkait tidak bisa disetujui di Validasi temuan tanpa catatan analis.';
  if (catatanJumlah.value) return 'Temuan yang terkena catatan otomatis ditandai "dugaan" sampai catatannya ditangani.';
  return 'Semua uji yang punya batas lolos.';
});
const daftarUji = (xs?: { no: number; nama: string }[]) => (xs ?? []).map((u) => `Uji ${u.no} · ${u.nama.toLowerCase()}`).join('; ');

// ---- Cara membaca (empat kartu + tabel)
const caraLolos = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Jumlah uji yang hasilnya di dalam batas waspada, dari ${r.value?.total ?? 11} uji otomatis.`],
  ['Kapan wajar atau perlu perhatian', 'Hijau dengan label "Lolos" karena uji punya batas jelas. Semakin banyak yang lolos, semakin sedikit temuan yang harus ditulis sebagai dugaan.'],
  ['Pembanding', `Batas waspada tiap uji di kolom keempat tabel. Di gelombang ini ${r.value?.lolos ?? 0} dari ${r.value?.total ?? 11} lolos.`],
  ['Bukan ukuran kinerja', 'Uji ini menilai apakah data layak dibaca, bukan menilai responden, divisi, atau kepala divisi.'],
]);
const caraWarn = computed<[string, string][]>(() => {
  const warn = (d.value?.uji ?? []).filter((u) => u.status === 'warn');
  return [
    ['Apa yang diukur', 'Jumlah uji yang hasilnya melewati batas waspada, tetapi analisis tetap boleh berjalan.'],
    ['Kapan wajar atau perlu perhatian', 'Kuning dengan label "Perlu perhatian". Temuan yang terkait otomatis ditandai "dugaan" sampai catatannya ditangani.'],
    ['Pembanding', warn.length ? warn.map((u) => `Uji ${u.no}: ${u.hasil}. Batasnya: ${u.batas.charAt(0).toLowerCase()}${u.batas.slice(1)}.`).join(' ') : 'Tidak ada uji yang melewati batas waspada di gelombang ini.'],
    ['Bukan ukuran kinerja', 'Catatan ini tentang kelengkapan data, bukan tentang pegawai atau kinerja divisi.'],
  ];
});
const caraGagal: [string, string][] = [
  ['Apa yang diukur', 'Jumlah uji yang hasilnya jauh dari batas sehingga temuan terkait tidak boleh disetujui begitu saja.'],
  ['Kapan wajar atau perlu perhatian', 'Saat 0, kartu tidak diberi warna. Bila ada yang gagal, kartu menjadi merah muda dengan label "Gagal", dan temuan terkait tidak bisa disetujui tanpa catatan analis.'],
  ['Pembanding', 'Batas waspada tiap uji di tabel dan di Parameter.'],
  ['Bukan ukuran kinerja', 'Uji yang gagal berarti data perlu dibaca hati-hati, bukan berarti ada orang atau divisi yang salah.'],
];
const caraInfo = computed<[string, string][]>(() => {
  const info = (d.value?.uji ?? []).filter((u) => u.status === 'info');
  return [
    ['Apa yang diukur', 'Uji yang tidak punya batas waspada dan hanya membantu membaca hasil lain.'],
    ['Kapan wajar atau perlu perhatian', `Tanpa warna dan tanpa kategori.${info.map((u) => ` Uji ${u.no}: ${u.hasil}.`).join('')}`],
    ['Pembanding', 'Dibaca bersama hubungan lintas divisi di Peta dan pola: tim wajar lebih banyak bekerja ke dalam, jadi bandingkan dengan median divisi, bukan dengan angka ideal.'],
    ['Bukan ukuran kinerja', 'Banyaknya hubungan di dalam divisi tidak baik atau buruk.'],
  ];
});
const caraTabel: [string, string][] = [
  ['Apa yang diukur', 'Tiap uji memeriksa apakah data cukup layak dibaca sebelum temuan ditulis. Kolom "Hasil di gelombang ini" dibandingkan dengan kolom "Batas waspada".'],
  ['Kapan wajar atau perlu perhatian', 'Lolos (ikon centang): di dalam batas. Perlu perhatian (ikon tanda seru): temuan terkait ditulis "dugaan". Gagal (ikon silang): temuan terkait tidak bisa disetujui tanpa catatan. Informasi: tanpa batas.'],
  ['Pembanding', 'Batas waspada diatur tim analis di Parameter; setiap perubahan tercatat dan ditandai di laporan.'],
  ['Bukan ukuran kinerja', 'Uji ini menilai data, bukan responden, divisi, atau kepala divisi.'],
];

// ---- Saringan dan rincian
type Saring = 'semua' | StatusSimpan;
const saring = ref<Saring>('semua');
const chips = computed(() => {
  const x = r.value;
  if (!x) return [];
  const c: { k: Saring; label: string }[] = [{ k: 'semua', label: `Semua (${x.total})` }];
  if (x.perluPerhatian) c.push({ k: 'warn', label: `Perlu perhatian (${x.perluPerhatian})` });
  if (x.gagal) c.push({ k: 'gagal', label: `Gagal (${x.gagal})` });
  c.push({ k: 'lolos', label: `Lolos (${x.lolos})` });
  if (x.informasi) c.push({ k: 'info', label: `Informasi (${x.informasi})` });
  if (x.belum) c.push({ k: 'belum', label: `Belum dicatat (${x.belum})` });
  return c;
});
const tampil = computed(() => (d.value?.uji ?? []).filter((u) => saring.value === 'semua' || u.status === saring.value));
const buka = ref<Record<number, boolean>>({});
const alih = (no: number) => (buka.value = { ...buka.value, [no]: !buka.value[no] });

const rin3 = (u: Uji) => u.rincian as { batasPenuh?: number; tidakAdaSesuai?: number } | null;
const rinUbah = (u: Uji) => u.rincian as { perubahan: Perubahan[]; belumMengisi: number | null; diundang: number | null } | null;
const rin10 = (u: Uji) => u.rincian as { input: { mengenali: number; jumlahInforman: number; informan?: string | null } | null; diisiOleh: string | null; diisiPada: string | null } | null;

// ---- Aksi
const busy = ref<'' | 'tinjau' | 'batal' | 'ulang' | 'jalan' | 'u10' | 'catatan'>('');
const errAksi = ref('');
async function muatUlang() {
  await qc.invalidateQueries({ queryKey: ['analisis'] });
}
function pesan(e: unknown, cadangan: string) {
  return e instanceof ApiError ? e.message : cadangan;
}
async function tandai() {
  if (busy.value) return;
  busy.value = 'tinjau';
  errAksi.value = '';
  try {
    const x = await post<{ ditinjau: { oleh: string } }>('/analisis/uji/tinjau');
    toast.show(`Uji kualitas ditandai sudah ditinjau. Langkah 1 selesai dan tercatat atas nama ${x.ditinjau.oleh}. Lanjutkan ke Sifat kerja tim.`);
    await muatUlang();
  } catch (e) {
    errAksi.value = pesan(e, 'Tanda tinjau belum tersimpan. Coba lagi.');
  } finally {
    busy.value = '';
  }
}
async function batalTanda() {
  if (busy.value) return;
  busy.value = 'batal';
  errAksi.value = '';
  try {
    await del('/analisis/uji/tinjau');
    toast.show('Tanda tinjau dibatalkan. Langkah 1 kembali "sedang berjalan". Terbitkan tetap terkunci sampai langkah 1–4 selesai.');
    await muatUlang();
  } catch (e) {
    errAksi.value = pesan(e, 'Tanda tinjau belum dibatalkan. Coba lagi.');
  } finally {
    busy.value = '';
  }
}
async function jalankanUlang() {
  if (busy.value) return;
  busy.value = 'ulang';
  errAksi.value = '';
  try {
    const x = await post<{ statusBerubah: boolean; selesaiPada: string; rekap: { lolos: number; perluPerhatian: number; informasi: number; gagal: number } }>('/analisis/uji/jalankan-ulang');
    const rekap = `${x.rekap.lolos} lolos, ${x.rekap.perluPerhatian} perlu perhatian, ${x.rekap.informasi} informasi, ${x.rekap.gagal} gagal.`;
    toast.show(
      x.statusBerubah
        ? `Uji dijalankan ulang, status berubah. Sebelas uji selesai ${waktuLengkap(x.selesaiPada)}: ${rekap} Tanda tinjau dibatalkan; tinjau lagi.`
        : `Uji dijalankan ulang, hasil sama. Sebelas uji selesai ${waktuLengkap(x.selesaiPada)}: ${rekap}`,
    );
    await muatUlang();
  } catch (e) {
    errAksi.value = pesan(e, 'Uji belum berhasil dijalankan ulang. Coba lagi.');
  } finally {
    busy.value = '';
  }
}
async function jalankanPertama() {
  if (busy.value) return;
  busy.value = 'jalan';
  errAksi.value = '';
  try {
    await post('/analisis/jalankan');
    await muatUlang();
  } catch (e) {
    errAksi.value = pesan(e, 'Analisis belum berhasil dijalankan. Coba lagi.');
  } finally {
    busy.value = '';
  }
}

// ---- Uji 10: hasil informan + catatan analis
const u10 = computed(() => d.value?.uji?.find((u) => u.no === 10) ?? null);
const fMengenali = ref<number | null>(null);
const fJumlah = ref<number | null>(null);
const fInforman = ref('');
const catatan10 = ref('');
const catatanPada = ref<string | null>(null);
const err10 = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
watch(
  u10,
  (u) => {
    if (!u) return;
    const inp = rin10(u)?.input ?? null;
    fMengenali.value = inp?.mengenali ?? null;
    fJumlah.value = inp?.jumlahInforman ?? null;
    fInforman.value = inp?.informan ?? '';
    catatan10.value = u.catatan ?? '';
  },
  { immediate: true },
);
async function simpanHasil10() {
  if (busy.value) return;
  const f: Record<string, string> = {};
  if (fJumlah.value === null || !Number.isInteger(fJumlah.value) || fJumlah.value < 1) f.jumlahInforman = 'Isi jumlah informan, minimal 1.';
  if (fMengenali.value === null || !Number.isInteger(fMengenali.value) || fMengenali.value < 0) f.mengenali = 'Isi jumlah informan yang mengenali pola.';
  else if (fJumlah.value !== null && fMengenali.value > fJumlah.value) f.mengenali = 'Tidak boleh lebih dari jumlah informan.';
  err10.value = { fields: f };
  if (Object.keys(f).length) return;
  busy.value = 'u10';
  try {
    const x = await patch<{ dihitungUlang: boolean; statusBerubah: boolean; temuanPerluDitinjau: string[] }>('/analisis/uji/10', {
      mengenali: fMengenali.value,
      jumlahInforman: fJumlah.value,
      informan: fInforman.value.trim() || null,
    });
    toast.show(
      x.dihitungUlang
        ? `Hasil uji 10 tercatat. Uji dan label dihitung ulang otomatis${x.statusBerubah ? '; status uji berubah, jadi tanda tinjau dibatalkan' : ''}.`
        : 'Hasil uji 10 tercatat.',
    );
    await muatUlang();
  } catch (e) {
    err10.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Hasil uji belum tersimpan. Coba lagi.', fields: {} };
  } finally {
    busy.value = '';
  }
}
async function simpanCatatan10() {
  if (busy.value) return;
  busy.value = 'catatan';
  try {
    const x = await patch<{ tersimpanPada: string }>('/analisis/uji/10', { catatan: catatan10.value.slice(0, 500) });
    catatanPada.value = x.tersimpanPada;
    await qc.invalidateQueries({ queryKey: ['analisis', 'uji'] });
  } catch (e) {
    err10.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Catatan belum tersimpan. Coba lagi.', fields: {} };
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis', to: '/analisis' }, { label: 'Uji kualitas data' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat hasil uji</span>
      <div class="skeleton" style="height: 32px; width: 40%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 320px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Hasil uji belum bisa dimuat</h1>
      <p class="b2 m-0">Hasil tersimpan dan tidak hilang. Periksa koneksi, lalu coba lagi.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <h1 class="h1">Uji kualitas data</h1>
        <p v-if="subjudul" class="b2 m-0">{{ subjudul }}</p>
      </header>

      <template v-if="d.keadaan !== 'siap'">
        <KeadaanAnalisis :keadaan="d.keadaan" layar="uji" :tutup="d.gelombang.tutup" :busy="busy === 'jalan'" @jalankan="jalankanPertama" />
        <p v-if="errAksi" class="error-text" role="alert">{{ errAksi }}</p>
      </template>

      <template v-else-if="k && r && d.uji">
        <!-- Kesimpulan -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="kesimpulan-judul">
          <div class="flex flex-wrap items-center gap-3">
            <span class="b2s muted">Kesimpulan uji</span>
            <span v-if="d.ditinjau" class="pill pill-info tnum" style="white-space: normal"><i class="ri-check-double-line" aria-hidden="true"></i>Ditinjau {{ d.ditinjau.oleh ?? 'tim analis' }} · {{ waktuLengkap(d.ditinjau.pada) }}</span>
            <span v-else class="pill pill-brand"><i class="ri-time-line" aria-hidden="true"></i>Belum ditinjau</span>
          </div>
          <div class="flex flex-wrap items-end justify-between gap-4">
            <div class="flex flex-col gap-1" style="flex: 1 1 420px; min-width: 0">
              <h2 id="kesimpulan-judul" class="h2">{{ kesimpulan }}</h2>
              <p class="b2 m-0">{{ kesimpulanSub }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <template v-if="!d.ditinjau">
                <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="!!busy" @click="jalankanUlang">
                  <i class="ri-refresh-line" aria-hidden="true"></i>{{ busy === 'ulang' ? 'Menjalankan…' : 'Jalankan ulang' }}
                </button>
                <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="!!busy" @click="tandai">
                  <i class="ri-check-double-line" aria-hidden="true"></i>{{ busy === 'tinjau' ? 'Menyimpan…' : 'Tandai sudah ditinjau' }}
                </button>
              </template>
              <template v-else>
                <button type="button" class="btn btn-ghost" style="min-height: 44px" :disabled="!!busy" @click="jalankanUlang">
                  <i class="ri-refresh-line" aria-hidden="true"></i>{{ busy === 'ulang' ? 'Menjalankan…' : 'Jalankan ulang' }}
                </button>
                <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="!!busy" @click="batalTanda">
                  <i class="ri-arrow-go-back-line" aria-hidden="true"></i>Batalkan tanda
                </button>
                <RouterLink to="/analisis/sifat-kerja" class="link b2s flex items-center gap-1" style="min-height: 44px">Lanjut ke Sifat kerja tim<i class="ri-arrow-right-line" aria-hidden="true"></i></RouterLink>
              </template>
            </div>
          </div>
          <p v-if="errAksi" class="error-text m-0" role="alert">{{ errAksi }}</p>
        </section>

        <!-- Empat kartu sama besar -->
        <section class="kartu-4" aria-label="Ringkasan uji">
          <div :class="['kpi flex flex-col gap-2', k.lolos.kategori ? KPI_KATEGORI[k.lolos.kategori] : '']" style="min-width: 0">
            <span class="b2s">Lolos</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ k.lolos.jumlah }}</span>
              <span v-if="k.lolos.kategori" :class="['pill', PILL_KATEGORI[k.lolos.kategori]]"><i :class="IKON_KATEGORI[k.lolos.kategori]" aria-hidden="true"></i>Lolos</span>
            </div>
            <p class="b2 m-0">dari {{ r.total }} uji, hasilnya di dalam batas waspada.</p>
            <CaraMembaca judul="Lolos" :isi="caraLolos" />
          </div>
          <div :class="['kpi flex flex-col gap-2', k.perluPerhatian.kategori ? KPI_KATEGORI[k.perluPerhatian.kategori] : '']" style="min-width: 0">
            <span class="b2s">Perlu perhatian</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ k.perluPerhatian.jumlah }}</span>
              <span v-if="k.perluPerhatian.kategori" :class="['pill', PILL_KATEGORI[k.perluPerhatian.kategori]]"><i :class="IKON_KATEGORI[k.perluPerhatian.kategori]" aria-hidden="true"></i>Perlu perhatian</span>
            </div>
            <p class="b2 m-0">{{ k.perluPerhatian.jumlah ? `${daftarUji(k.perluPerhatian.uji)}. Temuan terkait ditulis sebagai dugaan.` : 'Tidak ada uji yang melewati batas waspada.' }}</p>
            <CaraMembaca judul="Perlu perhatian" :isi="caraWarn" />
          </div>
          <div :class="['kpi flex flex-col gap-2', k.gagal.kategori ? KPI_KATEGORI[k.gagal.kategori] : '']" style="min-width: 0">
            <span class="b2s">Gagal</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ k.gagal.jumlah }}</span>
              <span v-if="k.gagal.kategori" :class="['pill', PILL_KATEGORI[k.gagal.kategori]]"><i class="ri-close-circle-line" aria-hidden="true"></i>Gagal</span>
            </div>
            <p class="b2 m-0">{{ k.gagal.jumlah ? `${daftarUji(k.gagal.uji)}. Temuan terkait tidak bisa disetujui tanpa catatan analis.` : 'Tidak ada uji yang gagal. Semua temuan boleh divalidasi.' }}</p>
            <CaraMembaca judul="Gagal" :isi="caraGagal" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Informasi</span>
            <span class="h1 tnum">{{ k.informasi.jumlah }}</span>
            <p class="b2 m-0">{{ k.informasi.jumlah ? `${daftarUji(k.informasi.uji)}, tanpa batas.` : 'Tidak ada uji informasi.' }}</p>
            <CaraMembaca judul="Informasi" :isi="caraInfo" />
          </div>
        </section>

        <!-- Tabel sebelas uji -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="tabel-judul">
          <div class="flex flex-col gap-1">
            <h2 id="tabel-judul" class="h2">Sebelas uji kualitas</h2>
            <p class="b2 muted m-0">Hasil di gelombang ini dibandingkan dengan batas waspada. Klik baris atau Rincian untuk melihat cara uji dan angkanya.</p>
            <CaraMembaca judul="Sebelas uji kualitas" :isi="caraTabel" />
          </div>
          <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Saring uji">
            <button
              v-for="c in chips"
              :key="c.k"
              type="button"
              :class="['btn btn-sm', saring === c.k ? 'btn-secondary' : 'btn-ghost']"
              style="min-height: 44px"
              :aria-pressed="saring === c.k"
              @click="saring = c.k"
            >
              <i v-if="saring === c.k" class="ri-check-line" aria-hidden="true"></i>{{ c.label }}
            </button>
            <span class="b3 muted" aria-live="polite">Menampilkan {{ tampil.length }} dari {{ r.total }} uji</span>
          </div>
          <div class="table-scroll" style="position: relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">No</th>
                  <th scope="col">Uji</th>
                  <th scope="col">Hasil di gelombang ini</th>
                  <th scope="col">Batas waspada</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span class="sr-only">Rincian</span></th>
                </tr>
              </thead>
              <tbody>
                <template v-for="u in tampil" :key="u.no">
                  <tr style="cursor: pointer" @click="alih(u.no)">
                    <td class="tnum">{{ u.no }}</td>
                    <td class="b2s">{{ u.nama }}</td>
                    <td class="b2 tnum">{{ u.hasil }}</td>
                    <td class="b2">{{ u.batas }}</td>
                    <td>
                      <span :class="['pill', u.kategori ? PILL_KATEGORI[u.kategori] : (STATUS_UJI[u.status]?.pill ?? 'pill-neutral')]" style="white-space: nowrap">
                        <i :class="STATUS_UJI[u.status]?.ikon" aria-hidden="true"></i>{{ u.statusLabel }}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        class="btn btn-ghost btn-sm"
                        style="min-height: 44px"
                        :aria-expanded="!!buka[u.no]"
                        :aria-controls="`rinci-uji-${u.no}`"
                        :aria-label="`${buka[u.no] ? 'Tutup' : 'Buka'} rincian uji ${u.no}, ${u.nama}`"
                        @click.stop="alih(u.no)"
                      >
                        Rincian<i :class="buka[u.no] ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>
                      </button>
                    </td>
                  </tr>
                  <tr v-if="buka[u.no]" :id="`rinci-uji-${u.no}`">
                    <td colspan="6">
                      <div class="section flex flex-col gap-3" style="background: var(--bg-light)">
                        <div class="flex flex-col gap-1">
                          <span class="b2s">Cara uji ini bekerja</span>
                          <span class="b2">{{ CARA[u.no] }}</span>
                        </div>
                        <p v-if="u.temuanTerkait.length" class="b2 m-0">Temuan terkait: {{ u.temuanTerkait.join(', ') }}.</p>

                        <!-- Uji 3 -->
                        <div v-if="u.no === 3 && rin3(u)" class="flex flex-col gap-1">
                          <span class="b2"><span class="b2s tnum">{{ rin3(u)!.batasPenuh ?? 0 }} responden</span> memakai semua pilihan di 3 pertanyaan atau lebih.</span>
                          <span class="b2"><span class="b2s tnum">{{ rin3(u)!.tidakAdaSesuai ?? 0 }} responden</span> memilih "Tidak ada yang sesuai" di 4 pertanyaan atau lebih.</span>
                          <span class="b3 muted">Jawaban tetap diterima apa adanya. Pengaruh responden yang menyentuh batas pilihan diperiksa di uji 7.</span>
                        </div>

                        <!-- Uji 7 dan 11: perubahan kategori/label -->
                        <div v-if="(u.no === 7 || u.no === 11) && rinUbah(u)" class="flex flex-col gap-2">
                          <div v-if="rinUbah(u)!.perubahan.length" class="table-scroll" style="position: relative">
                            <table class="t">
                              <thead>
                                <tr>
                                  <th scope="col">Kelompok · jaringan</th>
                                  <th scope="col">Data apa adanya</th>
                                  <th scope="col">{{ u.no === 11 ? 'Setelah imputasi timbal balik' : 'Tanpa responden yang menyentuh batas' }}</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr v-for="p in rinUbah(u)!.perubahan" :key="p.kelompok + p.jaringan">
                                  <td class="b2s">{{ p.kelompok }} · {{ p.jaringan }}</td>
                                  <td class="b2">{{ p.sebelum }}</td>
                                  <td class="b2">
                                    {{ p.sesudah }}
                                    <span class="pill pill-warn"><i class="ri-arrow-right-up-line" aria-hidden="true"></i>berubah</span>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          <p v-else class="b2 m-0">Tidak ada kategori atau label yang berubah.</p>
                          <p v-if="u.no === 11 && d.catatanAnalisis" class="b3 muted m-0 tnum">
                            Yang belum selesai: {{ d.catatanAnalisis.belumSelesai }} dari {{ d.catatanAnalisis.diundang }} ({{ d.catatanAnalisis.sebagian }} sebagian, {{ d.catatanAnalisis.belumMulai }} belum mulai). Jawaban sebagian tidak dipakai untuk metrik, tetapi ikut diperiksa di uji ini.
                          </p>
                        </div>

                        <!-- Uji 10: dicatat analis -->
                        <div v-if="u.no === 10" class="flex flex-col gap-3">
                          <div v-if="rin10(u)?.input" class="flex flex-col gap-1">
                            <span class="b2s">Hasil yang dicatat</span>
                            <span class="b2 tnum">{{ rin10(u)!.input!.mengenali }} dari {{ rin10(u)!.input!.jumlahInforman }} informan mengenali pola utama</span>
                            <span class="b3 muted">
                              <template v-if="rin10(u)!.input!.informan">Informan: {{ rin10(u)!.input!.informan }} · </template>diisi {{ rin10(u)!.diisiOleh ?? 'tim analis' }}, {{ tglLengkap(rin10(u)!.diisiPada) }}
                            </span>
                          </div>
                          <ErrorSummary :message="err10.message" :fields="err10.fields" :labels="{ jumlahInforman: 'Jumlah informan', mengenali: 'Yang mengenali pola', catatan: 'Catatan analis' }" />
                          <fieldset class="flex flex-col gap-3 m-0 p-0" style="border: 0; min-width: 0" @click.stop>
                            <legend class="b2s">{{ rin10(u)?.input ? 'Ubah hasil yang dicatat' : 'Catat hasil uji tampang' }}</legend>
                            <div class="flex flex-wrap gap-3">
                              <div class="flex flex-col gap-1">
                                <label class="label" for="f-jumlahInforman">Jumlah informan</label>
                                <input id="f-jumlahInforman" v-model.number="fJumlah" type="number" min="1" max="50" inputmode="numeric" :class="['field', err10.fields.jumlahInforman ? 'field-error' : '']" style="width: 140px; min-height: 44px" :aria-invalid="!!err10.fields.jumlahInforman" />
                              </div>
                              <div class="flex flex-col gap-1">
                                <label class="label" for="f-mengenali">Yang mengenali pola utama</label>
                                <input id="f-mengenali" v-model.number="fMengenali" type="number" min="0" max="50" inputmode="numeric" :class="['field', err10.fields.mengenali ? 'field-error' : '']" style="width: 140px; min-height: 44px" :aria-invalid="!!err10.fields.mengenali" />
                              </div>
                              <div class="flex flex-col gap-1" style="flex: 1 1 260px">
                                <label class="label" for="f-informan">Informan (jabatan, tanpa nama · opsional)</label>
                                <input id="f-informan" v-model="fInforman" type="text" maxlength="200" class="field" style="min-height: 44px" />
                              </div>
                            </div>
                            <button type="button" class="btn btn-secondary btn-sm self-start" style="min-height: 44px" :disabled="!!busy" @click="simpanHasil10">
                              <i class="ri-save-line" aria-hidden="true"></i>{{ busy === 'u10' ? 'Menyimpan…' : 'Simpan hasil' }}
                            </button>
                          </fieldset>
                          <div class="flex flex-col gap-1" @click.stop>
                            <label class="label" for="f-catatan">Catatan analis</label>
                            <textarea id="f-catatan" v-model="catatan10" class="field" rows="3" maxlength="500" aria-describedby="f-catatan-h" @input="catatanPada = null"></textarea>
                            <div id="f-catatan-h" class="help tnum">Opsional · {{ catatan10.length }} dari 500 karakter · hanya terlihat tim analis.</div>
                            <div class="flex flex-wrap items-center gap-3">
                              <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" :disabled="!!busy" @click="simpanCatatan10">
                                <i class="ri-save-line" aria-hidden="true"></i>Simpan catatan
                              </button>
                              <span v-if="catatanPada" class="b3 flex items-center gap-1" role="status"><i class="ri-check-line" aria-hidden="true"></i>Catatan tersimpan pukul {{ jam(catatanPada) }}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <div class="flex flex-wrap items-center gap-4">
            <RouterLink to="/analisis/parameter" class="link b2 flex items-center gap-1" style="min-height: 44px"><i class="ri-settings-3-line" aria-hidden="true"></i>Ubah batas waspada di Parameter</RouterLink>
            <RouterLink to="/admin/pemantauan" class="link b2 flex items-center gap-1" style="min-height: 44px"><i class="ri-download-2-line" aria-hidden="true"></i>Unduh data mentah (di Pemantauan)</RouterLink>
            <span class="b3 muted">Perubahan batas tercatat dan ditandai di laporan.</span>
          </div>
        </section>

        <!-- Catatan untuk analisis -->
        <section v-if="d.catatanAnalisis" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="catatan-judul">
          <div class="flex flex-col gap-1">
            <h2 id="catatan-judul" class="h2">Catatan untuk analisis</h2>
            <p class="b2 muted m-0">Hal yang tidak menghentikan analisis, tetapi perlu diingat saat membaca peta dan menulis temuan.</p>
          </div>
          <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
            <div class="section flex flex-col gap-1">
              <span class="b2s">Pegawai baru <span class="tnum">{{ d.catatanAnalisis.pegawaiBaru }}</span></span>
              <span class="b2">
                {{
                  d.catatanAnalisis.pegawaiBaru
                    ? `${d.catatanAnalisis.pegawaiBaru} pegawai dengan masa kerja di bawah ${d.catatanAnalisis.batasPegawaiBaruBulan} bulan per ${tglPendek(d.catatanAnalisis.tanggalAcuan)}. Mereka ditandai dan tidak diberi label pinggiran.`
                    : `Tidak ada pegawai dengan masa kerja di bawah ${d.catatanAnalisis.batasPegawaiBaruBulan} bulan per ${tglPendek(d.catatanAnalisis.tanggalAcuan)}. Bila ada, mereka ditandai dan tidak diberi label pinggiran.`
                }}
              </span>
            </div>
            <div class="section flex flex-col gap-1">
              <span class="b2s">Tidak ikut <span class="tnum">{{ d.catatanAnalisis.tidakIkut }}</span></span>
              <span class="b2">{{ d.catatanAnalisis.tidakIkut < 5 ? 'Daftar alasan tanpa nama ditahan karena kurang dari 5 orang, juga di data mentah.' : 'Daftar alasan tanpa nama ada di data mentah.' }}</span>
            </div>
            <div class="section flex flex-col gap-1">
              <span class="b2s">Belum selesai <span class="tnum">{{ d.catatanAnalisis.belumSelesai }}</span></span>
              <span class="b2 tnum">{{ d.catatanAnalisis.sebagian }} sebagian, {{ d.catatanAnalisis.belumMulai }} belum mulai. Diperlakukan sebagai tidak merespons untuk metrik; posisinya di jaringan diperiksa di uji 2.</span>
            </div>
          </div>
        </section>

        <!-- Teks keterbatasan -->
        <section v-if="d.keterbatasan" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="keterbatasan-judul">
          <div class="flex flex-col gap-1">
            <h2 id="keterbatasan-judul" class="h2">Teks yang otomatis masuk laporan</h2>
            <p class="b2 muted m-0">Disusun dari hasil uji dan ikut berubah bila hasil uji berubah. Pembaca laporan melihat teks ini, bukan tabel uji.</p>
          </div>
          <div class="section flex flex-col gap-1">
            <span class="b2s">Keterbatasan{{ d.catatanAnalisis?.belumSelesai ? ' · Ada data yang hilang' : '' }}</span>
            <span class="b2">{{ d.keterbatasan }}</span>
          </div>
        </section>

        <p class="info flex items-start gap-2 m-0">
          <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>
          Hasil uji hanya terlihat oleh tim analis. Setelah Terbitkan, manajemen dan kepala divisi hanya membaca teks keterbatasan di laporan, tanpa nama dan tanpa tabel ini.
        </p>
      </template>
    </div>
  </AppShell>
</template>

<style scoped>
.kartu-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
@media (max-width: 1100px) {
  .kartu-4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 600px) {
  .kartu-4 {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
