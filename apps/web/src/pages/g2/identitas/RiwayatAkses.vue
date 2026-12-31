<script setup lang="ts">
/**
 * E12 · Riwayat akses data dengan identitas peserta (papan MVP-E12). Hanya admin perusahaan.
 * Siapa membuka, mengunduh, atau mengekspor data dengan identitas peserta, kapan, lingkup, dan alasannya; perubahan akses
 * (US-64) hanya berupa jumlah. Tidak pernah memuat isi data. Riwayat tidak bisa diubah atau dihapus.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import { ApiError, get } from '@/lib/api';
import { fmtTglJamRingkas, fmtTglPendek, fmtTime, fmtWaktuLengkap } from '@/lib/format';
import { useToast } from '@/stores/toast';

type Kategori = 'buka' | 'tindak_lanjut' | 'simpan_catatan' | 'unduh' | 'ekspor' | 'perubahan_akses' | 'sistem';
type Item = {
  id: string; waktu: string; waktuMulai: string | null; siapa: string; orang: string; peran: string; kategori: Kategori; kategoriLabel: string;
  kejadian: string; lingkup: string; alasan: string; rincian: { k: string; v: string }[];
};
type PerOrang = { nama: string; jumlah: number; waktu: string[] };
type Res = {
  sekarang: string;
  gelombang: { nama: string; sejak: string | null } | null;
  versi: { nomor: string; terbit: string | null } | null;
  ringkasan: {
    buka7: { jumlah: number; orang: PerOrang[] };
    bukaGelombang: { jumlah: number; orang: PerOrang[] };
    ekspor7: { jumlah: number; terakhir: { nama: string; waktu: string; lingkup: string } | null };
    unduhGelombang: { jumlah: number; orang: PerOrang[] };
  };
  persetujuan: null | {
    peran: string; diajukanOleh: string; diajukanPada: string; alasan: string;
    pemegang: { nama: string; kode: string | null; jabatan: string | null; cabang: string | null } | null;
    terdampak: number; setuju: number; tolak: number; belum: number; selesai: number; sebagian: number; tidakIkut: number;
  };
  orangPilihan: { value: string; label: string }[];
  jenisPilihan: { value: Kategori; label: string }[];
  total: number;
  items: Item[];
};

const toast = useToast();
const data = ref<Res | null>(null);
const loading = ref(true);
const gagal = ref(false);
const memuatUlang = ref(false);
const f = reactive({ periode: 'gelombang' as 'gelombang' | '7hari' | 'hari', orang: '', jenis: '' as Kategori | '', q: '' });
const hasFilter = computed(() => f.periode !== 'gelombang' || !!f.orang || !!f.jenis || !!f.q.trim());

function query() {
  const p = new URLSearchParams({ periode: f.periode });
  if (f.orang) p.set('orang', f.orang);
  if (f.jenis) p.set('jenis', f.jenis);
  if (f.q.trim()) p.set('q', f.q.trim());
  return p.toString();
}
let urutan = 0;
async function load(awal = false) {
  const ke = ++urutan;
  if (awal) loading.value = true;
  else memuatUlang.value = true;
  gagal.value = false;
  try {
    const r = await get<Res>(`/admin/riwayat-akses?${query()}`);
    if (ke === urutan) data.value = r;
  } catch (e) {
    console.error(e);
    if (ke === urutan) gagal.value = true;
  } finally {
    if (ke === urutan) {
      loading.value = false;
      memuatUlang.value = false;
    }
  }
}
onMounted(() => load(true));
let tunda: number | undefined;
watch(() => [f.periode, f.orang, f.jenis], () => load());
watch(
  () => f.q,
  () => {
    window.clearTimeout(tunda);
    tunda = window.setTimeout(() => load(), 300);
  },
);
onBeforeUnmount(() => window.clearTimeout(tunda));
function hapusFilter() {
  Object.assign(f, { periode: 'gelombang', orang: '', jenis: '', q: '' });
}

// ---------- Format ----------
const TZ = 'Asia/Jakarta';
const bagian = (iso: string) => {
  const p = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' }).formatToParts(new Date(iso));
  return { d: p.find((x) => x.type === 'day')!.value, m: p.find((x) => x.type === 'month')!.value };
};
/** ["a","b","c"] → "a, b dan c" */
const gabung = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);
/** Daftar waktu → "26 dan 27 Jan" (satu bulan) atau "31 Jan dan 1 Feb". */
function tanggalRingkas(isos: string[]) {
  const t = [...new Map(isos.map((i) => { const b = bagian(i); return [`${b.d} ${b.m}`, b]; })).values()];
  if (!t.length) return '';
  return new Set(t.map((x) => x.m)).size === 1 ? `${gabung(t.map((x) => x.d))} ${t[0].m}` : gabung(t.map((x) => `${x.d} ${x.m}`));
}
const perOrangTeks = (o: PerOrang[]) => o.map((x) => `${x.nama} ${x.jumlah} (${tanggalRingkas(x.waktu)})`).join(' · ');
const tglPanjang = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)) : '—';
function waktuBaris(i: Item) {
  if (!i.waktuMulai) return fmtTglJamRingkas(i.waktu);
  const a = bagian(i.waktuMulai);
  const b = bagian(i.waktu);
  return a.m === b.m ? `${a.d}–${b.d} ${b.m}` : `${a.d} ${a.m}–${b.d} ${b.m}`;
}
const waktuLengkap = (i: Item) => (i.waktuMulai ? `${tglPanjang(i.waktuMulai)} – ${fmtWaktuLengkap(i.waktu)}` : fmtWaktuLengkap(i.waktu));
const pct = (n: number, dari: number) => (dari ? Math.round((n / dari) * 100) : 0);

