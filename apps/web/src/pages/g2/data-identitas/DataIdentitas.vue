<script setup lang="ts">
/**
 * E10 · Data dengan identitas peserta (papan MVP-E10), hanya HR manager. Tiga langkah: kode email (US-69, dialog
 * bersama VerifikasiUlang) → lingkup, tujuan, alasan (US-43, tercatat di riwayat akses E12) → tabel peserta yang
 * MENYETUJUI akses HR manager dan dinamika per orang (US-44, US-64). Nama pemilih tidak pernah dibuka, hanya jumlah.
 * Ekspor = daftar hasil filter, maks. 50 orang, dengan watermark. Untuk pengembangan, bukan penilaian kinerja.
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import { ApiError, get, post } from '@/lib/api';
import { mintaVerifikasiUlang, pastikanVerifikasiUlang } from '@/lib/verifikasi-ulang';
import { fmtDateShort, fmtTglJamRingkas, fmtWaktuLengkap } from '@/lib/format';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import FormTindakLanjut from '../tindak-lanjut/_komponen/FormTindakLanjut.vue';
import { PILL_INDIVIDU, fmtTenggat, type StatusIndividu } from '../tindak-lanjut/_komponen/status';

type Sesi = { lingkup: 'perusahaan' | 'divisi'; unitId: string | null; lingkupLabel: string; tujuan: string; tujuanLabel: string; alasan: string; dibuka: string };
type Status = {
  sekarang: string; email: string; kodeBerlaku: boolean; keadaan: 'siap' | 'belum_terbit'; kalimat: string | null;
  versi: { nomor: string; terbitPada: string } | null;
  persetujuan: null | { terdampak: number; setuju: number; tidakSetuju: number; belum: number; disembunyikan: number; permintaanPada: string | null; permintaanOleh: string | null };
  divisi: { id: string; nama: string; terdampak: number; setuju: number }[];
  tujuan: { kunci: string; label: string }[];
  sesi: Sesi | null; sesiBerakhirOtomatis: boolean;
};
type Peran = 'penghubung_sentral' | 'penjembatan_batas' | 'perantara_informasi' | 'pinggiran' | 'tanpa_peran';
type Orang = {
  id: string; nama: string; kode: string; posisi: string; divisiId: string | null; divisi: string; departemen: string; cabang: string;
  peran: { jaringan: string; label: string; peran: Peran; peranLabel: string }[]; peranUtama: string; peranUtamaKunci: Peran; jaringanPeranUtama: string;
  rekanDalam: number | null; rekanLuar: number | null; tindakLanjut: number;
};
type Daftar = { sesi: Sesi; lingkupLabel: string; jumlahLingkup: number; terdampakLingkup: number; jaringan: { kunci: string; label: string }[]; jaringanRekan: string | null; batasEkspor: number; peserta: Orang[] };
type Rincian = {
  id: string; nama: string; kode: string; posisi: string; divisi: string; departemen: string; cabang: string;
  peran: Orang['peran']; dipilihOleh: { jaringan: string; jumlah: number; asal: string }[]; pola: string; arti: string;
  temuan: { kode: string; judul: string; dugaan: boolean }[]; atasan: { nama: string } | null;
  tindakLanjut: { id: string; jenis: string; rencana: string; penanggungJawab: string | null; tenggat: string | null; status: StatusIndividu; bagikanAtasan: boolean; dibuat: string }[];
};

const auth = useAuth();
const toast = useToast();
const router = useRouter();

// ---------- status & langkah
const st = ref<Status | null>(null);
const loading = ref(true);
const gagal = ref<string | null>(null);
const langkah = ref<1 | 2 | 3>(1);
const diakhiri = ref(false);
const kodeSelesai = ref<string | null>(null);
/** Nama jaringan dari server bisa berhuruf kecil ("gabungan"); di tabel ditulis seperti label tab. */
const kapital = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const alasanSelesai = ref<string | null>(null);

async function muatStatus(awal = false) {
  if (awal) loading.value = true;
  gagal.value = null;
  try {
    const s = await get<Status>('/hr/data-identitas');
    st.value = s;
    if (s.keadaan !== 'siap') return;
    if (s.sesi) {
      langkah.value = 3;
      diakhiri.value = false;
      await muatDaftar();
    } else langkah.value = s.kodeBerlaku ? 2 : 1;
    if (langkah.value === 2 && !kodeSelesai.value) kodeSelesai.value = 'Kode masih berlaku';
  } catch (e) {
    gagal.value = e instanceof ApiError && e.status < 500 ? e.message : 'Sesi Anda tetap aktif. Periksa koneksi, lalu coba lagi.';
  } finally {
    loading.value = false;
  }
}
onMounted(() => muatStatus(true));

const stepper = computed(() => {
  const n = langkah.value;
  return [
    { n: 1, label: 'Verifikasi email', sub: n === 1 ? 'Kode dikirim ke email' : kodeSelesai.value ? `Selesai · ${kodeSelesai.value}` : 'Selesai' },
    { n: 2, label: 'Tulis alasan', sub: n < 2 ? 'Belum' : n === 2 ? 'Sedang berjalan' : `Selesai · tercatat${alasanSelesai.value ? ` ${alasanSelesai.value}` : ''}` },
    { n: 3, label: 'Data dengan identitas peserta', sub: n < 3 ? 'Terkunci sampai langkah 1–2 selesai' : diakhiri.value ? 'Sesi diakhiri' : 'Sesi aktif' },
  ];
});
const judul = computed(() => {
  if (langkah.value === 1) return 'Verifikasi lewat email';
  if (langkah.value === 2) return 'Untuk apa Anda membuka data dengan identitas peserta?';
  return `Data dengan identitas peserta · ${daftar.value?.lingkupLabel ?? st.value?.sesi?.lingkupLabel ?? ''}`;
});
const subjudul = computed(() => {
  const s = st.value;
  if (!s) return '';
  const w = fmtWaktuLengkap(s.sekarang);
  if (langkah.value === 1) return `${w} · diminta karena data dengan identitas peserta belum dibuka dalam 60 menit terakhir`;
  if (langkah.value === 2) return `${w} · alasan wajib setiap membuka sesi baru`;
  return `${w}${s.versi ? ` · hasil Versi ${s.versi.nomor} (terbit ${fmtWaktuLengkap(s.versi.terbitPada).replace(/ pukul.*$/, '')})` : ''} · hanya peserta yang menyetujui`;
});

