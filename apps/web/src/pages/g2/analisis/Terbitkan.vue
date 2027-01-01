<script setup lang="ts">
/**
 * MVP-E6 · Terbitkan hasil, tampilan tim analis (langkah 5 dari 5).
 * Daftar periksa langkah 1–4, catatan versi, pratinjau sesuai peran (salinan dari server), konfirmasi terbit (US-50),
 * riwayat versi dengan Tarik versi (US-71) dan Kirim ulang pemberitahuan bila email gagal.
 * Tombol Terbitkan nonaktif dengan alasan tertulis bila ada langkah wajib belum selesai (US-67, mengikuti papan).
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { useAuth } from '@/stores/auth';
import { IKON_KATEGORI, PILL_KATEGORI, angka1, gabung, waktuLengkap } from './_komponen/format';
import TerbitPratinjau from './_komponen/TerbitPratinjau.vue';
import type { PeranPembaca, StatusTerbit, VersiTerbit } from './_komponen/TerbitTipe';

const toast = useToast();
const auth = useAuth();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['analisis', 'terbit'], queryFn: () => get<StatusTerbit>('/analisis/terbit') });
const d = computed(() => q.data.value);
const siapData = computed(() => (d.value?.keadaan === 'siap' && d.value.langkah && d.value.ringkasan ? d.value : null));
const namaSaya = computed(() => auth.me?.user.name ?? 'Anda');

const langkah = computed(() => siapData.value?.langkah ?? []);
const penerima = computed(() => siapData.value?.penerima ?? []);
const versi = computed(() => siapData.value?.versi ?? []);
const berikut = computed(() => siapData.value?.berikut ?? '1.0');
const berlaku = computed(() => siapData.value?.berlaku ?? null);
const siap = computed(() => !!siapData.value?.siap);
/** Versi berlaku dan belum ada perubahan: catatan terkunci, tidak ada yang bisa diterbitkan. */
const terkunci = computed(() => !!berlaku.value && !siapData.value?.adaPerubahan);
/** Versi terakhir ditarik dan belum ada versi berlaku. */
const ditarik = computed(() => (!berlaku.value && versi.value[0]?.status === 'ditarik' ? versi.value[0] : null));
const bisaTerbit = computed(() => !terkunci.value);

// ---- Penerima
const pembaca = computed(() => penerima.value.filter((p) => !p.tanpaIsi));
const namaPeran = (peran: PeranPembaca) => penerima.value.filter((p) => p.peran === peran).map((p) => p.nama);
const kepalaDivisi = computed(() => namaPeran('unit_head'));
const admin = computed(() => namaPeran('company_admin'));
/** "Irawan Setiadi, 6 kepala divisi, dan Yuni Astuti" */
const ringkasPembaca = computed(() => {
  const bagian = [...namaPeran('management'), ...(kepalaDivisi.value.length ? [`${kepalaDivisi.value.length} kepala divisi`] : []), ...namaPeran('hr_manager')];
  return gabung(bagian);
});
const kalimatPenerima = computed(() => `${pembaca.value.length} pembaca${admin.value.length ? ' dan admin perusahaan' : ''}`);
const PERAN_URUT: { k: PeranPembaca; label: string; lihat: string }[] = [
  { k: 'management', label: 'Manajemen perusahaan', lihat: 'Agregat perusahaan dan divisi, tanpa nama.' },
  { k: 'hr_manager', label: 'HR manager', lihat: 'Sama dengan manajemen, ditambah data dengan identitas peserta hanya untuk peserta yang setuju.' },
  { k: 'unit_head', label: 'Kepala divisi', lihat: 'Hanya divisinya sendiri, dengan pembanding median.' },
  { k: 'company_admin', label: 'Admin perusahaan', lihat: 'Tidak melihat hasil. Hanya diberi tahu bahwa hasil sudah terbit.' },
];
const perPeran = computed(() =>
  PERAN_URUT.map((x) => ({ ...x, orang: penerima.value.filter((p) => p.peran === x.k).map((p) => (p.unit ? `${p.nama} (${p.unit})` : p.nama)) })).filter((x) => x.orang.length),
);

// ---- Pratinjau yang sudah dibuka
const pv = ref<{ pilih: (k: PeranPembaca) => void } | null>(null);
const dibukaLokal = ref<PeranPembaca[]>([]);
function catatDibuka(k: PeranPembaca) {
  if (!dibukaLokal.value.includes(k)) dibukaLokal.value = [...dibukaLokal.value, k];
}
const jumlahDibuka = computed(() => new Set([...(siapData.value?.draf?.sudahDilihat ?? []), ...dibukaLokal.value]).size);
async function lihatSebagaiManajemen() {
  pv.value?.pilih('management');
  await nextTick();
  document.getElementById('pv-judul')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('pv-tab-management')?.focus({ preventScroll: true });
}

// ---- Catatan versi
const catatan = ref('');
let catatanDiisi = false;
watch(
  siapData,
  (x) => {
    if (x && !catatanDiisi) {
      catatan.value = x.draf?.catatan ?? '';
      catatanDiisi = true;
    }
  },
  { immediate: true },
);