const KIND: Record<Kategori, [string, string]> = {
  buka: ['pill-brand', 'ri-eye-line'],
  tindak_lanjut: ['pill-neutral', 'ri-user-heart-line'],
  simpan_catatan: ['pill-neutral', 'ri-save-line'],
  unduh: ['pill-info', 'ri-download-2-line'],
  ekspor: ['pill-info', 'ri-file-excel-2-line'],
  perubahan_akses: ['pill-brand', 'ri-user-shared-line'],
  sistem: ['pill-neutral', 'ri-cpu-line'],
};

const keadaan = computed(() => {
  const d = data.value;
  if (!d) return '';
  const xs = [`Keadaan ${fmtWaktuLengkap(d.sekarang)}`];
  if (d.gelombang) xs.push(d.gelombang.nama);
  if (d.versi?.terbit) xs.push(`hasil Versi ${d.versi.nomor} terbit ${tglPanjang(d.versi.terbit)}`);
  return xs.join(' · ');
});
const sejak = computed(() => data.value?.gelombang?.sejak ?? null);
const countText = computed(() => {
  const d = data.value;
  if (!d) return '';
  if (hasFilter.value) return d.items.length ? `Menampilkan ${d.items.length} dari ${d.total} kejadian` : 'Tidak ada kejadian yang cocok dengan pencarian ini';
  return sejak.value ? `Menampilkan ${d.total} kejadian sejak ${tglPanjang(sejak.value)}` : `Menampilkan ${d.total} kejadian`;
});
const ekspor7Teks = computed(() => {
  const e = data.value?.ringkasan.ekspor7;
  if (!e?.terakhir) return 'Belum ada ekspor dalam 7 hari terakhir.';
  return `${e.terakhir.nama}, ${fmtTglJamRingkas(e.terakhir.waktu)} · ${e.terakhir.lingkup} · dengan watermark.`;
});