// ---------- Langkah 1: kode email (dialog bersama)
const memintaKode = ref(false);
async function verifikasi() {
  if (memintaKode.value) return;
  memintaKode.value = true;
  try {
    const ok = await pastikanVerifikasiUlang();
    if (ok) {
      kodeSelesai.value = fmtTglJamRingkas(new Date());
      langkah.value = 2;
      toast.show('Kode benar. Lanjutkan dengan menulis alasan membuka data dengan identitas peserta.');
    }
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Kode belum bisa dikirim. Periksa koneksi, lalu coba lagi.');
  } finally {
    memintaKode.value = false;
  }
}

// ---------- Langkah 2: lingkup, tujuan, alasan
const fa = reactive({ lingkup: 'divisi' as 'perusahaan' | 'divisi', unitId: '', tujuan: '', alasan: '' });
const faDicoba = ref(false);
const faServer = ref<Record<string, string>>({});
const faPesan = ref('');
const membuka = ref(false);
const alasanLen = computed(() => fa.alasan.trim().length);
const faSalah = computed(() => {
  const e: Record<string, string> = {};
  if (fa.lingkup === 'divisi' && !fa.unitId) e.unitId = 'Pilih satu divisi.';
  if (!fa.tujuan) e.tujuan = 'Pilih satu tujuan.';
  if (alasanLen.value === 0) e.alasan = 'Alasan wajib diisi.';
  else if (alasanLen.value < 20) e.alasan = `Alasan terlalu pendek: ${alasanLen.value} karakter, minimal 20.`;
  else if (alasanLen.value > 300) e.alasan = 'Alasan paling banyak 300 karakter.';
  return { ...e, ...faServer.value };
});
const faTampil = computed(() => (faDicoba.value ? faSalah.value : {}));
const LABEL_A = { unitId: 'Divisi', tujuan: 'Tujuan', alasan: 'Alasan', lingkup: 'Lingkup data' };
async function bukaData() {
  faDicoba.value = true;
  faServer.value = {};
  faPesan.value = '';
  if (Object.keys(faSalah.value).length || membuka.value) {
    await nextTick();
    document.querySelector<HTMLElement>('.error-summary')?.focus();
    return;
  }
  membuka.value = true;
  try {
    await post('/hr/data-identitas/buka', { lingkup: fa.lingkup, unitId: fa.lingkup === 'divisi' ? fa.unitId : null, tujuan: fa.tujuan, alasan: fa.alasan.trim() });
    alasanSelesai.value = fmtTglJamRingkas(new Date());
    eksporAlasan.value = fa.alasan.trim();
    faDicoba.value = false;
    toast.show('Sesi data dengan identitas peserta dibuka. Lingkup, tujuan, dan alasan tercatat di riwayat akses.');
    await muatStatus();
  } catch (e) {
    if (e instanceof ApiError) {
      faServer.value = e.fields;
      faPesan.value = Object.keys(e.fields).length ? '' : e.message;
      if (e.code === 'perlu_verifikasi_ulang') langkah.value = 1;
    } else faPesan.value = 'Data belum bisa dibuka. Periksa koneksi, lalu coba lagi.';
  } finally {
    membuka.value = false;
  }
}
const batal = () => router.push('/hasil');

// ---------- Langkah 3: daftar
const daftar = ref<Daftar | null>(null);
const daftarGagal = ref<string | null>(null);
const daftarMuat = ref(false);
async function muatDaftar() {
  daftarMuat.value = true;
  daftarGagal.value = null;
  try {
    daftar.value = await get<Daftar>('/hr/data-identitas/peserta');
    if (!eksporAlasan.value) eksporAlasan.value = daftar.value.sesi.alasan;
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'perlu_alasan' || e.code === 'sesi_berakhir')) {
      toast.show(e.message);
      daftar.value = null;
      await muatStatus();
      return;
    }
    daftarGagal.value = e instanceof ApiError && e.code !== 'perlu_verifikasi_ulang' ? e.message : 'Sesi Anda tetap aktif. Periksa koneksi, lalu coba lagi.';
  } finally {
    daftarMuat.value = false;
  }
}