// ---- Judul, banner
const subjudul = computed(() => {
  const b = berlaku.value;
  if (b && terkunci.value) return `Versi ${b.versi} · terbit ${waktuLengkap(b.terbitPada)}${b.oleh ? ` oleh ${b.oleh}` : ''}. Versi dikunci; perubahan berikutnya menjadi versi baru.`;
  if (ditarik.value) return `Versi ${ditarik.value.versi} · ditarik ${waktuLengkap(ditarik.value.ditarikPada)}. Versi tetap tersimpan; perubahan berikutnya menjadi versi baru.`;
  return `Versi ${berikut.value} · belum terbit. Setelah terbit, versi dikunci; perubahan berikutnya menjadi versi baru.`;
});
const belumSelesai = computed(() => langkah.value.filter((l) => !l.selesai));
const banner = computed(() => {
  const b = berlaku.value;
  if (b && terkunci.value) {
    const v = versi.value.find((x) => x.versi === b.versi);
    const unduh = v?.unduhan ?? [];
    return {
      judul: `Versi ${b.versi} sudah terbit. Pemberitahuan terkirim ke ${kalimatPenerima.value}.`,
      teks: unduh.length
        ? `Sejak terbit: ${gabung(unduh.map((u) => `${u.nama} mengunduh ${jenisPdf(u.jenis, u.unit)} (${waktuLengkap(u.pada)})`))}.`
        : 'Pembaca melihat nomor versi dan tanggal terbit di setiap halaman. Perubahan berikutnya menjadi versi baru.',
    };
  }
  if (ditarik.value)
    return {
      judul: `Versi ${ditarik.value.versi} ditarik. Pembaca kembali melihat tahap Analisis.`,
      teks: `Perbaiki di langkah analisis, lalu terbitkan lagi sebagai versi baru. Versi ${ditarik.value.versi} tetap tersimpan di Riwayat versi.`,
    };
  if (!siap.value) {
    const bs = belumSelesai.value;
    const l2 = bs.find((l) => l.no === 2 && l.belum?.length);
    return {
      judul: `${bs.length} langkah wajib belum selesai: ${gabung(bs.map((l) => l.judul))}`,
      teks: bs.length === 1 && l2 ? `Terbitkan aktif setelah sifat kerja ${gabung(l2.belum ?? [])} diisi tim analis.` : 'Terbitkan aktif setelah keempat langkah wajib selesai.',
    };
  }
  if (b)
    return {
      judul: `Ada perubahan sejak Versi ${b.versi}. Hasil siap diterbitkan sebagai Versi ${berikut.value}.`,
      teks: `Periksa pratinjau setiap peran di bawah, lalu terbitkan. Versi ${b.versi} tetap tersimpan, dan pemberitahuan dikirim lewat email ke ${kalimatPenerima.value}.`,
    };
  return {
    judul: 'Semua langkah wajib selesai. Hasil siap diterbitkan.',
    teks: `Periksa pratinjau setiap peran di bawah, lalu terbitkan. Pemberitahuan dikirim lewat email ke ${kalimatPenerima.value}.`,
  };
});
const alasanBelum = computed(() => (siapData.value?.alasanBelum ? `Belum bisa diterbitkan: ${siapData.value.alasanBelum}.` : ''));