// ---------- Cara membaca ----------
type InfoKey = 'buka' | 'ekspor' | 'setuju' | 'akses';
const info = ref<InfoKey | null>(null);
const toggleInfo = (k: InfoKey) => (info.value = info.value === k ? null : k);
const INFO = computed<Record<InfoKey, [string, [string, string][]]>>(() => {
  const d = data.value;
  const r = d?.ringkasan;
  const p = d?.persetujuan;
  const per = d ? fmtTglJamRingkas(d.sekarang) : '';
  const unduh = r?.unduhGelombang;
  return {
    buka: ['Pembukaan data dengan identitas peserta', [
      ['Apa yang diukur', 'Berapa kali tim analis atau HR manager membuka data dengan identitas peserta (peta jaringan dengan identitas peserta atau daftar per orang) dalam 7 hari terakhir. Kepala divisi yang membuka tindak lanjut anggota tim dan penyimpanan catatan dicatat dengan jenis sendiri, tidak ikut dihitung di sini.'],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku, jadi tanpa warna. Yang penting: setiap pembukaan punya alasan yang sesuai keperluan.'],
      ['Pembanding', `Gelombang ini${sejak.value ? ` sejak ${fmtTglPendek(sejak.value).replace(/ \d{4}$/, '')}` : ''}: ${r?.bukaGelombang.jumlah ?? 0} pembukaan${r?.bukaGelombang.orang.length ? ` (${perOrangTeks(r.bukaGelombang.orang)})` : ''}.`],
      ['Bukan ukuran kinerja', 'Bukan ukuran kerja tim analis atau HR manager.'],
    ]],
    ekspor: ['Ekspor', [
      ['Apa yang diukur', 'Berapa kali daftar dengan identitas peserta diekspor ke berkas. Setiap berkas diberi watermark nama pengekspor, tanggal, dan "Rahasia".'],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku. Ekspor dibatasi daftar hasil filter; perhatikan jumlah orang dan alasannya.'],
      ['Pembanding', `Unduhan data mentah dihitung terpisah: ${unduh?.jumlah ?? 0} kali${unduh?.orang.length ? ` (${unduh.orang.map((o) => `${o.nama.split(' ')[0]}, ${tanggalRingkas(o.waktu)}`).join('; ')})` : ''}.`],
      ['Bukan ukuran kinerja', 'Hanya jejak penggunaan data.'],
    ]],
    setuju: [`Persetujuan akses ${p?.peran ?? 'HR manager'}`, [
      ['Apa yang diukur', p ? `Jawaban peserta atas permintaan akses yang Anda ajukan ${fmtTglPendek(p.diajukanPada).replace(/ \d{4}$/, '')}, per ${per}.` : 'Jawaban peserta atas permintaan akses, bila ada peran baru yang ditambahkan saat gelombang berjalan.'],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku. Belum menjawab dianggap tidak setuju.'],
      ['Pembanding', p ? `${p.terdampak} peserta terdampak: ${p.selesai} selesai + ${p.sebagian} sebagian.` : 'Belum ada permintaan persetujuan di gelombang ini.'],
      ['Bukan ukuran kinerja', 'Bukan ukuran kepercayaan pegawai. Jangan mencari tahu siapa yang tidak setuju.'],
    ]],
    akses: ['Persetujuan peserta', [
      ['Apa yang diukur', 'Porsi peserta terdampak per keputusan: setuju, tidak setuju, belum menjawab.'],
      ['Kapan wajar atau perlu perhatian', 'Tidak ada batas baku, jadi tanpa warna kategori. Porsi dibulatkan ke bilangan bulat.'],
      ['Pembanding', `${p?.terdampak ?? 0} peserta terdampak per ${per}.`],
      ['Bukan ukuran kinerja', 'Hak peserta, bukan sikap kerja.'],
    ]],
  };
});

// ---------- Rincian kejadian ----------
const pilih = ref<Item | null>(null);
const panel = ref<HTMLElement | null>(null);
let pemicu: HTMLElement | null = null;
async function bukaRincian(i: Item, e: Event) {
  pemicu = e.currentTarget as HTMLElement;
  pilih.value = i;
  await nextTick();
  panel.value?.querySelector<HTMLElement>('[data-tutup]')?.focus();
}
function tutupRincian() {
  pilih.value = null;
  nextTick(() => pemicu?.focus());
}
const rincian = computed(() => {
  const i = pilih.value;
  if (!i) return [];
  return [
    { k: 'Waktu', v: waktuLengkap(i) },
    { k: 'Siapa', v: i.siapa + (i.peran !== '—' ? ` · ${i.peran}` : '') },
    { k: 'Kejadian', v: i.kejadian },
    { k: 'Lingkup', v: i.lingkup },
    { k: 'Alasan', v: i.alasan },
    ...i.rincian,
  ];
});
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && pilih.value) tutupRincian();
}
onMounted(() => document.addEventListener('keydown', onKey));
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));