const p = computed(() => st.value?.persetujuan ?? null);
const tglMinta = computed(() => (p.value?.permintaanPada ? fmtWaktuLengkap(p.value.permintaanPada).replace(/ pukul.*$/, '') : null));
const lingkupDivisi = computed(() => (daftar.value?.sesi.lingkup === 'divisi' ? st.value?.divisi.find((d) => d.id === daftar.value?.sesi.unitId) ?? null : null));
const CARA = computed(() => {
  const x = p.value;
  const jr = daftar.value?.jaringanRekan ?? 'Berbagi informasi';
  return {
    tampil: [
      ['Apa yang diukur', `Peserta terdampak yang menjawab Setuju atas permintaan akses HR manager${tglMinta.value ? ` (dikirim ${tglMinta.value})` : ''}.`],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku, jadi tanpa warna. Angka berubah bila peserta mengubah jawabannya.'],
      ['Pembanding', `${x?.terdampak ?? 0} peserta terdampak.`],
      ['Bukan ukuran kinerja', 'Bukan ukuran kepercayaan atau keterlibatan pegawai.'],
    ] as [string, string][],
    sembunyi: [
      ['Apa yang diukur', `Peserta yang menjawab Tidak setuju (${x?.tidakSetuju ?? 0}) atau belum menjawab (${x?.belum ?? 0}). Belum menjawab dianggap tidak setuju.`],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku. Jangan menebak siapa mereka dan jangan menanyakan alasannya.'],
      ['Pembanding', 'Angka agregat di Hasil survei tetap memakai semua jawaban lengkap.'],
      ['Bukan ukuran kinerja', 'Menolak akses adalah hak peserta, bukan sikap kerja.'],
    ] as [string, string][],
    lingkup: [
      ['Apa yang diukur', 'Peserta yang menyetujui di lingkup yang Anda pilih saat menulis alasan.'],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku. Untuk melihat divisi lain, akhiri sesi lalu buka sesi baru dengan alasan baru.'],
      ['Pembanding', lingkupDivisi.value ? `${lingkupDivisi.value.nama}: ${lingkupDivisi.value.setuju} dari ${lingkupDivisi.value.terdampak} peserta terdampak menyetujui.` : `${x?.setuju ?? 0} dari ${x?.terdampak ?? 0} peserta terdampak menyetujui.`],
      ['Bukan ukuran kinerja', 'Jumlah ini hanya cakupan data, bukan penilaian divisi.'],
    ] as [string, string][],
    tabel: [
      ['Apa yang diukur', `Peran setiap orang per jaringan dan jumlah rekan di dalam dan di luar divisinya (jaringan ${jr}).`],
      ['Kapan wajar atau perlu perhatian', 'Peran ditetapkan dengan batas 10% teratas per jaringan, sebelum melihat data. Sedikit terhubung bukan otomatis negatif; pegawai baru tidak pernah diberi label ini.'],
      ['Pembanding', 'Hasil Survei memuat median per divisi untuk jaringan yang sama.'],
      ['Bukan ukuran kinerja', 'Angka ini menggambarkan pola interaksi, bukan penilaian kinerja. Daftar, bukan peringkat. Jangan dipakai menilai kinerja atau memutuskan sanksi.'],
    ] as [string, string][],
    detail: [
      ['Apa yang diukur', 'Peran per jaringan dan berapa rekan yang memilih orang ini, dikelompokkan menurut divisi pemilih.'],
      ['Kapan wajar atau perlu perhatian', 'Pola adalah bahan bertanya, bukan kesimpulan. Pastikan lewat percakapan.'],
      ['Pembanding', `Temuan yang terkait dari laporan Versi ${st.value?.versi?.nomor ?? ''}.`],
      ['Bukan ukuran kinerja', 'Untuk mentoring, suksesi, dan pemerataan beban, bukan penilaian kinerja.'],
    ] as [string, string][],
  };
});
const kenapa = ref(false);
const teksLingkupKpi = computed(() => {
  const d = daftar.value;
  if (!d) return '';
  return d.sesi.lingkup === 'perusahaan' ? 'Seluruh perusahaan: semua peserta yang menyetujui.' : `peserta ${lingkupDivisi.value?.nama ?? ''} yang menyetujui, dari ${d.terdampakLingkup} terdampak.`;
});
const alasanPendek = computed(() => {
  const a = daftar.value?.sesi.alasan ?? '';
  return a.length > 48 ? `${a.slice(0, 48)}…` : a;
});

// Saringan tabel
const ff = reactive({ q: '', divisiId: '', peran: '' as Peran | '' });
const terkunci = computed(() => daftar.value?.sesi.lingkup === 'divisi');
const adaFilter = computed(() => !!(ff.q.trim() || (!terkunci.value && ff.divisiId) || ff.peran));
const baris = computed(() => {
  const q = ff.q.trim().toLocaleLowerCase('id-ID');
  return (daftar.value?.peserta ?? []).filter(
    (o) =>
      (!q || `${o.nama} ${o.posisi}`.toLocaleLowerCase('id-ID').includes(q)) &&
      (terkunci.value || !ff.divisiId || o.divisiId === ff.divisiId) &&
      (!ff.peran || o.peranUtamaKunci === ff.peran),
  );
});
const totalTeks = computed(() => {
  const d = daftar.value;
  if (!d) return '';
  return d.sesi.lingkup === 'perusahaan' ? `${d.jumlahLingkup} peserta yang menyetujui` : `${d.jumlahLingkup} peserta ${lingkupDivisi.value?.nama ?? ''} yang menyetujui`;
});
const hitungTeks = computed(() => (adaFilter.value ? `Menampilkan ${baris.value.length} hasil filter dari ${totalTeks.value}` : `Menampilkan ${baris.value.length} dari ${totalTeks.value}`));
function hapusFilter() {
  Object.assign(ff, { q: '', divisiId: '', peran: '' });
}
const PERAN: { k: Peran; l: string }[] = [
  { k: 'penghubung_sentral', l: 'Paling sering dipilih rekan' },
  { k: 'penjembatan_batas', l: 'Jembatan antarkelompok' },
  { k: 'perantara_informasi', l: 'Penyambung jalur informasi' },
  { k: 'pinggiran', l: 'Sedikit terhubung' },
  { k: 'tanpa_peran', l: 'Tanpa peran khusus' },
];
const pillPeran = (k: Peran) => (k === 'tanpa_peran' ? 'pill-neutral' : 'pill-brand');
const rekanTeks = (o: Orang) => (o.rekanDalam === null || o.rekanLuar === null ? '—' : `${o.rekanDalam} / ${o.rekanLuar}`);

// ---------- Rincian per orang
const pilihId = ref<string | null>(null);
const rinci = ref<Rincian | null>(null);
const rinciMuat = ref(false);
const rinciGagal = ref<string | null>(null);
const panel = ref<HTMLElement | null>(null);
async function pilihOrang(id: string) {
  pilihId.value = id;
  await muatRincian();
  await nextTick();
  panel.value?.focus();
}
async function muatRincian() {
  if (!pilihId.value) return;
  rinciMuat.value = true;
  rinciGagal.value = null;
  try {
    rinci.value = await get<Rincian>(`/hr/data-identitas/peserta/${pilihId.value}`);
  } catch (e) {
    rinci.value = null;
    if (e instanceof ApiError && (e.code === 'perlu_alasan' || e.code === 'sesi_berakhir')) {
      toast.show(e.message);
      await muatStatus();
      return;
    }
    rinciGagal.value = e instanceof ApiError ? e.message : 'Periksa koneksi, lalu coba lagi.';
  } finally {
    rinciMuat.value = false;
  }
}
const JENIS_LABEL: Record<string, string> = { mentoring: 'Mentoring', kaderisasi: 'Kaderisasi atau suksesi', pemerataan_beban: 'Pemerataan beban', rotasi: 'Rotasi' };
const tlOpen = ref(false);
async function setelahTambah() {
  tlOpen.value = false;
  await Promise.all([muatRincian(), muatDaftar()]);
}