// ---- KPI
const r = computed(() => siapData.value?.ringkasan);
const kpiTemuan = computed(() => {
  const x = r.value;
  if (!x) return '';
  const bagian = [x.ditolak.length ? `${x.ditolak.length} ditolak (${x.ditolak.join(', ')}).` : 'Tidak ada yang ditolak.'];
  if (x.dugaan.length) bagian.push(`${gabung(x.dugaan)} tampil sebagai dugaan.`);
  const belum = x.temuanTotal - x.temuanTerbit - x.ditolak.length;
  if (belum > 0) bagian.push(`${belum} belum diputuskan dan tidak ikut terbit.`);
  return bagian.join(' ');
});
const caraTemuan = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Temuan yang sudah disetujui tim analis di langkah 4, dari ${r.value?.temuanTotal ?? 0} hipotesis awal yang dibuat aturan pola.`],
  ['Kapan wajar atau perlu perhatian', 'Temuan berlabel "dugaan" terkena catatan uji kualitas dan perlu dikonfirmasi lewat diskusi.'],
  ['Pembanding', 'Tidak ada pembanding. Banyaknya temuan bukan target.'],
  ['Bukan ukuran kinerja', 'Temuan menggambarkan pola hubungan, bukan kinerja divisi atau orang.'],
]);
const caraPenerima = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Orang yang menerima email saat Versi ${berikut.value} terbit: ${gabung([ringkasPembaca.value, ...admin.value.map((a) => `admin ${a}`)].filter(Boolean))}.`],
  ['Kapan wajar atau perlu perhatian', 'Peran tanpa orang aktif tidak menerima email. Periksa daftar bila ada kepala divisi yang berganti.'],
  ['Pembanding', 'Admin hanya diberi tahu bahwa hasil terbit, tanpa isi hasil.'],
  ['Bukan ukuran kinerja', 'Hanya daftar penerima.'],
]);
const caraRespons = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Responden lengkap dibagi pegawai yang diundang: ${r.value?.respons.selesai ?? 0} dari ${r.value?.respons.diundang ?? 0}. Jawaban sebagian dihitung sebagai tidak menjawab.`],
  ['Kapan wajar atau perlu perhatian', `Baik ${r.value?.respons.batas ?? 80}% atau lebih, Perlu perhatian 60–79%, Perlu perhatian utama di bawah 60%. Batas yang sama untuk organisasi dan per divisi.`],
  ['Pembanding', 'Tingkat respons per divisi ada di pratinjau Manajemen.'],
  ['Bukan ukuran kinerja', 'Ukuran kelengkapan data, bukan kinerja divisi.'],
]);

// ---- Riwayat versi
function jenisPdf(jenis: string, unit: string | null) {
  if (jenis === 'divisi') return `PDF Divisi ${unit ?? ''}`.trim();
  if (jenis === 'hr') return 'PDF HR manager';
  return 'PDF manajemen';
}
const emailGagal = computed(() =>
  versi.value.flatMap((v) => [
    ...(v.pemberitahuan.terbit.gagal ? [{ v, jenis: 'terbit' as const, gagal: v.pemberitahuan.terbit.gagal }] : []),
    ...(v.pemberitahuan.tarik.gagal ? [{ v, jenis: 'tarik' as const, gagal: v.pemberitahuan.tarik.gagal }] : []),
  ]),
);

// ---- Modal terbit
const terbitBuka = ref(false);
const ack = ref(false);
const dicobaTerbit = ref(false);
const busyTerbit = ref(false);
const errTerbit = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errCatatan = ref('');
const errAck = computed(() => (dicobaTerbit.value && !ack.value ? 'Centang pernyataan ini untuk menerbitkan. Pratinjau ada di kartu "Pratinjau sesuai peran".' : errTerbit.value.fields.sudahPeriksa ?? ''));
function bukaTerbit() {
  if (!siap.value || !bisaTerbit.value) return;
  terbitBuka.value = true;
  ack.value = false;
  dicobaTerbit.value = false;
  errTerbit.value = { fields: {} };
}
async function terbitkan() {
  if (busyTerbit.value) return;
  dicobaTerbit.value = true;
  errTerbit.value = { fields: {} };
  if (!ack.value) {
    await nextTick();
    document.getElementById('f-sudahPeriksa')?.focus();
    return;
  }
  busyTerbit.value = true;
  try {
    const x = await post<{ versi: string; terbitPada: string; penerima: number; terkirim: number; gagal: number; temuan: string[] }>('/analisis/terbit', {
      sudahPeriksa: true,
      catatan: catatan.value.trim() || null,
    });
    terbitBuka.value = false;
    errCatatan.value = '';
    toast.show(
      `Versi ${x.versi} terbit. Pemberitahuan dikirim lewat email ke ${x.terkirim} dari ${x.penerima} penerima. Tercatat atas nama ${namaSaya.value}.${x.gagal ? ` ${x.gagal} email belum terkirim; kirim ulang dari Riwayat versi.` : ''}`,
      8000,
    );
    await qc.invalidateQueries({ queryKey: ['analisis'] });
  } catch (e) {
    errTerbit.value = e instanceof ApiError ? { message: e.message, fields: e.fields ?? {} } : { message: 'Hasil belum terbit. Periksa koneksi, lalu coba lagi.', fields: {} };
    errCatatan.value = errTerbit.value.fields.catatan ?? '';
    if (e instanceof ApiError && e.code && ['belum_siap_terbit', 'tidak_ada_perubahan', 'hasil_berubah'].includes(e.code)) qc.invalidateQueries({ queryKey: ['analisis', 'terbit'] });
  } finally {
    busyTerbit.value = false;
  }
}

// ---- Modal tarik versi
const tarikV = ref<VersiTerbit | null>(null);
const dlgTarik = ref<{ requestClose: () => void } | null>(null);
const alasan = ref('');
const dicobaTarik = ref(false);
const busyTarik = ref(false);
const errTarik = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errAlasan = computed(() => (dicobaTarik.value && alasan.value.trim().length < 10 ? 'Tulis alasan minimal 10 karakter. Alasan ini dikirim ke pembaca.' : errTarik.value.fields.alasan ?? ''));
const versiSebelumnya = computed(() => versi.value.find((v) => v.status === 'terbit' && v.versi !== tarikV.value?.versi) ?? null);
function bukaTarik(v: VersiTerbit) {
  tarikV.value = v;
  alasan.value = '';
  dicobaTarik.value = false;
  errTarik.value = { fields: {} };
}
async function tarik() {
  const v = tarikV.value;
  if (!v || busyTarik.value) return;
  dicobaTarik.value = true;
  errTarik.value = { fields: {} };
  if (alasan.value.trim().length < 10) {
    await nextTick();
    document.getElementById('f-alasan')?.focus();
    return;
  }
  busyTarik.value = true;
  try {
    const x = await post<{ versi: string; versiBerlaku: string | null; penerima: number; pengunduh: number; terkirim: number; gagal: number }>(`/analisis/versi/${v.versi}/tarik`, { alasan: alasan.value.trim() });
    tarikV.value = null;
    toast.show(
      `Versi ${x.versi} ditarik. ${x.pengunduh ? 'Pembaca dan pengunduh PDF' : 'Pembaca'} diberi tahu lewat email (${x.terkirim} dari ${x.penerima} terkirim). Versi ${x.versi} tetap tersimpan.${x.gagal ? ` ${x.gagal} email belum terkirim; kirim ulang dari Riwayat versi.` : ''}`,
      8000,
    );
    await qc.invalidateQueries({ queryKey: ['analisis'] });
  } catch (e) {
    errTarik.value = e instanceof ApiError ? { message: e.message, fields: e.fields ?? {} } : { message: 'Versi belum ditarik. Periksa koneksi, lalu coba lagi.', fields: {} };
  } finally {
    busyTarik.value = false;
  }
}

// ---- Kirim ulang pemberitahuan
const busyKirim = ref('');
const errKirim = ref('');
async function kirimUlang(v: VersiTerbit) {
  if (busyKirim.value) return;
  busyKirim.value = v.versi;
  errKirim.value = '';
  try {
    const x = await post<{ dicoba: number; terkirim: number; gagal: number }>(`/analisis/versi/${v.versi}/kirim-ulang`);
    toast.show(
      x.dicoba
        ? `${x.terkirim} dari ${x.dicoba} pemberitahuan Versi ${v.versi} terkirim ulang.${x.gagal ? ` ${x.gagal} masih gagal; coba lagi nanti.` : ''}`
        : `Tidak ada pemberitahuan Versi ${v.versi} yang perlu dikirim ulang.`,
      7000,
    );
    await qc.invalidateQueries({ queryKey: ['analisis', 'terbit'] });
  } catch (e) {
    errKirim.value = e instanceof ApiError ? e.message : 'Pemberitahuan belum terkirim ulang. Periksa koneksi, lalu coba lagi.';
  } finally {
    busyKirim.value = '';
  }
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis', to: '/analisis' }, { label: 'Terbitkan hasil' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only" role="status">Memuat daftar periksa terbit</span>
      <div class="skeleton" style="height: 32px; width: 40%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 320px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Daftar periksa belum bisa dimuat</h1>
      <p class="b2 m-0">Terbitkan dinonaktifkan sampai status semua langkah terbaca. Periksa koneksi, lalu coba lagi.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="h1">Terbitkan hasil</h1>
          <span v-if="berlaku" class="pill pill-info tnum"><i class="ri-check-line" aria-hidden="true"></i>Terbit · {{ waktuLengkap(berlaku.terbitPada) }} · Versi {{ berlaku.versi }}</span>
          <span v-else-if="ditarik" class="pill pill-neutral tnum"><i class="ri-arrow-go-back-line" aria-hidden="true"></i>Ditarik · {{ waktuLengkap(ditarik.ditarikPada) }} · Versi {{ ditarik.versi }}</span>
          <span v-else-if="siapData" class="pill pill-brand tnum"><i class="ri-time-line" aria-hidden="true"></i>Versi {{ berikut }} · belum terbit</span>
        </div>
        <p v-if="siapData" class="b2 m-0">{{ subjudul }}</p>
        <p class="b3 muted m-0">Keadaan {{ waktuLengkap(new Date(q.dataUpdatedAt.value)) }}</p>
      </header>

      <!-- analisis belum siap -->
      <section v-if="!siapData" class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="keadaan-judul" :aria-busy="d.keadaan === 'berjalan'">
        <h2 id="keadaan-judul" class="h2 flex items-center gap-2">
          <i :class="d.keadaan === 'berjalan' ? 'ri-loader-4-line' : d.keadaan === 'belum_ditutup' ? 'ri-time-line' : 'ri-play-circle-line'" aria-hidden="true" style="font-size: 24px"></i>
          {{ d.keadaan === 'belum_ditutup' ? 'Terbitkan belum terbuka' : d.keadaan === 'berjalan' ? 'Uji otomatis sedang berjalan' : 'Analisis belum dijalankan' }}
        </h2>
        <p class="b2 m-0">
          {{
            d.keadaan === 'belum_ditutup'
              ? 'Pengumpulan belum ditutup. Hasil bisa diterbitkan setelah pengumpulan ditutup, analisis dijalankan, dan keempat langkah wajib selesai.'
              : d.keadaan === 'berjalan'
                ? 'Sebelas uji kualitas dan perhitungan metrik jaringan sedang dijalankan. Daftar periksa terbit muncul setelah selesai.'
                : 'Jalankan analisis di Uji kualitas data, lalu selesaikan keempat langkah wajib sebelum terbit.'
          }}
        </p>
        <RouterLink :to="d.keadaan === 'belum_ditutup' ? '/analisis' : '/analisis/uji-kualitas'" class="btn btn-secondary" style="min-height: 44px">
          <i class="ri-dashboard-line" aria-hidden="true"></i>{{ d.keadaan === 'belum_ditutup' ? 'Buka Ruang analisis' : 'Buka Uji kualitas data' }}
        </RouterLink>
      </section>

      <template v-else-if="r">
        <!-- Banner -->
        <section class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" aria-labelledby="banner-judul">
          <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
            <h2 id="banner-judul" class="h2">{{ banner.judul }}</h2>
            <p class="b2 m-0">{{ banner.teks }}</p>
            <p v-if="!siap && bisaTerbit && alasanBelum" id="alasan-belum" class="b2 flex items-start gap-2 m-0">
              <i class="ri-lock-line" aria-hidden="true" style="font-size: 20px"></i>{{ alasanBelum }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <template v-if="bisaTerbit">
              <RouterLink v-if="!siap && belumSelesai[0]" :to="belumSelesai[0].ke" class="btn btn-secondary" style="min-height: 44px">
                <i class="ri-arrow-right-line" aria-hidden="true"></i>Buka {{ belumSelesai[0].judul }}
              </RouterLink>
              <RouterLink v-if="ditarik" to="/analisis" class="btn btn-secondary" style="min-height: 44px"><i class="ri-dashboard-line" aria-hidden="true"></i>Buka Ruang analisis</RouterLink>
              <button
                type="button"
                class="btn btn-primary"
                style="min-height: 44px"
                aria-haspopup="dialog"
                :disabled="!siap"
                :aria-describedby="!siap && alasanBelum ? 'alasan-belum' : undefined"
                @click="bukaTerbit"
              >
                <i class="ri-send-plane-line" aria-hidden="true"></i>Terbitkan Versi {{ berikut }}
              </button>
            </template>
            <button v-else type="button" class="btn btn-secondary" style="min-height: 44px" @click="lihatSebagaiManajemen">
              <i class="ri-eye-line" aria-hidden="true"></i>Lihat seperti manajemen
            </button>
          </div>
        </section>

        <!-- Email gagal -->
        <section v-for="g in emailGagal" :key="`${g.v.versi}-${g.jenis}`" class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" role="status" :aria-labelledby="`gagal-${g.v.versi}-${g.jenis}`">
          <div class="flex flex-col gap-1" style="flex: 1 1 420px; min-width: 0">
            <h2 :id="`gagal-${g.v.versi}-${g.jenis}`" class="h3 flex items-center gap-2">
              <i class="ri-mail-close-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
              Versi {{ g.v.versi }} {{ g.jenis === 'terbit' ? 'terbit' : 'ditarik' }}, {{ g.gagal }} email belum terkirim
            </h2>
            <p class="b2 m-0">
              {{
                g.jenis === 'terbit'
                  ? `Hasil sudah bisa dibuka semua pembaca. Pemberitahuan untuk ${g.gagal} penerima belum terkirim; kirim ulang sekarang.`
                  : `Versi sudah ditarik untuk semua pembaca. Pemberitahuan penarikan untuk ${g.gagal} penerima belum terkirim; kirim ulang sekarang.`
              }}
            </p>
            <p v-if="errKirim" class="error-text m-0" role="alert">{{ errKirim }}</p>
          </div>
          <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busyKirim === g.v.versi" @click="kirimUlang(g.v)">
            <i class="ri-mail-send-line" aria-hidden="true"></i>{{ busyKirim === g.v.versi ? 'Mengirim…' : 'Kirim ulang pemberitahuan' }}
          </button>
        </section>

        <!-- KPI -->
        <section class="kartu-3" aria-label="Ringkasan yang akan terbit">
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Temuan yang terbit</span>
            <span class="h1 tnum">{{ r.temuanTerbit }} dari {{ r.temuanTotal }}</span>
            <p class="b2 m-0">{{ kpiTemuan }}</p>
            <CaraMembaca judul="Temuan yang terbit" :isi="caraTemuan" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Penerima pemberitahuan</span>
            <span class="h1 tnum">{{ penerima.length }} orang</span>
            <p class="b2 m-0">{{ pembaca.length }} pembaca hasil{{ admin.length ? ' + admin perusahaan (tanpa isi hasil)' : '' }}.</p>
            <CaraMembaca judul="Penerima pemberitahuan" :isi="caraPenerima" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Tingkat respons</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ angka1(r.respons.persen) }}%</span>
              <span v-if="r.respons.kategori" :class="['pill', PILL_KATEGORI[r.respons.kategori]]"><i :class="IKON_KATEGORI[r.respons.kategori]" aria-hidden="true"></i>{{ r.respons.label }}</span>
            </div>
            <p class="b2 m-0 tnum">{{ r.respons.selesai }} dari {{ r.respons.diundang }} diundang · batas {{ r.respons.batas }}%.</p>
            <CaraMembaca judul="Tingkat respons" :isi="caraRespons" />
          </div>
        </section>

        <div class="dua-kolom">
          <!-- Daftar periksa -->
          <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="periksa-judul">
            <div class="flex flex-col gap-1">
              <h2 id="periksa-judul" class="h2">Langkah wajib sebelum terbit</h2>
              <p class="b2 muted m-0">Terbitkan hanya aktif bila keempat langkah selesai.</p>
            </div>
            <ol class="flex flex-col gap-3 m-0 p-0" style="list-style: none">
              <li v-for="l in langkah" :key="l.no" class="section flex items-start gap-3">
                <span
                  class="flex items-center justify-center"
                  aria-hidden="true"
                  :style="{
                    flex: 'none',
                    width: '32px',
                    height: '32px',
                    borderRadius: '999px',
                    background: l.selesai ? 'var(--action)' : 'var(--bg-light)',
                    color: l.selesai ? 'var(--text-light)' : 'var(--action)',
                  }"
                >
                  <i :class="l.selesai ? 'ri-check-line' : 'ri-time-line'" style="font-size: 20px"></i>
                </span>
                <span class="flex flex-col gap-1" style="flex: 1 1 auto; min-width: 0">
                  <span class="flex flex-wrap items-center gap-2">
                    <span class="b2s">{{ l.no }}. {{ l.judul }}</span>
                    <span :class="['pill', l.selesai ? 'pill-info' : 'pill-brand']"><i :class="l.selesai ? 'ri-check-line' : 'ri-time-line'" aria-hidden="true"></i>{{ l.selesai ? 'Selesai' : 'Belum selesai' }}</span>
                  </span>
                  <span class="b2">{{ l.rincian }}</span>
                  <span v-if="l.oleh" class="b3 muted">{{ l.oleh }}</span>
                </span>
                <RouterLink
                  :to="l.ke"
                  class="btn btn-ghost btn-sm"
                  style="min-height: 44px; flex: none"
                  :aria-label="`${!l.selesai && l.no === 2 ? 'Isi' : 'Lihat'}: ${l.judul}`"
                >
                  {{ !l.selesai && l.no === 2 ? 'Isi' : 'Lihat' }}
                </RouterLink>
              </li>
            </ol>
          </section>

          <!-- Catatan versi -->
          <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="catatan-judul">
            <div class="flex flex-col gap-1">
              <h2 id="catatan-judul" class="h2">Catatan versi</h2>
              <p class="b2 muted m-0">Tampil untuk pembaca di halaman hasil dan di laporan PDF, di samping nomor versi.</p>
            </div>
            <div v-if="bisaTerbit" class="flex flex-col gap-1">
              <label class="label" for="f-catatan">Catatan untuk Versi {{ berikut }}</label>
              <textarea
                id="f-catatan"
                v-model="catatan"
                :class="['field', errCatatan ? 'field-error' : '']"
                rows="4"
                maxlength="500"
                :aria-invalid="!!errCatatan"
                :aria-describedby="errCatatan ? 'f-catatan-err f-catatan-h' : 'f-catatan-h'"
                @input="errCatatan = ''"
              ></textarea>
              <p v-if="errCatatan" id="f-catatan-err" class="error-text m-0">{{ errCatatan }}</p>
              <div id="f-catatan-h" class="help flex justify-between gap-3">
                <span>Tidak wajib. Jangan menyebut nama orang. Dikirim saat terbit.</span>
                <span class="tnum">{{ catatan.length }} dari 500 karakter</span>
              </div>
            </div>
            <div v-else-if="berlaku" class="section flex flex-col gap-1" style="background: var(--bg-light)">
              <span class="b3s flex items-center gap-1"><i class="ri-lock-line" aria-hidden="true"></i>Terkunci bersama Versi {{ berlaku.versi }}</span>
              <span class="b2">{{ berlaku.catatan || '(kosong)' }}</span>
            </div>
            <p class="b2 flex items-start gap-2 m-0">
              <i class="ri-file-pdf-2-line" aria-hidden="true" style="font-size: 20px"></i>Laporan PDF versi manajemen dan versi kepala divisi memuat nomor versi, tanggal terbit, dan watermark nama pengunduh.
            </p>
          </section>
        </div>

        <!-- Pratinjau sesuai peran -->
        <TerbitPratinjau ref="pv" :penerima="penerima" :jumlah-dibuka="jumlahDibuka" :batas="r.respons.batas" @dibuka="catatDibuka" />

        <!-- Riwayat versi -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="riwayat-judul">
          <div class="flex flex-col gap-1">
            <h2 id="riwayat-judul" class="h2">Riwayat versi</h2>
            <p class="b2 muted m-0">Setiap versi yang pernah terbit tetap tersimpan, termasuk yang ditarik.</p>
          </div>
          <p v-if="!versi.length" class="b2 muted m-0">Belum ada versi yang terbit. Versi {{ berikut }} tercatat di sini setelah diterbitkan.</p>
          <div v-else class="table-scroll" style="position: relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">Versi</th>
                  <th scope="col">Status</th>
                  <th scope="col">Waktu dan oleh</th>
                  <th scope="col">Catatan versi</th>
                  <th scope="col">Pemberitahuan</th>
                  <th scope="col">Unduhan PDF</th>
                  <th scope="col">Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="v in versi" :key="v.versi">
                  <th scope="row" class="tnum">Versi {{ v.versi }}</th>
                  <td>
                    <span v-if="v.status === 'terbit'" class="pill pill-info"><i class="ri-check-line" aria-hidden="true"></i>Terbit</span>
                    <span v-else class="pill pill-neutral"><i class="ri-arrow-go-back-line" aria-hidden="true"></i>Ditarik</span>
                  </td>
                  <td>
                    <div class="b2">Terbit {{ waktuLengkap(v.terbitPada) }}</div>
                    <div class="b3 muted">{{ v.oleh ?? 'Tim analis' }}</div>
                    <template v-if="v.status === 'ditarik'">
                      <div class="b2">Ditarik {{ waktuLengkap(v.ditarikPada) }}</div>
                      <div class="b3 muted">{{ v.ditarikOleh ?? 'Tim analis' }}</div>
                    </template>
                  </td>
                  <td>
                    <div class="b2">{{ v.catatan || '(kosong)' }}</div>
                    <div v-if="v.alasanTarik" class="b3 muted">Alasan ditarik: {{ v.alasanTarik }}</div>
                  </td>
                  <td>
                    <div class="b2 tnum">Terbit: {{ v.pemberitahuan.terbit.total - v.pemberitahuan.terbit.gagal }} dari {{ v.pemberitahuan.terbit.total }} terkirim</div>
                    <div v-if="v.pemberitahuan.tarik.total" class="b2 tnum">Ditarik: {{ v.pemberitahuan.tarik.total - v.pemberitahuan.tarik.gagal }} dari {{ v.pemberitahuan.tarik.total }} terkirim</div>
                    <span v-if="v.pemberitahuan.terbit.gagal + v.pemberitahuan.tarik.gagal" class="pill pill-warn tnum mt-1">
                      <i class="ri-mail-close-line" aria-hidden="true"></i>{{ v.pemberitahuan.terbit.gagal + v.pemberitahuan.tarik.gagal }} gagal
                    </span>
                  </td>
                  <td>
                    <ul v-if="v.unduhan.length" class="flex flex-col gap-1 m-0 p-0" style="list-style: none">
                      <li v-for="(u, i) in v.unduhan" :key="i" class="b3">{{ u.nama }} · {{ jenisPdf(u.jenis, u.unit) }} · {{ waktuLengkap(u.pada) }}</li>
                    </ul>
                    <span v-else class="b3 muted">Belum ada</span>
                  </td>
                  <td>
                    <div class="flex flex-col items-start gap-2">
                      <button v-if="v.status === 'terbit'" type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" aria-haspopup="dialog" @click="bukaTarik(v)">
                        <i class="ri-arrow-go-back-line" aria-hidden="true"></i>Tarik versi<span class="sr-only"> {{ v.versi }}</span>
                      </button>
                      <span v-else class="b3 muted">Tersimpan · hanya tim analis</span>
                      <button
                        v-if="v.pemberitahuan.terbit.gagal + v.pemberitahuan.tarik.gagal"
                        type="button"
                        class="btn btn-ghost btn-sm"
                        style="min-height: 44px"
                        :disabled="busyKirim === v.versi"
                        @click="kirimUlang(v)"
                      >
                        <i class="ri-mail-send-line" aria-hidden="true"></i>{{ busyKirim === v.versi ? 'Mengirim…' : 'Kirim ulang pemberitahuan' }}
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- Siapa melihat apa -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="siapa-judul">
          <div class="flex flex-col gap-1">
            <h2 id="siapa-judul" class="h2">Siapa melihat apa?</h2>
            <p class="b2 flex items-start gap-2 m-0"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>Lapis akses diterapkan di server. Pemberitahuan dikirim lewat email.</p>
          </div>
          <ul class="grid gap-3 m-0 p-0" style="list-style: none; grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr))">
            <li v-for="x in perPeran" :key="x.k" class="section flex flex-col gap-1">
              <span class="b2s">{{ x.label }} · {{ x.orang.length }} orang</span>
              <span class="b2">{{ x.lihat }}</span>
              <span class="b3 muted">{{ x.orang.join(', ') }}</span>
            </li>
          </ul>
          <p v-if="!perPeran.length" class="b2 muted m-0">Belum ada pembaca aktif. Pemberitahuan hanya dikirim ke orang dengan peran aktif.</p>
          <p class="b2 m-0">
            Sebelum terbit, hanya tim analis yang melihat hasil. Setelah terbit, server hanya mengirim data sesuai peran: manajemen dan HR manager melihat agregat perusahaan dan divisi; kepala divisi hanya divisinya dengan pembanding median; HR manager membuka data dengan identitas peserta hanya untuk peserta yang setuju; admin tidak melihat hasil. Asal angka dan nama orang kunci tetap hanya untuk tim analis. Setiap halaman hasil dan laporan menampilkan nomor versi dan tanggal terbit.
          </p>
        </section>

        <!-- Paket mandiri (bukan MVP) -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="mandiri-judul">
          <div class="flex flex-wrap items-center gap-3">
            <h2 id="mandiri-judul" class="h2">Gambaran nanti: admin menerbitkan tanpa tim analis</h2>
            <span class="pill pill-neutral">Paket mandiri · belum tersedia</span>
          </div>
          <p class="b2 muted m-0">Yang akan dilihat admin perusahaan pada paket mandiri. Belum tersedia; ditampilkan agar alurnya konsisten dengan layar ini.</p>
          <div class="section flex flex-col gap-3" role="group" aria-label="Contoh tampilan paket mandiri">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="b3s">Admin perusahaan</span>
              <span class="b3 muted">contoh, tidak aktif</span>
            </div>
            <span class="b2s">Hasil disusun otomatis oleh sistem dan siap diterbitkan.</span>
            <span class="b2">Temuan belum diperiksa tim analis. Setiap halaman hasil dan laporan akan memuat catatan kaki di bawah.</span>
            <div class="info flex flex-col gap-1">
              <span class="b2s">Catatan kaki: Belum divalidasi tim analis</span>
              <span class="b2">Hasil disusun otomatis oleh sistem. Untuk validasi dan pendalaman, silakan hubungi HCC.</span>
            </div>
            <button type="button" class="btn btn-secondary self-start" style="min-height: 44px" disabled tabindex="-1">
              <i class="ri-send-plane-line" aria-hidden="true"></i>Terbitkan tanpa tim analis
            </button>
          </div>
        </section>
      </template>
    </div>

    <!-- Modal terbit -->
    <ModalDialog :open="terbitBuka" :title="`Terbitkan Versi ${berikut}?`" :width="640" @close="terbitBuka = false">
      <ErrorSummary
        v-if="errTerbit.message || Object.keys(errTerbit.fields).length"
        :message="errTerbit.message"
        :fields="errTerbit.fields"
        :labels="{ sudahPeriksa: 'Pernyataan', catatan: 'Catatan versi' }"
      />
      <p class="b2 m-0">Setelah diterbitkan, hal berikut langsung berlaku:</p>
      <ul class="b2 flex flex-col gap-2 m-0 pl-6" style="list-style: disc">
        <li>
          <span class="b2s">Pemberitahuan email</span> dikirim ke
          {{
            gabung([
              ...namaPeran('management').map((n) => `${n} (manajemen)`),
              ...(kepalaDivisi.length ? [`${kepalaDivisi.length} kepala divisi (${kepalaDivisi.join(', ')})`] : []),
              ...namaPeran('hr_manager').map((n) => `${n} (HR manager)`),
            ])
          }}.
          <template v-if="admin.length">{{ gabung(admin) }} (admin) hanya diberi tahu bahwa hasil sudah terbit, tanpa isi hasil.</template>
        </li>
        <li><span class="b2s">Hasil terkunci sebagai Versi {{ berikut }}.</span> Angka, temuan, catatan versi, dan laporan PDF tidak bisa diubah lagi.</li>
        <li><span class="b2s">Perubahan berikutnya menjadi versi baru.</span> Versi {{ berikut }} tetap tersimpan.</li>
        <li><span class="b2s">Tercatat atas nama {{ namaSaya }}</span> dengan waktu terbit.</li>
      </ul>
      <div class="section flex flex-col gap-1">
        <span class="b3s muted">Catatan versi</span>
        <span class="b2">{{ catatan.trim() || '(kosong)' }}</span>
      </div>
      <p class="b3 muted m-0 tnum">Pratinjau sudah dibuka: {{ jumlahDibuka }} dari 4 peran.</p>
      <div class="flex flex-col gap-1">
        <label class="flex items-center gap-3 b2" style="min-height: 44px; cursor: pointer">
          <input
            id="f-sudahPeriksa"
            v-model="ack"
            class="check"
            type="checkbox"
            :aria-invalid="!!errAck"
            :aria-describedby="errAck ? 'f-sudahPeriksa-err' : undefined"
            @change="dicobaTerbit = false"
          />
          Saya sudah memeriksa pratinjau untuk setiap peran
        </label>
        <p v-if="errAck" id="f-sudahPeriksa-err" class="error-text m-0" role="alert">{{ errAck }}</p>
      </div>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busyTerbit" @click="terbitBuka = false">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="busyTerbit" @click="terbitkan">
          <i class="ri-send-plane-line" aria-hidden="true"></i>{{ busyTerbit ? 'Menerbitkan…' : 'Terbitkan sekarang' }}
        </button>
      </template>
    </ModalDialog>

    <!-- Modal tarik versi -->
    <ModalDialog ref="dlgTarik" :open="!!tarikV" :title="tarikV ? `Tarik Versi ${tarikV.versi}?` : ''" :width="640" :dirty="!!alasan" @close="tarikV = null">
      <template v-if="tarikV">
        <ErrorSummary v-if="errTarik.message || Object.keys(errTarik.fields).length" :message="errTarik.message" :fields="errTarik.fields" :labels="{ alasan: 'Alasan' }" />
        <p class="b2 m-0">Versi {{ tarikV.versi }} terbit {{ waktuLengkap(tarikV.terbitPada) }}. Bila ditarik:</p>
        <ul class="b2 flex flex-col gap-2 m-0 pl-6" style="list-style: disc">
          <li><span class="b2s">Pembaca diberi tahu lewat email</span> beserta alasan Anda{{ ringkasPembaca ? `: ${ringkasPembaca}` : '' }}.</li>
          <li v-if="versiSebelumnya"><span class="b2s">Pembaca kembali melihat Versi {{ versiSebelumnya.versi }}</span> yang terbit {{ waktuLengkap(versiSebelumnya.terbitPada) }}.</li>
          <li v-else><span class="b2s">Belum ada versi sebelumnya:</span> pembaca kembali melihat tahap Analisis di beranda (tingkat respons tetap tampil).</li>
          <li>
            <span class="b2s">Pengunduh PDF menerima email</span> bahwa laporannya tidak berlaku lagi.
            {{
              tarikV.unduhan.length
                ? `Sudah mengunduh: ${gabung(tarikV.unduhan.map((u) => `${u.nama} (${jenisPdf(u.jenis, u.unit)}, ${waktuLengkap(u.pada)})`))}.`
                : `Belum ada yang mengunduh PDF Versi ${tarikV.versi}.`
            }}
          </li>
          <li><span class="b2s">Versi {{ tarikV.versi }} tetap tersimpan</span> dengan status "Ditarik" dan hanya bisa dibuka tim analis. Tercatat atas nama {{ namaSaya }}.</li>
        </ul>
        <div class="flex flex-col gap-1">
          <label class="label" for="f-alasan">Alasan menarik versi</label>
          <textarea
            id="f-alasan"
            v-model="alasan"
            :class="['field', errAlasan ? 'field-error' : '']"
            rows="3"
            maxlength="300"
            placeholder="Contoh: Koreksi pemetaan divisi untuk beberapa pegawai."
            :aria-invalid="!!errAlasan"
            :aria-describedby="errAlasan ? 'f-alasan-err f-alasan-h' : 'f-alasan-h'"
          ></textarea>
          <p v-if="errAlasan" id="f-alasan-err" class="error-text m-0" role="alert">{{ errAlasan }}</p>
          <div id="f-alasan-h" class="help flex justify-between gap-3">
            <span>Wajib, minimal 10 karakter.</span>
            <span class="tnum">{{ alasan.length }} dari 300 karakter</span>
          </div>
        </div>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busyTarik" @click="dlgTarik?.requestClose()">Batal</button>
        <button type="button" class="btn btn-danger" style="min-height: 44px" :disabled="busyTarik" @click="tarik">
          <i class="ri-arrow-go-back-line" aria-hidden="true"></i>{{ busyTarik ? 'Menarik…' : `Tarik Versi ${tarikV?.versi ?? ''}` }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style scoped>
.kartu-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
.dua-kolom {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 16px;
  align-items: start;
}
@media (max-width: 900px) {
  .kartu-3,
  .dua-kolom {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