// ---------- Unduh riwayat (.csv) ----------
const mengunduh = ref(false);
const PERIODE_TEKS = { gelombang: 'gelombang ini', '7hari': '7 hari terakhir', hari: 'hari ini' } as const;
async function unduhCsv() {
  if (mengunduh.value) return;
  mengunduh.value = true;
  try {
    const res = await fetch(`/api/admin/riwayat-akses/unduh?${query()}`, { credentials: 'same-origin' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, String(body.code ?? res.status), typeof body.message === 'string' ? body.message : 'Riwayat belum bisa diunduh. Coba lagi.');
    }
    const blob = await res.blob();
    const nama = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'riwayat-akses.csv';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nama;
    a.click();
    URL.revokeObjectURL(url);
    const n = res.headers.get('X-Jumlah-Kejadian') ?? '';
    toast.show(`Riwayat diunduh (.csv). ${n} kejadian, ${PERIODE_TEKS[f.periode]}. Unduhan ini juga tercatat di riwayat.`);
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Riwayat belum bisa diunduh. Periksa koneksi, lalu coba lagi.');
  } finally {
    mengunduh.value = false;
  }
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Pengaturan' }, { label: 'Riwayat akses data dengan identitas peserta' }]">
    <div class="flex flex-col gap-1">
      <h1 class="h1">Riwayat akses data dengan identitas peserta</h1>
      <p class="b2 muted m-0">Siapa membuka data dengan identitas peserta, kapan, dan untuk apa. Anda melihat catatannya, bukan isi datanya.</p>
      <p v-if="keadaan" class="b3 muted tnum m-0">{{ keadaan }}</p>
    </div>

    <!-- State: memuat -->
    <div v-if="loading" class="card flex flex-col gap-3" aria-busy="true">
      <span class="sr-only" role="status">Memuat riwayat akses</span>
      <div class="grid gap-2" style="grid-template-columns: repeat(3, minmax(0, 1fr))">
        <div class="skeleton" style="height: 48px"></div><div class="skeleton" style="height: 48px"></div><div class="skeleton" style="height: 48px"></div>
      </div>
      <div class="skeleton" style="height: 16px; width: 85%"></div>
      <div class="skeleton" style="height: 16px; width: 70%"></div>
    </div>

    <!-- State: gagal memuat -->
    <div v-else-if="gagal && !data" class="card flex flex-col items-start gap-2" role="alert">
      <span class="b2s flex items-center gap-2"><i class="ri-error-warning-line" style="font-size: 20px; color: var(--status-alert-text)" aria-hidden="true"></i>Riwayat akses belum bisa dimuat</span>
      <span class="b2">Catatan tetap tersimpan di server. Periksa koneksi, lalu coba lagi.</span>
      <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="load(true)"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </div>

    <template v-else-if="data">
      <section class="card flex flex-wrap items-center justify-between" style="padding: 24px; gap: 16px 24px" aria-labelledby="e12-banner">
        <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
          <h2 id="e12-banner" class="h2 tnum">
            {{ data.ringkasan.buka7.jumlah }} pembukaan data dengan identitas peserta dan {{ data.ringkasan.ekspor7.jumlah }} ekspor dalam 7 hari terakhir
          </h2>
          <p class="b2 m-0">Baca alasan setiap kejadian. Bila ada yang tidak sesuai keperluan, tanyakan langsung ke orangnya.</p>
        </div>
        <button class="btn btn-secondary" type="button" style="min-height: 44px" :aria-busy="mengunduh" @click="unduhCsv">
          <i class="ri-download-2-line" aria-hidden="true"></i>{{ mengunduh ? 'Mengunduh…' : 'Unduh riwayat (.csv)' }}
        </button>
      </section>

      <!-- Kartu angka (netral, tanpa warna) -->
      <section class="flex flex-col gap-3" aria-label="Ringkasan akses data dengan identitas peserta">
        <div class="kpi-row grid gap-4" style="grid-template-columns: repeat(3, minmax(0, 1fr))">
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Pembukaan data dengan identitas peserta · 7 hari terakhir</span>
            <span class="h1 tnum">{{ data.ringkasan.buka7.jumlah }}</span>
            <p class="b2 tnum m-0">{{ data.ringkasan.buka7.orang.length ? `${perOrangTeks(data.ringkasan.buka7.orang)}.` : 'Belum ada pembukaan dalam 7 hari terakhir.' }}</p>
            <button class="btn btn-ghost btn-sm self-start" type="button" style="margin-top: auto; padding-left: 0; min-height: 44px" :aria-expanded="info === 'buka'" aria-controls="e12-info" @click="toggleInfo('buka')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Ekspor · 7 hari terakhir</span>
            <span class="h1 tnum">{{ data.ringkasan.ekspor7.jumlah }}</span>
            <p class="b2 tnum m-0">{{ ekspor7Teks }}</p>
            <button class="btn btn-ghost btn-sm self-start" type="button" style="margin-top: auto; padding-left: 0; min-height: 44px" :aria-expanded="info === 'ekspor'" aria-controls="e12-info" @click="toggleInfo('ekspor')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Persetujuan akses {{ data.persetujuan?.peran ?? 'HR manager' }}</span>
            <template v-if="data.persetujuan">
              <span class="h1 tnum">{{ data.persetujuan.setuju }} setuju</span>
              <p class="b2 tnum m-0">{{ data.persetujuan.tolak }} tidak setuju · {{ data.persetujuan.belum }} belum menjawab, dari {{ data.persetujuan.terdampak }} peserta terdampak.</p>
            </template>
            <template v-else>
              <span class="h1 tnum">—</span>
              <p class="b2 m-0">Belum ada permintaan persetujuan di gelombang ini.</p>
            </template>
            <button class="btn btn-ghost btn-sm self-start" type="button" style="margin-top: auto; padding-left: 0; min-height: 44px" :aria-expanded="info === 'setuju'" aria-controls="e12-info" @click="toggleInfo('setuju')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
        </div>
        <div v-if="info && info !== 'akses'" id="e12-info" class="card flex flex-col gap-3" role="region" aria-label="Cara membaca angka">
          <div class="flex items-center justify-between gap-3">
            <h2 class="h3">Cara membaca: {{ INFO[info][0] }}</h2>
            <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Tutup penjelasan" style="min-height: 44px; width: 44px" @click="info = null"><i class="ri-close-line" aria-hidden="true"></i></button>
          </div>
          <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
            <div v-for="it in INFO[info][1]" :key="it[0]" class="section flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
          </div>
        </div>
      </section>

      <!-- Kejadian -->
      <section class="card flex flex-col gap-4" style="min-width: 0" aria-labelledby="e12-log" :aria-busy="memuatUlang">
        <div class="flex flex-col gap-1">
          <h2 id="e12-log" class="h2">Kejadian</h2>
          <p class="b2 muted m-0">Terbaru di atas. Keputusan peserta hanya ditampilkan sebagai jumlah, tanpa identitas.</p>
        </div>
        <div role="search" class="grid gap-3 items-end" style="grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr))">
          <div>
            <label class="label" for="e12-per">Periode</label>
            <select id="e12-per" v-model="f.periode" class="field" style="min-height: 44px">
              <option value="gelombang">Gelombang ini{{ sejak ? ` (sejak ${fmtTglPendek(sejak).replace(/ \d{4}$/, '')})` : '' }}</option>
              <option value="7hari">7 hari terakhir</option>
              <option value="hari">Hari ini</option>
            </select>
          </div>
          <div>
            <label class="label" for="e12-who">Orang</label>
            <select id="e12-who" v-model="f.orang" class="field" style="min-height: 44px">
              <option value="">Semua orang</option>
              <option v-for="o in data.orangPilihan" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </div>
          <div>
            <label class="label" for="e12-kind">Jenis kejadian</label>
            <select id="e12-kind" v-model="f.jenis" class="field" style="min-height: 44px">
              <option value="">Semua jenis</option>
              <option v-for="o in data.jenisPilihan" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </div>
          <div>
            <label class="label" for="e12-q">Cari</label>
            <input id="e12-q" v-model="f.q" class="field" type="search" maxlength="100" placeholder="Alasan atau lingkup" style="min-height: 44px" />
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="b3 muted tnum" role="status">{{ countText }}</span>
          <button v-if="hasFilter" class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="hapusFilter"><i class="ri-close-circle-line" aria-hidden="true"></i>Hapus filter</button>
        </div>
        <div v-if="gagal" class="section flex flex-wrap items-center gap-3" role="alert">
          <span class="b2" style="flex: 1 1 280px">Riwayat akses belum bisa dimuat. Catatan tetap tersimpan di server. Periksa koneksi, lalu coba lagi.</span>
          <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="load()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
        </div>

        <div v-if="data.items.length" class="table-scroll relative">
          <table class="t" style="min-width: 1000px">
            <caption class="sr-only">Riwayat akses data dengan identitas peserta</caption>
            <thead>
              <tr>
                <th scope="col" style="width: 10%">Waktu</th>
                <th scope="col" style="width: 13%">Siapa</th>
                <th scope="col" style="width: 11%">Peran</th>
                <th scope="col" style="width: 21%">Kejadian</th>
                <th scope="col" style="width: 17%">Lingkup</th>
                <th scope="col">Alasan</th>
                <th scope="col" style="width: 120px"><span class="sr-only">Aksi</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in data.items" :key="r.id" :class="{ 'baris-dipilih': pilih?.id === r.id }">
                <td class="b2 tnum">{{ waktuBaris(r) }}</td>
                <td class="b2s">{{ r.siapa }}</td>
                <td class="b2">{{ r.peran }}</td>
                <td>
                  <span class="pill" :class="KIND[r.kategori][0]"><i :class="KIND[r.kategori][1]" aria-hidden="true"></i>{{ r.kategoriLabel }}</span>
                  <div class="b2" style="margin-top: 4px">{{ r.kejadian }}</div>
                </td>
                <td class="b2">{{ r.lingkup }}</td>
                <td class="b2">{{ r.alasan }}</td>
                <td>
                  <button
                    class="btn btn-ghost btn-sm"
                    type="button"
                    style="min-height: 44px"
                    :aria-pressed="pilih?.id === r.id"
                    :aria-label="`Lihat rincian: ${r.kejadian}, ${waktuBaris(r)}`"
                    @click="bukaRincian(r, $event)"
                  >
                    Lihat rincian
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <!-- State: kosong (belum ada kejadian sama sekali) -->
        <div v-else-if="!hasFilter && !data.total" class="section flex flex-col items-start gap-2">
          <span class="b2s flex items-center gap-2"><i class="ri-shield-user-line" style="font-size: 20px" aria-hidden="true"></i>Belum ada akses data dengan identitas peserta</span>
          <span class="b2">Riwayat terisi saat tim analis atau HR manager membuka, mengunduh, atau mengekspor data dengan identitas peserta.</span>
          <RouterLink class="btn btn-secondary btn-sm" to="/admin/pengguna" style="min-height: 44px">Lihat Pengguna &amp; peran</RouterLink>
        </div>
        <!-- State: filter tanpa hasil -->
        <div v-else class="section flex flex-col items-start gap-2">
          <span class="b2s">Tidak ada kejadian yang cocok dengan filter</span>
          <span class="b2">Ubah periode, orang, atau jenis kejadian, atau hapus filter.</span>
          <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="hapusFilter">Hapus filter</button>
        </div>
      </section>

      <div class="flex flex-wrap gap-6 items-start">
        <!-- Perubahan akses (US-64) -->
        <section v-if="data.persetujuan" class="card flex flex-col gap-4" style="flex: 3 1 640px; min-width: 0" aria-labelledby="e12-akses">
          <div class="flex flex-wrap justify-between items-start" style="gap: 8px 16px">
            <div class="flex flex-col gap-1">
              <h2 id="e12-akses" class="h2">Perubahan akses ({{ data.persetujuan.peran }} pertama)</h2>
              <p class="b2 muted m-0">Persetujuan peserta setelah {{ data.persetujuan.peran }} ditambahkan saat gelombang berjalan.</p>
            </div>
            <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="info === 'akses'" aria-controls="e12-info-akses" @click="toggleInfo('akses')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div v-if="info === 'akses'" id="e12-info-akses" class="section grid gap-3" role="region" aria-label="Cara membaca persetujuan" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
            <div v-for="it in INFO.akses[1]" :key="it[0]" class="flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
          </div>
          <dl class="e12-dl b2">
            <dt>Diajukan</dt>
            <dd class="tnum">{{ data.persetujuan.diajukanOleh }} · {{ fmtWaktuLengkap(data.persetujuan.diajukanPada) }}</dd>
            <template v-if="data.persetujuan.pemegang">
              <dt>{{ data.persetujuan.peran }} baru</dt>
              <dd>{{ [data.persetujuan.pemegang.nama, data.persetujuan.pemegang.kode, data.persetujuan.pemegang.jabatan, data.persetujuan.pemegang.cabang].filter(Boolean).join(' · ') }}</dd>
            </template>
            <dt>Alasan untuk peserta</dt>
            <dd>"{{ data.persetujuan.alasan }}"</dd>
            <dt>Terdampak</dt>
            <dd class="tnum">
              {{ data.persetujuan.terdampak }} peserta ({{ data.persetujuan.selesai }} selesai + {{ data.persetujuan.sebagian }} sebagian; semua sudah membaca pemberitahuan{{ data.persetujuan.tidakIkut ? '' : ', tidak ada yang tidak ikut' }})
            </dd>
          </dl>
          <div class="flex flex-col gap-2">
            <div
              role="img"
              :aria-label="`Persetujuan per ${fmtTglPendek(data.sekarang)} pukul ${fmtTime(data.sekarang)}: ${data.persetujuan.setuju} setuju (${pct(data.persetujuan.setuju, data.persetujuan.terdampak)}%), ${data.persetujuan.tolak} tidak setuju (${pct(data.persetujuan.tolak, data.persetujuan.terdampak)}%), ${data.persetujuan.belum} belum menjawab (${pct(data.persetujuan.belum, data.persetujuan.terdampak)}%) dari ${data.persetujuan.terdampak} peserta terdampak.`"
              class="flex"
              style="height: 24px; border-radius: 6px; overflow: hidden; border: 1px solid var(--line-grey)"
            >
              <span :style="{ width: `${(data.persetujuan.setuju / Math.max(1, data.persetujuan.terdampak)) * 100}%`, background: 'var(--action)' }"></span>
              <span class="seg-no" :style="{ width: `${(data.persetujuan.tolak / Math.max(1, data.persetujuan.terdampak)) * 100}%` }"></span>
              <span class="seg-wait" :style="{ width: `${(data.persetujuan.belum / Math.max(1, data.persetujuan.terdampak)) * 100}%` }"></span>
            </div>
            <table class="t">
              <caption class="sr-only">Jumlah persetujuan, alternatif teks untuk batang</caption>
              <thead><tr><th scope="col">Keputusan</th><th scope="col" class="num">Jumlah</th><th scope="col" class="num">Porsi</th><th scope="col">Akibat untuk {{ data.persetujuan.peran }}</th></tr></thead>
              <tbody>
                <tr>
                  <td class="b2"><span class="inline-flex items-center gap-2"><span aria-hidden="true" class="kotak" style="background: var(--action)"></span>Setuju</span></td>
                  <td class="num b2s tnum">{{ data.persetujuan.setuju }}</td><td class="num b2 tnum">{{ pct(data.persetujuan.setuju, data.persetujuan.terdampak) }}%</td>
                  <td class="b2">Data dengan identitas peserta bisa dibuka</td>
                </tr>
                <tr>
                  <td class="b2"><span class="inline-flex items-center gap-2"><span aria-hidden="true" class="kotak seg-no"></span>Tidak setuju</span></td>
                  <td class="num b2s tnum">{{ data.persetujuan.tolak }}</td><td class="num b2 tnum">{{ pct(data.persetujuan.tolak, data.persetujuan.terdampak) }}%</td>
                  <td class="b2">Tidak dibuka</td>
                </tr>
                <tr>
                  <td class="b2"><span class="inline-flex items-center gap-2"><span aria-hidden="true" class="kotak seg-wait" style="border: 1px solid var(--field-stroke)"></span>Belum menjawab</span></td>
                  <td class="num b2s tnum">{{ data.persetujuan.belum }}</td><td class="num b2 tnum">{{ pct(data.persetujuan.belum, data.persetujuan.terdampak) }}%</td>
                  <td class="b2">Tidak dibuka (dianggap tidak setuju)</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="section flex items-start gap-3">
            <i class="ri-user-unfollow-line" style="font-size: 20px" aria-hidden="true"></i>
            <span class="b2">Peserta yang belum menjawab dianggap tidak setuju: datanya tidak dibuka untuk {{ data.persetujuan.peran }}. Peserta bisa mengubah jawabannya kapan saja. Anda tidak melihat siapa yang setuju atau tidak.</span>
          </div>
        </section>

        <section class="card flex flex-col gap-4" style="flex: 2 1 360px; min-width: 0" aria-labelledby="e12-bantu">
          <div class="flex flex-col gap-1">
            <h2 id="e12-bantu" class="h2">Cara verifikasi</h2>
            <p class="b2 muted m-0">Berlaku untuk tim analis dan HR manager.</p>
          </div>
          <div class="section flex items-start gap-3">
            <i class="ri-mail-lock-line" style="font-size: 20px; color: var(--action)" aria-hidden="true"></i>
            <span class="b2">Kode 6 angka dikirim ke email terdaftar setiap kali data dengan identitas peserta dibuka setelah lebih dari 60 menit tidak dipakai, dan saat masuk dari perangkat baru. Tidak ada aplikasi yang perlu dipasang.</span>
          </div>
          <p class="b3 muted m-0">Bila HR manager berganti email, ubah emailnya di <RouterLink class="link" to="/admin/pengguna">Pengguna &amp; peran</RouterLink>. Perubahan email tercatat di riwayat perubahan.</p>
        </section>
      </div>

      <div class="info flex items-start gap-3" role="note">
        <i class="ri-shield-check-line" style="font-size: 20px" aria-hidden="true"></i>
        <span class="b2">Sebagai admin perusahaan, Anda tidak bisa membuka isi data dengan identitas peserta: nama, jawaban, catatan, dan berkas ekspor tidak tampil di sini. Riwayat tidak bisa diubah atau dihapus, termasuk oleh admin.</span>
      </div>
    </template>

    <!-- Rincian kejadian (panel samping) -->
    <aside v-if="pilih" ref="panel" class="modal rincian flex flex-col gap-4" role="dialog" aria-modal="false" aria-labelledby="e12-det">
      <div class="flex items-start justify-between gap-3">
        <div class="flex flex-col gap-2">
          <h2 id="e12-det" class="h2">Rincian kejadian</h2>
          <span class="pill self-start" :class="KIND[pilih.kategori][0]"><i :class="KIND[pilih.kategori][1]" aria-hidden="true"></i>{{ pilih.kategoriLabel }}</span>
        </div>
        <button data-tutup class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Tutup rincian" style="min-height: 44px; width: 44px" @click="tutupRincian">
          <i class="ri-close-line" aria-hidden="true"></i>
        </button>
      </div>
      <dl class="e12-dl b2">
        <template v-for="d in rincian" :key="d.k"><dt>{{ d.k }}</dt><dd class="tnum">{{ d.v }}</dd></template>
      </dl>
      <p class="b3 muted m-0 flex items-start gap-1"><i class="ri-lock-line" style="font-size: 16px" aria-hidden="true"></i>Isi data yang dibuka atau diekspor tidak ditampilkan di sini.</p>
    </aside>
  </AppShell>
</template>

<style scoped>
.e12-dl {
  display: grid;
  grid-template-columns: 130px minmax(0, 1fr);
  gap: 8px 12px;
  margin: 0;
}
.e12-dl dt {
  color: var(--text-black-secondary);
}
.e12-dl dd {
  margin: 0;
}
.seg-no {
  background: repeating-linear-gradient(45deg, var(--status-alert-line) 0 4px, var(--status-alert-bg) 4px 8px);
}
.seg-wait {
  background: repeating-linear-gradient(90deg, var(--color-monochrome-050) 0 6px, var(--bg-light) 6px 8px);
  border-left: 1px solid var(--field-stroke);
}
.kotak {
  width: 12px;
  height: 12px;
  border-radius: 2px;
  display: inline-block;
}
.baris-dipilih td {
  background: var(--action-soft) !important;
}
.rincian {
  position: fixed;
  top: 0;
  right: 0;
  height: 100vh;
  max-height: none;
  width: 440px;
  max-width: 100%;
  border-radius: 0;
  border-width: 0 0 0 1px;
  z-index: 30;
  padding: 24px;
  overflow-y: auto;
}
@media (max-width: 760px) {
  .kpi-row {
    grid-template-columns: minmax(0, 1fr) !important;
  }
}
</style>