// ---------- Akhiri sesi
const mengakhiri = ref(false);
async function akhiriSesi() {
  if (mengakhiri.value) return;
  mengakhiri.value = true;
  try {
    await post('/hr/data-identitas/akhiri');
    diakhiri.value = true;
    daftar.value = null;
    rinci.value = null;
    pilihId.value = null;
    eksporOpen.value = false;
    toast.show('Sesi data dengan identitas peserta diakhiri. Nama disembunyikan lagi. Tercatat di riwayat akses.');
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Sesi belum bisa diakhiri. Periksa koneksi, lalu coba lagi.');
  } finally {
    mengakhiri.value = false;
  }
}
async function bukaLagi() {
  diakhiri.value = false;
  Object.assign(fa, { alasan: '', tujuan: '' });
  await muatStatus();
}

// ---------- Ekspor
const eksporOpen = ref(false);
const eksporAlasan = ref('');
const eksporDicoba = ref(false);
const mengekspor = ref(false);
const eksporPesan = ref('');
const eksporModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const batas = computed(() => daftar.value?.batasEkspor ?? 50);
const eksporN = computed(() => baris.value.length);
const terlaluBanyak = computed(() => eksporN.value > batas.value);
const eksporFilter = computed(() => {
  const xs = [daftar.value?.lingkupLabel ?? '', ff.peran ? (PERAN.find((x) => x.k === ff.peran)?.l ?? '') : 'semua peran'];
  if (ff.q.trim()) xs.push(`cari "${ff.q.trim()}"`);
  if (!terkunci.value && ff.divisiId) xs.push(st.value?.divisi.find((d) => d.id === ff.divisiId)?.nama ?? '');
  return xs.join(' · ');
});
const watermark = computed(() => `Diekspor oleh ${auth.me?.user.name ?? ''} · ${fmtDateShort(new Date())} · Rahasia`);
const eksporSalah = computed(() => (eksporDicoba.value && eksporAlasan.value.trim().length < 10 ? 'Tulis alasan ekspor, minimal 10 karakter.' : ''));
function bukaEkspor() {
  eksporDicoba.value = false;
  eksporPesan.value = '';
  if (!eksporAlasan.value) eksporAlasan.value = daftar.value?.sesi.alasan ?? '';
  eksporOpen.value = true;
}
async function ekspor(ulang = false): Promise<void> {
  eksporDicoba.value = true;
  eksporPesan.value = '';
  if (terlaluBanyak.value || eksporAlasan.value.trim().length < 10 || (mengekspor.value && !ulang)) return;
  mengekspor.value = true;
  try {
    const res = await fetch('/api/hr/data-identitas/ekspor', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: ff.q.trim(), divisiId: terkunci.value ? '' : ff.divisiId, peran: ff.peran, alasan: eksporAlasan.value.trim() }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 403 && body.code === 'perlu_verifikasi_ulang' && !ulang) {
        if (await mintaVerifikasiUlang(typeof body.message === 'string' ? body.message : '')) return await ekspor(true);
      }
      throw new ApiError(res.status, String(body.code ?? res.status), typeof body.message === 'string' ? body.message : 'Daftar belum bisa diekspor. Coba lagi.', body.fields ?? {});
    }
    const blob = await res.blob();
    const nama = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'peserta.xlsx';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nama;
    a.click();
    URL.revokeObjectURL(url);
    const n = res.headers.get('X-Jumlah-Orang') ?? String(eksporN.value);
    eksporOpen.value = false;
    toast.show(`Daftar diekspor · ${n} orang. Berkas .xlsx dengan watermark "${watermark.value}". Tercatat di riwayat akses.`, 7000);
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'perlu_alasan' || e.code === 'sesi_berakhir')) {
      eksporOpen.value = false;
      toast.show(e.message);
      await muatStatus();
      return;
    }
    eksporPesan.value = e instanceof ApiError ? (e.fields.alasan ?? e.message) : 'Daftar belum bisa diekspor. Periksa koneksi, lalu coba lagi.';
  } finally {
    mengekspor.value = false;
  }
}

// Saat sesi baru dibuka, pilihan baris lama dibuang.
watch(
  () => daftar.value?.sesi.dibuka,
  () => {
    pilihId.value = null;
    rinci.value = null;
    hapusFilter();
  },
);
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Data dengan identitas peserta' }]">
    <LoadState :loading="loading" :error="gagal" @retry="muatStatus(true)">
      <template v-if="st">
        <!-- Belum terbit -->
        <template v-if="st.keadaan === 'belum_terbit'">
          <h1 class="h1">Data dengan identitas peserta</h1>
          <section class="card flex flex-col gap-2" aria-labelledby="di-belum">
            <h2 id="di-belum" class="h2">Data dengan identitas peserta belum tersedia</h2>
            <p class="b2 m-0">{{ st.kalimat }}</p>
          </section>
        </template>

        <template v-else>
          <div class="flex flex-col gap-1">
            <span class="b3 muted">Langkah {{ langkah }} dari 3</span>
            <h1 class="h1">{{ judul }}</h1>
            <p class="b3 muted tnum m-0">{{ subjudul }}</p>
          </div>

          <ol class="grid gap-2 m-0 p-0" style="list-style: none; grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))" aria-label="Langkah membuka data">
            <li
              v-for="s in stepper"
              :key="s.n"
              class="langkah flex items-center gap-3"
              :class="{ 'langkah-kini': s.n === langkah }"
              :aria-current="s.n === langkah ? 'step' : undefined"
            >
              <span class="titik" :class="{ 'titik-selesai': s.n < langkah, 'titik-kini': s.n === langkah }">
                <i v-if="s.n < langkah" class="ri-check-line" aria-hidden="true"></i><template v-else>{{ s.n }}</template>
              </span>
              <span class="flex flex-col"><span class="b2s">{{ s.label }}</span><span class="b3 muted">{{ s.sub }}</span></span>
            </li>
          </ol>

          <!-- Langkah 1 -->
          <section v-if="langkah === 1" class="card flex flex-col items-start gap-3" aria-labelledby="di-kode">
            <h2 id="di-kode" class="h2">Masukkan kode yang kami kirim ke email Anda</h2>
            <p class="b2 m-0">Kode 6 angka dikirim ke {{ st.email }}. Di ponsel, kode biasanya muncul di atas keyboard; ketuk untuk mengisinya otomatis.</p>
            <p class="b3 muted m-0">Kode berlaku 10 menit. Setelah 5 kali salah, verifikasi dikunci 15 menit.</p>
            <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="memintaKode" @click="verifikasi">
              <i class="ri-mail-send-line" aria-hidden="true"></i>{{ memintaKode ? 'Menunggu kode…' : 'Kirim kode dan verifikasi' }}
            </button>
            <p class="b3 muted m-0">
              Kode diminta saat Anda membuka data dengan identitas peserta setelah lebih dari 60 menit tidak dipakai, dan saat masuk dari perangkat baru. Tidak perlu memasang
              aplikasi apa pun.
            </p>
          </section>

          <!-- Langkah 2 -->
          <section v-else-if="langkah === 2" class="card flex flex-col gap-4" aria-labelledby="di-alasan">
            <div v-if="st.sesiBerakhirOtomatis" class="info flex gap-2" role="status">
              <i class="ri-time-line" aria-hidden="true" style="font-size: 20px"></i>
              <span><span class="b2s">Sesi berakhir setelah 60 menit tanpa aktivitas.</span> Tulis alasan untuk membuka lagi.</span>
            </div>
            <div class="flex flex-col gap-1">
              <h2 id="di-alasan" class="h2">Pilih lingkup dan tulis alasan</h2>
              <p class="b2 muted m-0">Data dengan identitas peserta hanya dibuka untuk keperluan yang Anda tulis di sini. Alasan ditulis setiap kali membuka sesi baru.</p>
            </div>
            <div v-if="faDicoba && Object.keys(faTampil).length" class="flex flex-col gap-2">
              <ErrorSummary :message="`${Object.keys(faTampil).length} isian perlu diperbaiki sebelum data dengan identitas peserta dibuka.`" :fields="faTampil" :labels="LABEL_A" />
            </div>
            <p v-if="faPesan" class="error-summary b2 m-0" role="alert">{{ faPesan }}</p>

            <fieldset class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
              <legend class="label">Lingkup data</legend>
              <div class="grid gap-2" style="grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr))">
                <label class="pilihan" :class="{ 'pilihan-on': fa.lingkup === 'perusahaan' }">
                  <input v-model="fa.lingkup" type="radio" name="lingkup" value="perusahaan" class="check" />
                  <span class="flex flex-col"><span class="b2s">Seluruh perusahaan</span><span class="b3 muted">{{ p?.setuju ?? 0 }} peserta yang menyetujui akses HR manager</span></span>
                </label>
                <label class="pilihan" :class="{ 'pilihan-on': fa.lingkup === 'divisi' }">
                  <input v-model="fa.lingkup" type="radio" name="lingkup" value="divisi" class="check" />
                  <span class="flex flex-col"><span class="b2s">Satu divisi</span><span class="b3 muted">Hanya peserta divisi yang dipilih</span></span>
                </label>
              </div>
            </fieldset>
            <div v-if="fa.lingkup === 'divisi'" style="max-width: 360px">
              <label class="label" for="f-unitId">Divisi</label>
              <select id="f-unitId" v-model="fa.unitId" class="field" style="min-height: 44px" :class="{ 'field-error': faTampil.unitId }" :aria-invalid="!!faTampil.unitId">
                <option value="">Pilih divisi</option>
                <option v-for="d in st.divisi" :key="d.id" :value="d.id">{{ d.nama }} · {{ d.setuju }} menyetujui</option>
              </select>
              <div v-if="faTampil.unitId" class="error-text">{{ faTampil.unitId }}</div>
            </div>
            <fieldset id="f-tujuan" class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
              <legend class="label">Tujuan</legend>
              <div class="flex flex-wrap gap-2">
                <label v-for="t in st.tujuan" :key="t.kunci" class="pilihan b2" :class="{ 'pilihan-on': fa.tujuan === t.kunci }">
                  <input v-model="fa.tujuan" type="radio" name="tujuan" :value="t.kunci" class="check" />{{ t.label }}
                </label>
              </div>
              <span v-if="faTampil.tujuan" class="error-text">{{ faTampil.tujuan }}</span>
            </fieldset>
            <div>
              <label class="label" for="f-alasan">Alasan (wajib)</label>
              <textarea id="f-alasan" v-model="fa.alasan" class="field" rows="3" maxlength="300" :class="{ 'field-error': faTampil.alasan }" :aria-invalid="!!faTampil.alasan" aria-describedby="alasan-help"></textarea>
              <div v-if="faTampil.alasan" class="error-text">{{ faTampil.alasan }}</div>
              <div id="alasan-help" class="help flex justify-between gap-3">
                <span>Tulis dengan jelas, 20–300 karakter. Contoh: "Merancang program pendampingan berbagi informasi di Produksi".</span><span class="tnum">{{ alasanLen }}/300</span>
              </div>
            </div>
            <p class="b3 muted m-0">Alasan dan setiap pembukaan tercatat di riwayat akses yang bisa dilihat admin perusahaan.</p>
            <div class="flex flex-wrap gap-3">
              <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="membuka" @click="bukaData">
                <i class="ri-lock-unlock-line" aria-hidden="true"></i>{{ membuka ? 'Membuka…' : 'Buka data dengan identitas peserta' }}
              </button>
              <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="batal">Batal</button>
            </div>
          </section>

          <!-- Langkah 3 -->
          <template v-else>
            <section v-if="p && p.disembunyikan > 0" class="info flex flex-col gap-2" aria-label="Peserta yang tidak ditampilkan">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <span class="flex gap-2">
                  <i class="ri-eye-off-line" aria-hidden="true" style="font-size: 20px"></i>
                  <span>
                    <span class="b2s">Data {{ p.disembunyikan }} peserta tidak ditampilkan karena belum atau tidak menyetujui akses HR manager.</span>
                    Angka agregat tetap memakai semua jawaban.
                  </span>
                </span>
                <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" :aria-expanded="kenapa" aria-controls="di-kenapa" @click="kenapa = !kenapa">
                  <i class="ri-information-line" aria-hidden="true"></i>Kenapa sebagian tidak tampil?
                </button>
              </div>
              <div v-if="kenapa" id="di-kenapa" class="flex flex-col gap-2 b2">
                <p class="m-0">
                  Saat Anda ditambahkan sebagai HR manager{{ tglMinta ? ` (${tglMinta})` : '' }}, pemberitahuan yang sudah dibaca peserta belum menyebut peran ini. Karena itu
                  {{ p.terdampak }} peserta terdampak diminta persetujuan lewat email.
                </p>
                <p class="m-0">
                  Per {{ fmtWaktuLengkap(st.sekarang) }}: {{ p.setuju }} setuju · {{ p.tidakSetuju }} tidak setuju · {{ p.belum }} belum menjawab. Yang belum menjawab dianggap
                  tidak setuju, jadi datanya tidak dibuka.
                </p>
                <p class="m-0">
                  Peserta bisa mengubah jawabannya kapan saja; daftar di bawah ikut berubah. Jangan menebak siapa yang tidak tampil. Angka di Hasil survei dan Laporan tetap dihitung
                  dari semua jawaban lengkap.
                </p>
              </div>
            </section>

            <!-- Sesi diakhiri -->
            <section v-if="diakhiri" class="card flex flex-col items-start gap-3" aria-labelledby="di-akhir">
              <h2 id="di-akhir" class="h2">Sesi data dengan identitas peserta sudah diakhiri</h2>
              <p class="b2 m-0">Nama disembunyikan lagi. Untuk membuka kembali, tulis alasan. Bila sudah lebih dari 60 menit tidak dipakai, Anda juga diminta kode baru dari email.</p>
              <button type="button" class="btn btn-primary" style="min-height: 44px" @click="bukaLagi"><i class="ri-refresh-line" aria-hidden="true"></i>Buka lagi</button>
            </section>

            <template v-else>
              <section class="sesi flex flex-wrap items-center justify-between gap-3" aria-label="Sesi aktif">
                <div class="flex flex-col gap-1">
                  <span class="b2s flex items-center gap-2">
                    <i class="ri-shield-keyhole-line" aria-hidden="true" style="font-size: 20px"></i>Sesi data dengan identitas peserta aktif<span class="b3 muted">· berakhir otomatis setelah 60 menit tanpa aktivitas</span>
                  </span>
                  <span v-if="daftar" class="b3">Lingkup: {{ daftar.sesi.lingkupLabel }} · Tujuan: {{ daftar.sesi.tujuanLabel }} · Alasan: "{{ alasanPendek }}"</span>
                </div>
                <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="mengakhiri" @click="akhiriSesi"><i class="ri-logout-box-r-line" aria-hidden="true"></i>Akhiri sesi</button>
              </section>

              <LoadState :loading="daftarMuat && !daftar" :error="daftarGagal" @retry="muatDaftar">
                <template v-if="daftar">
                  <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
                    <div class="kpi flex flex-col gap-1">
                      <span class="b2s">Bisa ditampilkan</span>
                      <span class="h1 tnum">{{ p?.setuju ?? 0 }}</span>
                      <span class="b3">dari {{ p?.terdampak ?? 0 }} peserta terdampak, yang menyetujui akses HR manager.</span>
                      <CaraMembaca judul="Bisa ditampilkan" :isi="CARA.tampil" />
                    </div>
                    <div class="kpi flex flex-col gap-1">
                      <span class="b2s">Tidak ditampilkan</span>
                      <span class="h1 tnum">{{ p?.disembunyikan ?? 0 }}</span>
                      <span class="b3">{{ p?.tidakSetuju ?? 0 }} tidak setuju + {{ p?.belum ?? 0 }} belum menjawab (dianggap tidak setuju).</span>
                      <CaraMembaca judul="Tidak ditampilkan" :isi="CARA.sembunyi" />
                    </div>
                    <div class="kpi flex flex-col gap-1">
                      <span class="b2s">Di lingkup sesi ini</span>
                      <span class="h1 tnum">{{ daftar.jumlahLingkup }}</span>
                      <span class="b3">{{ teksLingkupKpi }}</span>
                      <CaraMembaca judul="Di lingkup sesi ini" :isi="CARA.lingkup" />
                    </div>
                  </div>

                  <section v-if="!daftar.peserta.length" class="card flex flex-col items-start gap-2" aria-labelledby="di-kosong">
                    <h2 id="di-kosong" class="h2">Belum ada peserta yang menyetujui</h2>
                    <p class="b2 m-0">Nama tampil setelah peserta menjawab Setuju atas permintaan akses HR manager. Angka agregat di Hasil survei sudah bisa dibaca.</p>
                    <RouterLink to="/hasil" class="btn btn-secondary" style="min-height: 44px">Buka Hasil survei</RouterLink>
                  </section>

                  <div v-else class="grid gap-4 tata">
                    <!-- Tabel -->
                    <section class="card flex flex-col gap-4" aria-labelledby="di-tabel" style="min-width: 0">
                      <div class="flex flex-wrap items-start justify-between gap-3">
                        <div class="flex flex-col gap-1">
                          <h2 id="di-tabel" class="h2">Peserta di lingkup ini</h2>
                          <p class="b2 muted m-0">Hanya peserta yang menyetujui. Pilih nama untuk melihat dinamika per orang.</p>
                        </div>
                        <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="bukaEkspor"><i class="ri-file-excel-2-line" aria-hidden="true"></i>Ekspor daftar</button>
                      </div>
                      <CaraMembaca judul="Peserta di lingkup ini" :isi="CARA.tabel" />
                      <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
                        <div>
                          <label class="label" for="ff-q">Cari nama atau posisi</label>
                          <input id="ff-q" v-model="ff.q" type="search" class="field" style="min-height: 44px" />
                        </div>
                        <div>
                          <label class="label" for="ff-div">Divisi</label>
                          <select id="ff-div" v-model="ff.divisiId" class="field" style="min-height: 44px" :disabled="terkunci" :aria-describedby="terkunci ? 'ff-div-help' : undefined">
                            <option value="">{{ terkunci ? (lingkupDivisi?.nama ?? '') : 'Semua divisi' }}</option>
                            <option v-for="d in st.divisi" v-show="!terkunci" :key="d.id" :value="d.id">{{ d.nama }}</option>
                          </select>
                          <div v-if="terkunci" id="ff-div-help" class="help">Dikunci sesuai lingkup sesi.</div>
                        </div>
                        <div>
                          <label class="label" for="ff-peran">Peran di jaringan</label>
                          <select id="ff-peran" v-model="ff.peran" class="field" style="min-height: 44px">
                            <option value="">Semua peran</option>
                            <option v-for="r in PERAN" :key="r.k" :value="r.k">{{ r.l }}</option>
                          </select>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="b3 muted" aria-live="polite">{{ hitungTeks }}</span>
                        <button v-if="adaFilter" type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" @click="hapusFilter">Hapus filter</button>
                      </div>
                      <div v-if="!baris.length" class="section flex flex-col items-start gap-2">
                        <span class="b2s">{{ adaFilter ? 'Tidak ada peserta yang cocok dengan filter' : 'Belum ada peserta yang menyetujui di lingkup ini' }}</span>
                        <span class="b3">{{ adaFilter ? 'Ubah kata pencarian atau hapus filter.' : 'Nama tampil setelah peserta menjawab Setuju. Angka agregat di Hasil survei tetap bisa dibaca.' }}</span>
                        <button v-if="adaFilter" type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="hapusFilter">Hapus filter</button>
                      </div>
                      <div v-else class="table-scroll relative">
                        <table class="t">
                          <caption class="sr-only">Peserta yang menyetujui di lingkup sesi, dengan peran per jaringan dan jumlah rekan</caption>
                          <thead>
                            <tr>
                              <th scope="col">Nama</th>
                              <th scope="col">Posisi</th>
                              <th scope="col">Departemen</th>
                              <th scope="col">Cabang</th>
                              <th scope="col">Peran (per jaringan)</th>
                              <th scope="col" class="num">Rekan di dalam / di luar divisi</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr v-for="o in baris" :key="o.id" :class="{ 'baris-on': pilihId === o.id }">
                              <td>
                                <button type="button" class="nama-btn b2s" :aria-pressed="pilihId === o.id" @click="pilihOrang(o.id)">{{ o.nama }}</button>
                                <div class="b3 muted tnum">{{ o.kode }}<template v-if="!terkunci"> · {{ o.divisi }}</template></div>
                              </td>
                              <td class="b3">{{ o.posisi }}</td>
                              <td class="b3">{{ o.departemen }}</td>
                              <td class="b3">{{ o.cabang }}</td>
                              <td>
                                <span class="pill" :class="pillPeran(o.peranUtamaKunci)">{{ o.peranUtama }}</span>
                                <div class="b3 muted mt-1">{{ o.jaringanPeranUtama.replace(/\bgabungan\b/, 'Gabungan') }}</div>
                              </td>
                              <td class="num b2 tnum">{{ rekanTeks(o) }}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      <p class="b3 muted m-0">
                        Rekan dihitung di jaringan {{ daftar.jaringanRekan ?? 'Berbagi informasi' }} (sebutan dua arah, pasangan unik). Peran ditetapkan dengan batas 10% teratas per
                        jaringan, sebelum melihat data. Daftar diurutkan menurut nama, bukan peringkat.
                      </p>
                    </section>

                    <!-- Dinamika per orang -->
                    <section ref="panel" class="card flex flex-col gap-4" aria-labelledby="di-orang" tabindex="-1" style="min-width: 0">
                      <h2 id="di-orang" class="h2">Dinamika per orang</h2>
                      <p v-if="!pilihId" class="b2 muted m-0">Pilih nama di tabel untuk melihat peran per jaringan, siapa memilih dia, dan pola yang perlu ditanyakan.</p>
                      <LoadState v-else :loading="rinciMuat && !rinci" :error="rinciGagal" @retry="muatRincian">
                        <template v-if="rinci">
                          <div class="flex flex-col gap-1">
                            <span class="h3">{{ rinci.nama }}</span>
                            <span class="b3 muted">{{ rinci.posisi }} · {{ rinci.divisi }} / {{ rinci.departemen }} · {{ rinci.cabang }} · {{ rinci.kode }}</span>
                          </div>
                          <CaraMembaca judul="Dinamika per orang" :isi="CARA.detail" />
                          <div class="flex flex-col gap-2">
                            <h3 class="h3">Peran per jaringan</h3>
                            <table class="t">
                              <thead><tr><th scope="col">Jaringan</th><th scope="col">Peran</th></tr></thead>
                              <tbody>
                                <tr v-for="r in rinci.peran" :key="r.jaringan">
                                  <td class="b2">{{ kapital(r.label) }}</td>
                                  <td><span class="pill" :class="pillPeran(r.peran)">{{ r.peranLabel }}</span></td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          <div class="flex flex-col gap-2">
                            <h3 class="h3">Siapa memilih dia</h3>
                            <table class="t">
                              <thead><tr><th scope="col">Jaringan</th><th scope="col" class="num">Dipilih oleh</th><th scope="col">Asal divisi</th></tr></thead>
                              <tbody>
                                <tr v-for="c in rinci.dipilihOleh" :key="c.jaringan">
                                  <td class="b2">{{ kapital(c.jaringan) }}</td>
                                  <td class="num b2 tnum">{{ c.jumlah }} rekan</td>
                                  <td class="b3">{{ c.asal }}</td>
                                </tr>
                              </tbody>
                            </table>
                            <p class="b3 muted m-0">Hanya jumlah. Nama pemilih tidak ditampilkan: pilihan itu jawaban pribadi mereka, dan tidak semua pemilih menyetujui akses HR manager.</p>
                          </div>
                          <div class="section flex flex-col gap-1">
                            <span class="b2s">Pola: {{ rinci.pola }}</span>
                            <span class="b2">{{ rinci.arti }}</span>
                            <span v-for="t in rinci.temuan" :key="t.kode" class="b3 muted">Terkait {{ t.kode }}{{ t.dugaan ? ' (dugaan)' : '' }}: {{ t.judul }}</span>
                          </div>
                          <div class="flex flex-col gap-2">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                              <h3 class="h3">Catatan tindak lanjut individu</h3>
                              <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="tlOpen = true"><i class="ri-add-line" aria-hidden="true"></i>Tambah tindak lanjut</button>
                            </div>
                            <p v-if="!rinci.tindakLanjut.length" class="b3 muted m-0">Belum ada tindak lanjut untuk orang ini.</p>
                            <ul v-else class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
                              <li v-for="n in rinci.tindakLanjut" :key="n.id" class="section flex flex-col gap-1">
                                <span class="flex flex-wrap items-center gap-2">
                                  <span class="b2s">{{ JENIS_LABEL[n.jenis] ?? n.jenis }}</span>
                                  <span class="pill" :class="PILL_INDIVIDU[n.status][0]"><i :class="PILL_INDIVIDU[n.status][1]" aria-hidden="true"></i>{{ PILL_INDIVIDU[n.status][2] }}</span>
                                </span>
                                <span class="b2">{{ n.rencana }}</span>
                                <span class="b3 muted">
                                  {{ n.penanggungJawab }} · tenggat {{ fmtTenggat(n.tenggat) }} ·
                                  {{ n.bagikanAtasan && rinci.atasan ? `dibagikan ke ${rinci.atasan.nama}` : 'hanya HR manager' }}
                                </span>
                              </li>
                            </ul>
                            <p class="b3 muted m-0">
                              Untuk pengembangan, bukan penilaian kinerja. Catatan dibagikan ke atasan langsung bila dinyalakan; atasan tidak melihat data jaringan. Kelola semuanya di
                              <RouterLink to="/hr/tindak-lanjut" class="link">Tindak lanjut individu</RouterLink>.
                            </p>
                          </div>
                        </template>
                      </LoadState>
                    </section>
                  </div>
                </template>
              </LoadState>
            </template>
          </template>

          <p class="b3 muted m-0">
            Data dengan identitas peserta hanya dibuka untuk tim analis dan HR manager, setelah verifikasi kode email dan alasan tertulis. HR manager hanya melihat peserta yang
            menyetujui. Admin perusahaan melihat riwayatnya (siapa, kapan, alasan), bukan isi datanya. Kepala divisi dan manajemen tidak melihat nama.
          </p>
        </template>
      </template>
    </LoadState>

    <!-- Ekspor -->
    <ModalDialog ref="eksporModal" :open="eksporOpen" title="Ekspor daftar dengan identitas peserta" :width="560" @close="eksporOpen = false">
      <dl class="flex flex-col gap-3 m-0">
        <div><dt class="b3 muted">Yang diekspor</dt><dd class="b2 m-0"><span class="b2s">{{ eksporN }} orang</span> · {{ eksporFilter }}</dd></div>
        <div><dt class="b3 muted">Kolom</dt><dd class="b2 m-0">Nama, Posisi, Departemen, Cabang, Peran per jaringan. Tanpa "siapa memilih" dan tanpa catatan tindak lanjut.</dd></div>
        <div><dt class="b3 muted">Batas</dt><dd class="b2 m-0">Hanya daftar hasil filter saat ini, paling banyak {{ batas }} orang per ekspor.</dd></div>
      </dl>
      <p v-if="terlaluBanyak" class="error-summary b2 m-0" role="alert">Daftar ini {{ eksporN }} orang, melebihi batas {{ batas }}. Persempit dengan filter divisi atau peran, lalu ekspor lagi.</p>
      <div class="section flex flex-col gap-1">
        <span class="b3 muted">Watermark di setiap halaman dan lembar</span>
        <span class="b2s">{{ watermark }}</span>
      </div>
      <div>
        <label class="label" for="f-alasan-ekspor">Alasan ekspor</label>
        <textarea id="f-alasan-ekspor" v-model="eksporAlasan" class="field" rows="2" maxlength="300" :class="{ 'field-error': eksporSalah }" :aria-invalid="!!eksporSalah"></textarea>
        <div v-if="eksporSalah" class="error-text">{{ eksporSalah }}</div>
        <div class="help">Diisi dari alasan sesi ini. Boleh diperjelas, misalnya "Daftar calon pendamping".</div>
      </div>
      <p v-if="eksporPesan" class="error-summary b2 m-0" role="alert">{{ eksporPesan }}</p>
      <p class="b3 muted m-0">Ekspor tercatat di riwayat akses beserta jumlah orang dan alasannya; admin perusahaan bisa melihatnya.</p>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="eksporOpen = false">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="mengekspor || terlaluBanyak" @click="ekspor()">
          <i class="ri-file-excel-2-line" aria-hidden="true"></i>{{ mengekspor ? 'Mengekspor…' : 'Ekspor (.xlsx)' }}
        </button>
      </template>
    </ModalDialog>

    <FormTindakLanjut
      :open="tlOpen"
      :peserta="rinci ? { id: rinci.id, kode: rinci.kode, divisi: rinci.divisi, nama: rinci.nama, pola: `Pola: ${rinci.pola}`, atasan: rinci.atasan?.nama ?? null } : null"
      @close="tlOpen = false"
      @saved="setelahTambah"
    />
  </AppShell>
</template>

<style scoped>
.langkah { padding: 12px 16px; border-radius: var(--radius-isolated-section); background: var(--bg-light); border: 1px solid var(--line-grey); }
.langkah-kini { background: var(--action-soft); border-color: var(--action); }
.titik { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; flex: none; border-radius: 50%; font-weight: 600; background: var(--color-monochrome-050); color: var(--text-black-secondary); }
.titik-kini { background: var(--bg-light); color: var(--action); border: 2px solid var(--action); }
.titik-selesai { background: var(--action); color: var(--text-light); }
.pilihan { display: flex; align-items: flex-start; gap: 10px; min-height: 44px; padding: 10px 12px; border: 1px solid var(--line-grey); border-radius: var(--radius-field); background: var(--bg-light); cursor: pointer; }
.pilihan .check { margin-top: 2px; flex: none; }
.pilihan-on { border-color: var(--action); background: var(--action-soft); }
.sesi { padding: 12px 16px; border-radius: var(--radius-isolated-section); background: var(--action-soft); border: 1px solid var(--action-soft-line); }
.nama-btn { min-height: 44px; padding: 0; background: none; border: 0; color: var(--action); text-align: left; cursor: pointer; }
.nama-btn:hover { text-decoration: underline; }
.baris-on td { background: var(--action-soft); }
.tata { grid-template-columns: minmax(0, 1fr); }
@media (min-width: 1280px) {
  .tata { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); align-items: start; }
}
</style>
