<script setup lang="ts">
/** C1 · Pemantauan pengumpulan (admin perusahaan; tim analis melihat tanpa aksi kirim). C2 & C4 sebagai modal. */
import { computed, reactive, ref, watch } from 'vue';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import KirimPengingat from './_komponen/KirimPengingat.vue';
import PerpanjangTutup from './_komponen/PerpanjangTutup.vue';
import UbahJadwalDialog from '@/components/jadwal/UbahJadwalDialog.vue';
import { pesanUbah, type HasilUbah, type KondisiJadwal } from '@/components/jadwal/jadwal';
import TambahPeserta from './_komponen/TambahPeserta.vue';
import GrafikHarian from './_komponen/GrafikHarian.vue';
import DaftarAntreanWa from './_komponen/DaftarAntreanWa.vue';
import UnduhDataMentah from './_komponen/UnduhDataMentah.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import { ApiError, get, post, put } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import {
  IKON_TINGKAT,
  KANAL,
  KPI_TINGKAT,
  LABEL_TINGKAT,
  PILL_TINGKAT,
  angka1,
  gabungNama,
  hariTglPendek,
  jam,
  kapan,
  labelStatus,
  pillStatus,
  tglPanjang,
  tglPendek,
  type Antrean,
  type BarisOrang,
  type DaftarOrang,
  type Ringkasan,
} from './_komponen/tipe';

const auth = useAuth();
const toast = useToast();
const qc = useQueryClient();
const isAdmin = computed(() => auth.role === 'company_admin');
/** US-65: hanya tim analis dan HR manager. */
const bisaUnduh = computed(() => auth.role === 'analyst' || auth.role === 'hr_manager');

// ---------------- data
const rkQ = useQuery({ queryKey: ['pemantauan', 'ringkasan'], queryFn: () => get<Ringkasan>('/admin/pemantauan/ringkasan'), refetchInterval: 60_000 });
const rk = computed(() => rkQ.data.value);

const f = reactive({ q: '', status: '' as '' | 'not_started' | 'partial' | 'complete', divisi: '', kanal: '', halaman: 1 });
const qDebounced = ref('');
let t: number | undefined;
watch(
  () => f.q,
  (v) => {
    window.clearTimeout(t);
    t = window.setTimeout(() => {
      qDebounced.value = v.trim();
      f.halaman = 1;
    }, 300);
  },
);
watch(() => [f.status, f.divisi, f.kanal], () => (f.halaman = 1));
const params = computed(() => {
  const p = new URLSearchParams();
  if (qDebounced.value) p.set('q', qDebounced.value);
  if (f.status) p.set('status', f.status);
  if (f.divisi) p.set('divisi', f.divisi);
  if (f.kanal) p.set('kanal', f.kanal);
  p.set('halaman', String(f.halaman));
  return p.toString();
});
const orangQ = useQuery({
  queryKey: ['pemantauan', 'orang', params],
  queryFn: () => get<DaftarOrang>(`/admin/pemantauan/orang?${params.value}`),
  refetchInterval: 60_000,
  placeholderData: keepPreviousData,
});
const orang = computed(() => orangQ.data.value);
const refresh = () => qc.invalidateQueries({ queryKey: ['pemantauan'] });

const devQ = useQuery({
  queryKey: ['pemantauan-dev'],
  queryFn: () => get<{ tersedia: boolean }>('/admin/pemantauan/dev').catch(() => ({ tersedia: false })),
  enabled: isAdmin,
  staleTime: Infinity,
});

// ---------------- teks turunan
const g = computed(() => rk.value?.gelombang);
const berjalan = computed(() => g.value?.status === 'running');
const ditutup = computed(() => g.value?.status === 'closed');
const sisaTeks = computed(() => (!g.value ? '' : g.value.sisaHari > 0 ? `${g.value.sisaHari} hari lagi` : 'hari terakhir'));
const subJudul = computed(() => {
  const x = g.value;
  if (!x) return '';
  if (ditutup.value) return `Ditutup ${tglPanjang(x.ditutupPada)} pukul ${jam(x.ditutupPada)} WIB · hari ke-${x.hariKe} dari ${x.totalHari}`;
  return `Hari ke-${x.hariKe} dari ${x.totalHari} · tutup ${tglPanjang(x.tutup)} pukul ${jam(x.tutup)} · data per ${tglPendek(x.dataPer)}, ${jam(x.dataPer)} WIB`;
});
const bannerJudul = computed(() => {
  const r = rk.value!;
  return r.ambang.perlu > 0 ? `Perlu ${r.ambang.perlu} orang lagi untuk mencapai ${r.ambang.total}% · ${sisaTeks.value}` : `Ambang ${r.ambang.total}% tercapai · ${sisaTeks.value}`;
});
const bannerTeks = computed(() => {
  const r = rk.value!;
  const bawah = r.ambang.divisiDiBawah;
  const a = `${r.angka.selesai} dari ${r.angka.diundang} orang sudah selesai.`;
  if (!bawah.length) return `${a} Semua divisi sudah mencapai batas minimal ${r.ambang.unit}%.`;
  return `${a} ${gabungNama(bawah)} masih di bawah batas minimal divisi ${r.ambang.unit}%.`;
});

// Kartu angka + cara membaca
type InfoKey = 'selesai' | 'belumSelesai' | 'sebagian' | 'belumMulai';
const info = ref<InfoKey | null>(null);
const infoIsi = computed(() => {
  const r = rk.value;
  if (!r || !info.value) return null;
  const n = r.angka;
  const M: Record<InfoKey, [string, string, string]> = {
    selesai: [
      'Tingkat selesai',
      `Orang yang sudah menjawab semua pertanyaan dan menekan Kirim, dibagi ${n.diundang} orang yang diundang. "Tidak ada yang sesuai" dihitung sudah dijawab.`,
      `Baik: ${r.ambang.total}% atau lebih. Perlu perhatian: ${r.ambang.total - 10}–${r.ambang.total - 1}%. Perlu perhatian utama: di bawah ${r.ambang.total - 10}%. Pembandingnya ambang tutup perusahaan.`,
    ],
    belumSelesai: [
      'Belum selesai',
      `Jumlah orang yang belum menekan Kirim: ${n.sebagian} sebagian ditambah ${n.belumMulai} belum mulai. Orang yang memilih tidak ikut tidak dihitung.`,
      'Netral, tanpa batas baku. Pakai untuk menentukan siapa yang diingatkan.',
    ],
    sebagian: ['Sebagian', 'Orang yang sudah menjawab sebagian pertanyaan tetapi belum menekan Kirim. Jawabannya tersimpan.', 'Netral, tanpa batas baku. Biasanya cukup satu pengingat untuk menuntaskan.'],
    belumMulai: ['Belum mulai', 'Orang yang belum menjawab satu pertanyaan pun. Bisa jadi tautannya belum sampai.', 'Netral, tanpa batas baku. Periksa kontak bila tautan belum pernah dibuka.'],
  };
  return M[info.value];
});
const toggleInfo = (k: InfoKey) => (info.value = info.value === k ? null : k);
const batas = ref(false);

// ---------------- per orang: pilihan
const pilih = reactive(new Map<string, BarisOrang>());
const bisaDipilih = computed(() => (orang.value?.baris ?? []).filter((b) => b.status !== 'complete'));
const semuaTerpilih = computed(() => bisaDipilih.value.length > 0 && bisaDipilih.value.every((b) => pilih.has(b.id)));
function togglePilih(b: BarisOrang) {
  if (pilih.has(b.id)) pilih.delete(b.id);
  else pilih.set(b.id, b);
}
function toggleSemua() {
  if (semuaTerpilih.value) bisaDipilih.value.forEach((b) => pilih.delete(b.id));
  else bisaDipilih.value.forEach((b) => pilih.set(b.id, b));
}
const pilihBelumSelesai = () => bisaDipilih.value.forEach((b) => pilih.set(b.id, b));
const terpilih = computed(() => [...pilih.values()]);

const chips = computed(() => {
  const n = rk.value?.angka;
  if (!n) return [];
  return [
    { v: '' as const, l: `Semua · ${n.diundang}` },
    { v: 'not_started' as const, l: `Belum mulai · ${n.belumMulai}` },
    { v: 'partial' as const, l: `Sebagian · ${n.sebagian}` },
    { v: 'complete' as const, l: `Selesai · ${n.selesai}` },
  ];
});
const disaring = computed(() => !!(qDebounced.value || f.divisi || f.kanal));
const pagerTeks = computed(() => {
  const o = orang.value;
  if (!o || o.total === 0) return 'Tidak ada baris';
  const a = (o.halaman - 1) * o.perHalaman + 1;
  const b = Math.min(o.total, o.halaman * o.perHalaman);
  return `Menampilkan ${a}–${b} dari ${o.total} orang${disaring.value ? ' yang cocok' : ''}`;
});
const halamanList = computed(() => {
  const o = orang.value;
  if (!o) return [];
  const n = o.jumlahHalaman;
  const c = o.halaman;
  const set = new Set([1, n, c - 1, c, c + 1].filter((x) => x >= 1 && x <= n));
  const arr = [...set].sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  arr.forEach((x, i) => {
    if (i && x - arr[i - 1] > 1) out.push('…');
    out.push(x);
  });
  return out;
});
function hapusFilter() {
  f.q = '';
  qDebounced.value = '';
  f.status = '';
  f.divisi = '';
  f.kanal = '';
  f.halaman = 1;
}

function pengingatTeks(b: BarisOrang) {
  if (b.status === 'complete') return 'Tidak perlu';
  if (b.kanal === 'account') return `Diberikan langsung · ${tglPendek(orang.value?.mulai)}`;
  const d = b.pengingatTerakhir;
  if (!d) return 'Belum dikirim';
  if (d.status === 'queued') return kapan(d.waktu, false) === 'hari ini' ? 'Belum dikirim hari ini' : 'Belum dikirim';
  if (d.status === 'email_failed') return d.jenis === 'invitation' ? `Email gagal · dicoba lagi otomatis` : `Email gagal terkirim · ${kapan(d.waktu)}`;
  if (d.kanal === 'email') return `Email terkirim · ${kapan(d.waktu)}`;
  return `Ditandai terkirim · ${kapan(d.waktu)}`;
}
function bukaTeks(b: BarisOrang) {
  if (b.kanal === 'account') return b.dibukaTerakhir ? `Masuk · ${kapan(b.dibukaTerakhir, false)}` : 'Belum pernah masuk';
  if (b.dibukaTerakhir) return `Tautan dibuka · ${kapan(b.dibukaTerakhir)}`;
  if (b.perluDicek) return `Belum pernah dibuka · ${b.kaliTerkirim}× dikirim`;
  return 'Tautan belum dibuka';
}

// ---------------- modal
const c2 = reactive({ open: false, sasaran: 'semua' as 'semua' | 'divisi' | 'terpilih', divisi: null as string | null, satu: null as BarisOrang | null, tampilan: 'kirim' as 'kirim' | 'otomatis' });
function bukaC2(sasaran: 'semua' | 'divisi' | 'terpilih', opts: { divisi?: string | null; satu?: BarisOrang } = {}) {
  c2.sasaran = sasaran;
  c2.divisi = opts.divisi ?? null;
  c2.satu = opts.satu ?? null;
  c2.tampilan = 'kirim';
  c2.open = true;
}
const c2Terpilih = computed(() => (c2.satu ? [c2.satu] : terpilih.value));
function tutupC2() {
  c2.open = false;
  if (c2.sasaran === 'terpilih' && !c2.satu) pilih.clear();
}
/** MVP-C6: tambah peserta saat pengumpulan dijadwalkan/berjalan (khusus admin perusahaan). */
const tambahOpen = ref(false);
const bisaTambah = computed(() => isAdmin.value && (g.value?.status === 'scheduled' || g.value?.status === 'running'));
const c4 = reactive({ open: false, mode: 'tutup' as 'perpanjang' | 'tutup' });
/** Keputusan A3 (31 Des 2026): perpanjang membuka jendela Ubah jadwal yang sama dengan Jadwal & akses (MVP-A4c). */
const ubahJadwal = reactive({ open: false, kondisi: null as KondisiJadwal | null });
async function bukaUbah() {
  try {
    ubahJadwal.kondisi = await get<KondisiJadwal>('/admin/jadwal/kondisi');
    ubahJadwal.open = true;
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Jadwal belum bisa dimuat. Coba lagi.', 6000);
  }
}
function sesudahUbah(r: HasilUbah) {
  toast.show(`${r.dibukaKembali ? 'Jadwal baru tersimpan, pengumpulan dibuka kembali.' : 'Jadwal baru tersimpan.'} ${pesanUbah(r)}`, 8000);
  refresh();
}

// Antrean WhatsApp (dari kartu pengingat)
const antreanOpen = ref(false);
const antreanQ = useQuery({
  queryKey: ['pemantauan', 'antrean'],
  queryFn: () => get<Antrean>('/admin/pemantauan/antrean-wa'),
  enabled: antreanOpen,
});

// Email otomatis (toggle cepat)
const hariNama = (days: number[]) => {
  const N = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
  const s = [...new Set(days.map((d) => (d === 0 ? 7 : d)))].sort();
  if (s.join() === '1,2,3,4,5') return 'Senin–Jumat';
  if (s.length === 7) return 'Setiap hari';
  return s.map((d) => N[d]).join(', ');
};
// Kartu "Pengingat hari ini": hitungan dari sumber yang sama dengan modal Ingatkan.
const waAdaHitungan = computed(() => {
  const a = rk.value?.antreanWa;
  return !!a && a.total > 0 && (a.hariPengingat || a.ditandai > 0);
});
const waKartuTeks = computed(() => {
  const a = rk.value?.antreanWa;
  if (!a) return '';
  if (!a.total) return 'Tidak ada orang WhatsApp yang belum selesai.';
  const antre = a.belum ? `${a.belum} orang masih di antrean, belum dikirim.` : '';
  if (!a.hariPengingat && !a.ditandai) {
    const libur = a.akhirPekan ? 'Tidak ada pengingat di akhir pekan' : 'Hari ini bukan hari pengingat';
    const akhir = a.pengingatTerakhir ? ` · pengingat terakhir ${hariTglPendek(a.pengingatTerakhir)}` : '';
    return `${libur}${akhir}.${antre ? ` ${antre}` : ''}`;
  }
  const sisa = a.belumAntre ? ` ${a.belumAntre} orang belum masuk antrean; tekan Ingatkan untuk menambahkan.` : '';
  return `Dikirim manual dari WhatsApp Anda. ${antre || (a.belumAntre ? '' : 'Semua sudah ditandai.')}${sisa}`.trim();
});
const otoLabel = computed(() => (rk.value ? `Email otomatis ${hariNama(rk.value.otomatis.hari)} ${rk.value.otomatis.jam.replace(':', '.')} WIB` : ''));
const otoTeks = computed(() => {
  const o = rk.value?.otomatis;
  if (!o) return '';
  if (!o.aktif) return 'Nonaktif. Email hanya terkirim saat Anda menekan Ingatkan.';
  const last = o.terakhir ? `${kapan(o.terakhir.waktu).replace(/^hari ini/, 'Hari ini')}: ${o.terakhir.email} email terkirim. ` : '';
  const next = o.berikutnya
    ? `Berikutnya ${hariTglPendek(o.berikutnya)} ${jam(o.berikutnya)}, hanya ke yang belum selesai.`
    : ditutup.value
      ? 'Pengumpulan sudah ditutup.'
      : 'Tidak ada pengiriman berikutnya sebelum pengumpulan ditutup.';
  return `Aktif. ${last}${next}`;
});
const otoProses = ref(false);
async function toggleOtomatis(e: Event) {
  const on = (e.target as HTMLInputElement).checked;
  otoProses.value = true;
  try {
    await put('/admin/pemantauan/pengingat-otomatis', { aktif: on });
    toast.show(on ? 'Email otomatis diaktifkan. Tercatat di riwayat perubahan.' : 'Email otomatis dinonaktifkan. Tercatat di riwayat perubahan.');
    await refresh();
  } catch (err) {
    (e.target as HTMLInputElement).checked = !on;
    toast.show(err instanceof ApiError ? err.message : 'Pengaturan belum tersimpan. Coba lagi.');
  } finally {
    otoProses.value = false;
  }
}

// Alat uji lokal
const devProses = ref('');
async function jalankanCron(jenis: 'pengingat' | 'gambar-harian') {
  devProses.value = jenis;
  try {
    const r = await post<{ gelombang: { email?: number; whatsapp?: number; akunDilewati?: number; undangan?: number; selesai?: number }[] }>('/admin/pemantauan/dev/jalankan-cron', { jenis });
    const x = r.gelombang[0];
    toast.show(
      jenis === 'pengingat'
        ? x
          ? `Pengingat otomatis dijalankan: ${x.email ?? 0} email, ${x.whatsapp ?? 0} WhatsApp ke antrean, ${x.akunDilewati ?? 0} akun dilewati, ${x.undangan ?? 0} undangan.`
          : 'Tidak ada gelombang berjalan.'
        : x
          ? `Gambar keadaan harian disimpan (${x.selesai} selesai).`
          : 'Tidak ada gelombang yang perlu digambar.',
      8000,
    );
    await refresh();
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Belum bisa dijalankan.');
  } finally {
    devProses.value = '';
  }
}

const grafikItems = computed(() => (rk.value?.harian ?? []).map((h) => ({ hari: h.hari, persen: h.persen, akhirPekan: h.akhirPekan, sorot: h.hariIni })));
const grafikAria = computed(() => {
  const r = rk.value;
  if (!r) return '';
  const parts = r.harian.map((h) => `${tglPendek(`${h.hari}T12:00:00+07:00`)} ${angka1(h.persen)}%`);
  return `Progres selesai: ${parts.join(', ')}. Ambang ${r.ambang.total}% ${r.ambang.perlu ? 'belum' : 'sudah'} tercapai.`;
});
</script>

<template>
  <AppShell :breadcrumb="isAdmin ? [{ label: 'Beranda', to: '/admin' }, { label: 'Pemantauan' }] : [{ label: 'Pemantauan' }]">
    <!-- Memuat / gagal -->
    <LoadState v-if="rkQ.isPending.value" loading />
    <div v-else-if="rkQ.isError.value || !rk" class="card flex flex-col items-start gap-2" role="alert">
      <span class="b2s flex items-center gap-2"
        ><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>Data pemantauan belum bisa dimuat</span
      >
      <span class="b2">{{ (rkQ.error.value as Error | null)?.message ?? '' }} Jawaban responden tetap aman. Periksa koneksi Anda, lalu coba lagi.</span>
      <button class="btn btn-secondary btn-sm" type="button" @click="rkQ.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </div>

    <!-- Sebelum pengumpulan dimulai -->
    <template v-else-if="!berjalan && !ditutup">
      <h1 class="h1">Pemantauan pengumpulan</h1>
      <div class="card flex flex-col gap-2">
        <span class="b2s">Pengumpulan belum dimulai</span>
        <!-- Draf (mis. ukur ulang E15): tanggal sudah tersimpan, tetapi peserta dan undangan baru ditetapkan saat dijadwalkan di Tinjau & jadwalkan. -->
        <span v-if="g?.mulai && g.status === 'draft'" class="b2 tnum"
          >Tanggal dibuka tersimpan: {{ tglPanjang(g.mulai) }} pukul {{ jam(g.mulai) }} WIB. Undangan belum dijadwalkan. Atur cara masuk dan undangan di Jadwal &amp; akses, lalu jadwalkan di
          Tinjau &amp; jadwalkan. Kelengkapan tampil di sini setelah survei dibuka.</span
        >
        <span v-else-if="g?.mulai" class="b2 tnum"
          >Undangan akan terkirim otomatis saat survei dibuka, {{ tglPanjang(g.mulai) }} pukul {{ jam(g.mulai) }} WIB<template v-if="rk.angka.diundang">, ke {{ rk.angka.diundang }} orang</template>. Kelengkapan tampil di
          sini setelah itu.</span
        >
        <span v-else class="b2">Jadwal pengumpulan belum disimpan. Kelengkapan tampil di sini setelah pengumpulan dimulai.</span>
        <div class="flex flex-wrap gap-2">
          <RouterLink v-if="isAdmin" class="btn btn-secondary btn-sm" to="/admin/jadwal">Periksa jadwal &amp; akses</RouterLink>
          <button v-if="bisaTambah" class="btn btn-secondary btn-sm" type="button" @click="tambahOpen = true"><i class="ri-user-add-line" aria-hidden="true"></i>Tambah peserta</button>
        </div>
        <p v-if="bisaTambah" class="b3 muted m-0">Data pegawai terkunci setelah jadwal disimpan. Orang yang terlewat bisa ditambahkan di sini.</p>
      </div>
    </template>

    <template v-else>
      <!-- 0. Judul + status -->
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex flex-col gap-1" style="min-width: 0">
          <h1 class="h1">Pemantauan pengumpulan</h1>
          <p class="b2 muted m-0 tnum">{{ subJudul }}</p>
        </div>
        <div v-if="isAdmin && (berjalan || ditutup)" class="flex flex-wrap gap-2">
          <button class="btn btn-secondary" type="button" @click="bukaUbah"><i class="ri-calendar-line" aria-hidden="true"></i>Ubah jadwal</button>
          <button v-if="berjalan" class="btn btn-secondary" type="button" @click="(c4.mode = 'tutup'), (c4.open = true)"><i class="ri-lock-line" aria-hidden="true"></i>Tutup pengumpulan</button>
        </div>
        <div v-if="bisaUnduh" class="flex flex-wrap gap-2"><UnduhDataMentah /></div>
      </div>

      <!-- 1. Banner tindakan -->
      <section v-if="berjalan" class="card flex flex-wrap items-center justify-between gap-6" style="padding: 24px" aria-labelledby="judul-tindakan">
        <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
          <h2 id="judul-tindakan" class="h2 tnum">{{ bannerJudul }}</h2>
          <p class="b2 m-0 tnum">{{ bannerTeks }}</p>
          <p class="b3 muted m-0 flex items-center gap-1"><i class="ri-pie-chart-2-line" aria-hidden="true" style="font-size: 16px"></i>{{ rk.kesiapan }}</p>
        </div>
        <button v-if="isAdmin && rk.angka.belumSelesai > 0" class="btn btn-primary" type="button" @click="bukaC2('semua')">
          <i class="ri-send-plane-line" aria-hidden="true"></i>Ingatkan {{ rk.angka.belumSelesai }} orang yang belum selesai
        </button>
      </section>
      <section v-else class="card flex flex-col gap-2" style="padding: 24px" aria-labelledby="judul-ditutup">
        <h2 id="judul-ditutup" class="h2">{{ rk.ambang.perlu || rk.ambang.divisiDiBawah.length ? 'Pengumpulan ditutup dengan catatan' : 'Pengumpulan ditutup · ambang tercapai' }}</h2>
        <p class="b2 m-0 tnum">
          {{ rk.angka.selesai }} dari {{ rk.angka.diundang }} orang selesai ({{ angka1(rk.angka.persen) }}%)<template v-if="rk.ambang.perlu">, di bawah ambang {{ rk.ambang.total }}%</template>.
          <template v-if="rk.gelombang.catatanTutup">Alasan tercatat untuk laporan: "{{ rk.gelombang.catatanTutup }}"{{ /[.!?]$/.test(rk.gelombang.catatanTutup.trim()) ? '' : '.' }}</template> Tim analis sudah diberi tahu.
        </p>
        <p class="b3 muted m-0">{{ rk.kesiapan }}</p>
      </section>

      <!-- 2. Kartu angka -->
      <section aria-label="Ringkasan kelengkapan" class="flex flex-col gap-3">
        <div class="kpi-row">
          <div class="kpi flex flex-col gap-2" :class="KPI_TINGKAT[rk.ambang.tingkat]" style="min-width: 0">
            <span class="b2s">Tingkat selesai</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ angka1(rk.angka.persen) }}%</span>
              <span class="pill" :class="PILL_TINGKAT[rk.ambang.tingkat]"><i :class="IKON_TINGKAT[rk.ambang.tingkat]" aria-hidden="true"></i>{{ LABEL_TINGKAT[rk.ambang.tingkat] }}</span>
            </div>
            <p class="b2 m-0 tnum">{{ rk.angka.selesai }} dari {{ rk.angka.diundang }} orang yang diundang sudah selesai; ambang {{ rk.ambang.total }}%.</p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'selesai'" aria-controls="panel-cara-membaca" @click="toggleInfo('selesai')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Belum selesai</span>
            <span class="h1 tnum">{{ rk.angka.belumSelesai }} orang</span>
            <p class="b2 m-0">{{ berjalan ? 'Masih bisa diingatkan sampai pengumpulan ditutup.' : 'Pengumpulan sudah ditutup.' }}</p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'belumSelesai'" aria-controls="panel-cara-membaca" @click="toggleInfo('belumSelesai')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Sebagian</span>
            <span class="h1 tnum">{{ rk.angka.sebagian }} orang</span>
            <p class="b2 m-0">Sudah mulai menjawab, tetapi belum menekan Kirim.</p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'sebagian'" aria-controls="panel-cara-membaca" @click="toggleInfo('sebagian')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Belum mulai</span>
            <span class="h1 tnum">{{ rk.angka.belumMulai }} orang</span>
            <p class="b2 m-0">Belum menjawab satu pertanyaan pun.</p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'belumMulai'" aria-controls="panel-cara-membaca" @click="toggleInfo('belumMulai')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
        </div>
        <div v-if="infoIsi" id="panel-cara-membaca" class="card flex flex-col gap-4" role="region" aria-label="Cara membaca angka">
          <div class="flex items-center justify-between gap-3">
            <h2 class="h3 flex items-center gap-2"><i class="ri-information-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Cara membaca: {{ infoIsi[0] }}</h2>
            <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Tutup penjelasan" style="min-height: 44px; width: 44px" @click="info = null"><i class="ri-close-line" aria-hidden="true"></i></button>
          </div>
          <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
            <div class="section flex flex-col gap-1"><span class="b2s">Apa yang diukur</span><span class="b2">{{ infoIsi[1] }}</span></div>
            <div class="section flex flex-col gap-1"><span class="b2s">Batas kategori</span><span class="b2">{{ infoIsi[2] }}</span></div>
            <div class="section flex flex-col gap-1">
              <span class="b2s">Bukan ukuran kinerja</span><span class="b2">Angka ini hanya menunjukkan seberapa lengkap data terkumpul, bukan penilaian pegawai atau unit.</span>
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="b3 muted tnum m-0">
            Tidak ikut: {{ rk.angka.tidakIkut }} · nama tidak ditampilkan. Penyebut {{ rk.angka.diundang }} = {{ rk.angka.pegawai }} pegawai − {{ rk.angka.dikeluarkan }} dikeluarkan −
            {{ rk.angka.tidakIkut }} tidak ikut.
          </p>
          <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="batas" aria-controls="tabel-batas" @click="batas = !batas">
            <i :class="batas ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>Batas kategori warna
          </button>
        </div>
        <div v-if="batas" id="tabel-batas" class="card flex flex-col gap-2">
          <div class="table-scroll">
            <table class="t">
              <thead>
                <tr><th scope="col" style="width: 28%">Angka</th><th scope="col">Baik (hijau)</th><th scope="col">Perlu perhatian (kuning)</th><th scope="col">Perlu perhatian utama (merah muda)</th></tr>
              </thead>
              <tbody>
                <tr><th scope="row" class="b2">Tingkat selesai total</th><td>{{ rk.ambang.total }}% atau lebih</td><td>{{ rk.ambang.total - 10 }}–{{ rk.ambang.total - 1 }}%</td><td>Di bawah {{ rk.ambang.total - 10 }}%</td></tr>
                <tr><th scope="row" class="b2">% selesai per divisi</th><td>{{ rk.ambang.unit }}% atau lebih</td><td>{{ rk.ambang.unit - 10 }}–{{ rk.ambang.unit - 1 }}%</td><td>Di bawah {{ rk.ambang.unit - 10 }}%</td></tr>
                <tr><th scope="row" class="b2">Belum selesai, sebagian, belum mulai</th><td>Netral, tanpa batas baku</td><td></td><td></td></tr>
              </tbody>
            </table>
          </div>
          <p class="b3 muted m-0">
            Baik bila mencapai ambang, perlu perhatian bila kurang hingga 10 poin, perlu perhatian utama bila kurang lebih dari 10 poin. Ambang {{ rk.ambang.total }}% total dan {{ rk.ambang.unit }}% per divisi.
          </p>
        </div>
        <div v-if="rk.alasanTidakIkut" class="card flex flex-col gap-3" role="region" aria-labelledby="judul-alasan">
          <div class="flex flex-col gap-1">
            <h3 id="judul-alasan" class="h3">Alasan tidak ikut</h3>
            <p class="b3 muted m-0 flex items-center gap-1">
              <i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>Hanya untuk tim analis. Tanpa nama dan tanpa waktu; admin hanya melihat jumlahnya. Di laporan, rangkum dan parafrasekan.
            </p>
          </div>
          <p v-if="!rk.alasanTidakIkut.total" class="b2 muted m-0">Belum ada yang memilih tidak ikut.</p>
          <p v-else-if="rk.alasanTidakIkut.ditahan || !rk.alasanTidakIkut.perKategori" class="b2 m-0">
            {{ rk.alasanTidakIkut.total }} orang memilih tidak ikut. Rincian alasan tampil setelah pengumpulan ditutup, bila minimal {{ rk.alasanTidakIkut.minimal }} orang memilih tidak ikut, agar tidak bisa dikaitkan dengan nama di daftar.
          </p>
          <template v-else>
            <ul class="flex flex-col gap-1 m-0 p-0" style="list-style: none">
              <li class="b2 tnum">Masa kerja terlalu singkat: {{ rk.alasanTidakIkut.perKategori.masa_kerja_singkat }} orang</li>
              <li class="b2 tnum">Sedang cuti panjang dalam 6 bulan terakhir: {{ rk.alasanTidakIkut.perKategori.cuti_panjang }} orang</li>
              <li class="b2 tnum">Lainnya: {{ rk.alasanTidakIkut.perKategori.lainnya }} orang</li>
            </ul>
            <details v-if="rk.alasanTidakIkut.isian.length" class="section">
              <summary class="b2s" style="cursor: pointer; min-height: 32px">Isian responden ({{ rk.alasanTidakIkut.isian.length }})</summary>
              <ul class="flex flex-col gap-2 m-0" style="padding: 8px 0 0 20px">
                <li v-for="(a, i) in rk.alasanTidakIkut.isian" :key="i" class="b2">
                  <span class="b3 muted">{{ a.kategori === 'masa_kerja_singkat' ? 'Masa kerja' : 'Lainnya' }}:</span> {{ a.isi }}
                </li>
              </ul>
            </details>
          </template>
        </div>
      </section>

      <!-- 3. Per orang -->
      <section class="card flex flex-col gap-4" aria-labelledby="judul-orang">
        <div class="flex flex-col gap-1">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="judul-orang" class="h2">Per orang</h2>
            <button v-if="bisaTambah" class="btn btn-secondary btn-sm" type="button" @click="tambahOpen = true"><i class="ri-user-add-line" aria-hidden="true"></i>Tambah peserta</button>
          </div>
          <p class="b3 muted m-0 flex items-center gap-1"><i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>Hanya status kelengkapan. Isi jawaban tidak pernah ditampilkan ke admin.</p>
          <CaraMembaca
            judul="Per orang"
            :isi="[
              ['Apa yang ditampilkan', 'Status kelengkapan tiap orang yang diundang: Selesai, Sebagian (sudah menjawab sebagian, belum menekan Kirim), atau Belum mulai, beserta cara masuknya.'],
              ['Tanpa warna kategori', 'Status ini netral. Pakai filter untuk memilih siapa yang perlu diingatkan.'],
              ['Yang tidak tampil', 'Isi jawaban tidak pernah ditampilkan. Orang yang memilih tidak ikut tidak muncul di daftar ini.'],
            ]"
          />
        </div>
        <div class="flex flex-wrap items-end gap-3">
          <div style="flex: 2 1 220px; min-width: 0">
            <label class="label" for="cari-nama">Cari nama atau ID</label>
            <div class="relative">
              <i class="ri-search-line" aria-hidden="true" style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); font-size: 16px; color: var(--text-black-secondary)"></i>
              <input id="cari-nama" v-model="f.q" class="field" type="search" placeholder="Cari nama atau ID pegawai" style="padding-left: 36px" />
            </div>
          </div>
          <div style="flex: 1 1 160px; min-width: 0">
            <label class="label" for="f-divisi">Divisi</label>
            <select id="f-divisi" v-model="f.divisi" class="field">
              <option value="">Semua divisi</option>
              <option v-for="d in rk.perDivisi.filter((x) => x.id)" :key="d.id!" :value="d.id">{{ d.nama }}</option>
            </select>
          </div>
          <div style="flex: 1 1 160px; min-width: 0">
            <label class="label" for="f-cara">Cara masuk</label>
            <select id="f-cara" v-model="f.kanal" class="field">
              <option value="">Semua cara masuk</option>
              <option value="email">Email</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="account">Akun</option>
            </select>
          </div>
        </div>
        <div role="group" aria-label="Filter status" class="flex flex-wrap gap-2">
          <button
            v-for="c in chips"
            :key="c.v"
            type="button"
            class="btn btn-sm tnum"
            :class="f.status === c.v ? 'btn-primary' : 'btn-secondary'"
            style="min-height: 44px"
            :aria-pressed="f.status === c.v"
            @click="f.status = c.v"
          >
            {{ c.l }}
          </button>
        </div>
        <div v-if="rk.perluDicek.length && berjalan" class="info flex flex-wrap items-center justify-between gap-3" role="note">
          <span class="flex items-center gap-2"
            ><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i
            ><span class="tnum"
              ><span class="b2s">Perlu dicek:</span> tautan {{ rk.perluDicek[0].nama }} belum pernah dibuka sejak {{ tglPendek(rk.perluDicek[0].sejak) }}, walau sudah
              {{ rk.perluDicek[0].kali }} kali ditandai terkirim.<template v-if="rk.perluDicek.length > 1"> Ada {{ rk.perluDicek.length - 1 }} orang lain dengan keadaan serupa.</template></span
            ></span
          >
          <RouterLink v-if="isAdmin" class="link b2" :to="`/admin/pemantauan/orang/${rk.perluDicek[0].id}`">Periksa kontak</RouterLink>
        </div>
        <div v-if="isAdmin && berjalan" class="flex flex-wrap items-center justify-between gap-3">
          <span class="b2 muted">Centang orang untuk mengingatkan mereka saja.</span>
          <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px; height: auto; max-width: 100%; white-space: normal; text-align: left" @click="pilihBelumSelesai">
            <i class="ri-checkbox-multiple-line" aria-hidden="true"></i>Pilih yang belum selesai di halaman ini
          </button>
        </div>
        <div
          v-if="pilih.size && isAdmin && berjalan"
          class="section flex flex-wrap items-center justify-between gap-3"
          role="region"
          aria-label="Aksi untuk orang terpilih"
          style="background: var(--action-soft); border-color: var(--action-soft-line)"
        >
          <span class="b2s tnum" role="status">{{ pilih.size }} orang terpilih</span>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="pilih.clear()">Batal pilih</button>
            <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="bukaC2('terpilih')">
              <i class="ri-send-plane-line" aria-hidden="true"></i>Kirim ke {{ pilih.size }} orang terpilih
            </button>
          </div>
        </div>

        <LoadState v-if="orangQ.isPending.value" loading />
        <LoadState v-else-if="orangQ.isError.value" :error="(orangQ.error.value as Error)?.message" @retry="orangQ.refetch()" />
        <template v-else-if="orang">
          <div v-if="orang.disembunyikan" class="section flex items-start gap-2" role="note">
            <i class="ri-eye-off-line" aria-hidden="true" style="font-size: 20px"></i>
            <span class="b2">{{ orang.disembunyikan }} peserta tidak ditampilkan. Mereka mengisi sebelum HR manager ditambahkan dan belum atau tidak menyetujui HR manager melihat datanya.</span>
          </div>
          <div v-if="orang.baris.length" class="table-scroll" :style="{ opacity: orangQ.isFetching.value && orangQ.isPlaceholderData.value ? 0.6 : 1 }">
            <table class="t" style="min-width: 1060px">
              <thead>
                <tr>
                  <th v-if="isAdmin && berjalan" scope="col" style="width: 4%">
                    <input type="checkbox" class="check" aria-label="Pilih semua baris yang belum selesai di halaman ini" :checked="semuaTerpilih" @change="toggleSemua" />
                  </th>
                  <th scope="col" style="width: 20%">Nama</th>
                  <th scope="col" style="width: 18%">Divisi · cabang</th>
                  <th scope="col" style="width: 11%">Cara masuk</th>
                  <th scope="col" style="width: 14%">Status</th>
                  <th scope="col">Pengingat terakhir</th>
                  <th v-if="isAdmin" scope="col" style="width: 12%">Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="b in orang.baris" :key="b.id">
                  <td v-if="isAdmin && berjalan">
                    <input v-if="b.status !== 'complete'" type="checkbox" class="check" :checked="pilih.has(b.id)" :aria-label="`Pilih ${b.nama}`" @change="togglePilih(b)" />
                  </td>
                  <th scope="row" style="font-weight: 400">
                    <div class="flex flex-col">
                      <span class="b2s flex flex-wrap items-center gap-2"
                        >{{ b.nama }}<span v-if="b.susulan" class="pill pill-info" :title="`Ditambahkan sebagai peserta susulan, ${tglPanjang(b.susulan)}`">Susulan · {{ tglPendek(b.susulan) }}</span></span
                      ><span class="b3 muted">{{ b.kode }} · {{ b.posisi }}</span>
                    </div>
                  </th>
                  <td>
                    <div class="flex flex-col"><span>{{ b.divisi }}</span><span class="b3 muted">{{ [b.departemen, b.cabang].filter(Boolean).join(' · ') }}</span></div>
                  </td>
                  <td>
                    <span class="inline-flex items-center gap-1"><i :class="KANAL[b.kanal].ikon" aria-hidden="true" style="font-size: 16px; color: var(--text-black-secondary)"></i>{{ KANAL[b.kanal].label }}</span>
                  </td>
                  <td><span class="pill tnum" :class="pillStatus(b.status)">{{ labelStatus(b, orang.langkahTotal) }}</span></td>
                  <td>
                    <div class="flex flex-col">
                      <span class="b3 tnum">{{ pengingatTeks(b) }}</span>
                      <span v-if="b.perluDicek" class="b3s inline-flex items-center gap-1 tnum" style="color: var(--status-warn-text)"
                        ><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 16px"></i>{{ bukaTeks(b) }}</span
                      >
                      <span v-else class="b3 muted tnum">{{ bukaTeks(b) }}</span>
                    </div>
                  </td>
                  <td v-if="isAdmin">
                    <div class="flex items-center gap-1">
                      <button
                        v-if="b.status !== 'complete' && berjalan"
                        class="btn btn-ghost btn-icon btn-sm"
                        type="button"
                        style="min-height: 44px; width: 44px"
                        :aria-label="`Ingatkan ${b.nama}`"
                        @click="bukaC2('terpilih', { satu: b })"
                      >
                        <i class="ri-send-plane-line" aria-hidden="true"></i>
                      </button>
                      <RouterLink class="btn btn-ghost btn-sm" style="min-height: 44px" :to="`/admin/pemantauan/orang/${b.id}`">Detail</RouterLink>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="section flex flex-col items-center gap-2 text-center" role="status" style="padding: 24px">
            <span class="b2s">Tidak ada orang yang cocok</span>
            <button class="btn btn-secondary btn-sm" type="button" @click="hapusFilter">Hapus semua filter</button>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="b2 muted tnum">{{ pagerTeks }}</span>
            <nav v-if="orang.jumlahHalaman > 1" aria-label="Halaman tabel" class="flex items-center gap-1">
              <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Halaman sebelumnya" style="min-height: 44px; width: 44px" :disabled="f.halaman <= 1" @click="f.halaman--">
                <i class="ri-arrow-left-s-line" aria-hidden="true"></i>
              </button>
              <template v-for="(p, i) in halamanList" :key="i">
                <span v-if="p === '…'" class="b2 muted" style="padding: 0 4px">…</span>
                <button
                  v-else
                  class="btn btn-sm tnum"
                  :class="p === f.halaman ? 'btn-primary' : 'btn-ghost'"
                  type="button"
                  style="min-height: 44px; min-width: 44px"
                  :aria-current="p === f.halaman ? 'page' : undefined"
                  @click="f.halaman = p"
                >
                  {{ p }}
                </button>
              </template>
              <button
                class="btn btn-ghost btn-icon btn-sm"
                type="button"
                aria-label="Halaman berikutnya"
                style="min-height: 44px; width: 44px"
                :disabled="f.halaman >= orang.jumlahHalaman"
                @click="f.halaman++"
              >
                <i class="ri-arrow-right-s-line" aria-hidden="true"></i>
              </button>
            </nav>
          </div>
        </template>
        <p class="b3 muted m-0">
          "Tautan dibuka" dicatat saat tautan pribadi dibuka di server, tanpa pelacak di pesan. Status WhatsApp berasal dari tanda "sudah dikirim" yang
          {{ isAdmin ? 'Anda beri' : 'diberikan admin perusahaan' }}, karena sistem tidak bisa membaca WhatsApp.
        </p>
      </section>

      <!-- 4. Per divisi -->
      <section class="card flex flex-col gap-4" aria-labelledby="judul-unit">
        <div class="flex flex-col gap-1">
          <h2 id="judul-unit" class="h2">Per divisi</h2>
          <p class="b2 muted m-0 tnum">
            {{
              rk.ambang.divisiDiBawah.length
                ? `${rk.ambang.divisiDiBawah.length} dari ${rk.perDivisi.length} divisi di bawah batas minimal ${rk.ambang.unit}%.`
                : `Semua divisi sudah mencapai batas minimal ${rk.ambang.unit}%.`
            }}
          </p>
          <CaraMembaca
            judul="Per divisi"
            :isi="[
              ['Apa yang diukur', 'Persentase orang yang sudah selesai di tiap divisi, dibanding orang yang diundang di divisi itu.'],
              ['Batas warna', `Baik: ${rk.ambang.unit}% atau lebih. Perlu perhatian: ${rk.ambang.unit - 10}–${rk.ambang.unit - 1}%. Perlu perhatian utama: di bawah ${rk.ambang.unit - 10}%. Selalu ditulis dengan label.`],
              ['Divisi kecil', 'Divisi dengan kurang dari 5 orang digabung menjadi Lainnya agar tidak bisa ditebak siapa yang sudah mengisi.'],
              ['Bukan ukuran kinerja', 'Angka ini hanya kelengkapan data, bukan penilaian divisi atau pimpinannya.'],
            ]"
          />
        </div>
        <div class="table-scroll">
          <table class="t t-unit" style="min-width: 1000px">
            <thead>
              <tr>
                <th scope="col" style="width: 15%">Divisi</th>
                <th scope="col" style="width: 13%">Kepala divisi</th>
                <th scope="col" class="num" style="width: 7%">Diundang</th>
                <th scope="col" class="num" style="width: 7%">Selesai</th>
                <th scope="col" class="num" style="width: 8%">Sebagian</th>
                <th scope="col" class="num" style="width: 8%">Belum mulai</th>
                <th scope="col" style="width: 15%">% selesai</th>
                <th scope="col">Terhadap {{ rk.ambang.unit }}%</th>
                <th v-if="isAdmin && berjalan" scope="col">Aksi</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in rk.perDivisi" :key="d.nama">
                <th scope="row" class="b2">{{ d.nama }}<span v-if="d.digabung" class="b3 muted"> (unit &lt; 5 orang)</span></th>
                <td>{{ d.kepala ?? '—' }}</td>
                <td class="num">{{ d.diundang }}</td>
                <td class="num">{{ d.selesai }}</td>
                <td class="num">{{ d.sebagian }}</td>
                <td class="num">{{ d.belumMulai }}</td>
                <td>
                  <div class="flex items-center gap-2">
                    <div class="bar" style="flex: 1; min-width: 56px"><span :style="{ width: `${d.persen}%` }"></span></div>
                    <span class="b2s tnum" style="min-width: 44px; text-align: right">{{ d.persen }}%</span>
                  </div>
                </td>
                <td><span class="pill" :class="d.tercapai ? 'pill-good' : PILL_TINGKAT[d.tingkat]">{{ d.tercapai ? 'Tercapai' : `Perlu ${d.perlu} lagi` }}</span></td>
                <td v-if="isAdmin && berjalan">
                  <button v-if="d.id && d.belumSelesai > 0" class="btn btn-secondary btn-sm tnum" type="button" style="min-height: 44px" @click="bukaC2('divisi', { divisi: d.id })">
                    Siapkan pengingat ({{ d.belumSelesai }})
                  </button>
                  <span v-else-if="!d.belumSelesai" class="b3 muted">Semua selesai</span>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" class="b2s" style="border-top: 1px solid var(--line-grey); padding: 12px 8px">Total</th>
                <td style="border-top: 1px solid var(--line-grey)"></td>
                <td class="num b2s" style="border-top: 1px solid var(--line-grey); padding: 12px 8px">{{ rk.angka.diundang }}</td>
                <td class="num b2s" style="border-top: 1px solid var(--line-grey); padding: 12px 8px">{{ rk.angka.selesai }}</td>
                <td class="num b2s" style="border-top: 1px solid var(--line-grey); padding: 12px 8px">{{ rk.angka.sebagian }}</td>
                <td class="num b2s" style="border-top: 1px solid var(--line-grey); padding: 12px 8px">{{ rk.angka.belumMulai }}</td>
                <td style="border-top: 1px solid var(--line-grey); padding: 12px 8px">
                  <div class="flex items-center gap-2">
                    <div class="bar" style="flex: 1; min-width: 56px"><span :style="{ width: `${rk.angka.persen}%` }"></span></div>
                    <span class="b2s tnum" style="min-width: 44px; text-align: right">{{ angka1(rk.angka.persen) }}%</span>
                  </div>
                </td>
                <td style="border-top: 1px solid var(--line-grey); padding: 12px 8px">
                  <span class="pill" :class="rk.ambang.perlu ? PILL_TINGKAT[rk.ambang.tingkat] : 'pill-good'">{{ rk.ambang.perlu ? `Perlu ${rk.ambang.perlu} lagi` : 'Tercapai' }}</span>
                </td>
                <td v-if="isAdmin && berjalan" class="b3 muted" style="border-top: 1px solid var(--line-grey); padding: 12px 8px">Ambang total {{ rk.ambang.total }}%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <!-- 5. Progres harian + pengingat hari ini -->
      <div class="flex flex-wrap items-stretch gap-6">
        <section class="card flex flex-col gap-4" style="flex: 3 1 520px; min-width: 0" aria-labelledby="judul-progres">
          <div class="flex flex-col gap-1">
            <h2 id="judul-progres" class="h2">Progres harian</h2>
            <p class="b2 muted m-0">Persentase orang yang sudah selesai, dijumlah sampai akhir tiap hari.</p>
            <CaraMembaca
              judul="Progres harian"
              :isi="[
                ['Apa yang ditampilkan', 'Tiap batang = persentase orang yang sudah selesai sampai akhir hari itu. Batang hari ini diperbarui terus.'],
                ['Garis ambang', `Garis putus-putus = ambang tutup ${rk.ambang.total}%. Batang yang melewatinya berarti ambang tercapai pada hari itu.`],
                ['Akhir pekan', 'Batang akhir pekan diberi warna lebih muda; biasanya pengisian melambat.'],
              ]"
            />
          </div>
          <GrafikHarian v-if="grafikItems.length" :items="grafikItems" :ambang="rk.ambang.total" :ambang-label="`Ambang ${rk.ambang.total}%`" :keterangan="grafikAria" />
          <p v-else class="b2 muted m-0">Belum ada progres harian.</p>
          <div class="flex flex-wrap gap-4 b3 muted">
            <span class="inline-flex items-center gap-2"><span aria-hidden="true" style="width: 12px; height: 12px; border-radius: 2px; background: var(--bg-primary)"></span>Hari kerja</span>
            <span class="inline-flex items-center gap-2"
              ><span aria-hidden="true" style="width: 12px; height: 12px; border-radius: 2px; background: var(--action-soft-line)"></span>Akhir pekan, tanpa pengingat</span
            >
          </div>
        </section>
        <section v-if="berjalan" class="card flex flex-col gap-4" style="flex: 2 1 340px; min-width: 0" aria-labelledby="judul-pengingat">
          <h2 id="judul-pengingat" class="h2">Pengingat hari ini</h2>
          <div class="section flex flex-col gap-2">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <span class="b2s inline-flex items-center gap-2"><i class="ri-whatsapp-line" aria-hidden="true" style="font-size: 20px"></i>Antrean WhatsApp hari ini</span>
              <span v-if="waAdaHitungan" class="b2s tnum">{{ rk.antreanWa.ditandai }} dari {{ rk.antreanWa.total }} ditandai terkirim</span>
            </div>
            <div v-if="waAdaHitungan" class="bar" role="img" :aria-label="`${rk.antreanWa.ditandai} dari ${rk.antreanWa.total} ditandai terkirim`">
              <span :style="{ width: `${rk.antreanWa.total ? Math.round((rk.antreanWa.ditandai * 100) / rk.antreanWa.total) : 0}%` }"></span>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="b3 muted tnum">{{ waKartuTeks }}</span>
              <button v-if="isAdmin && rk.antreanWa.belum" class="btn btn-secondary btn-sm tnum" type="button" style="min-height: 44px" @click="antreanOpen = true">
                Lanjutkan antrean ({{ rk.antreanWa.belum }})
              </button>
            </div>
          </div>
          <div class="flex flex-col gap-2">
            <div class="flex items-center gap-3">
              <input id="auto-email" type="checkbox" class="toggle" :checked="rk.otomatis.aktif" :disabled="!isAdmin || otoProses" @change="toggleOtomatis" />
              <label for="auto-email" class="b2s">{{ otoLabel }}</label>
            </div>
            <p class="b3 muted tnum m-0">{{ otoTeks }}</p>
            <button
              v-if="isAdmin"
              class="btn btn-ghost btn-sm self-start"
              type="button"
              style="min-height: 44px; padding-left: 0"
              @click="(c2.sasaran = 'semua'), (c2.satu = null), (c2.tampilan = 'otomatis'), (c2.open = true)"
            >
              <i class="ri-alarm-line" aria-hidden="true"></i>Atur jam dan hari
            </button>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="b2 inline-flex items-center gap-2"
              ><i class="ri-key-2-line" aria-hidden="true" style="font-size: 20px"></i
              ><span><span class="b2s tnum">{{ rk.kanalBelumSelesai.akun }} pemilik akun</span> · berikan langsung ke orangnya</span></span
            >
            <button v-if="isAdmin && rk.kanalBelumSelesai.akun" class="link b2" type="button" style="background: none; border: 0; cursor: pointer; min-height: 44px" @click="bukaC2('semua')">
              Lihat daftar
            </button>
          </div>
        </section>
      </div>

      <!-- Alat uji lokal (hanya bila endpoint dev tersedia) -->
      <section v-if="isAdmin && devQ.data.value?.tersedia" class="section flex flex-wrap items-center justify-between gap-3" aria-label="Alat uji lokal" style="border-style: dashed">
        <span class="b3 muted">Alat uji lokal · tidak ada di produksi. Menjalankan tugas terjadwal sekarang (email masuk ke kotak surat lokal).</span>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="jalankanCron('pengingat')">
            <i class="ri-alarm-line" aria-hidden="true"></i>{{ devProses === 'pengingat' ? 'Menjalankan…' : 'Jalankan pengingat otomatis' }}
          </button>
          <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="jalankanCron('gambar-harian')">
            <i class="ri-camera-line" aria-hidden="true"></i>{{ devProses === 'gambar-harian' ? 'Menjalankan…' : 'Buat gambar harian 18.00' }}
          </button>
          <RouterLink class="btn btn-ghost btn-sm" style="min-height: 44px" to="/dev/kotak-surat" target="_blank"><i class="ri-mail-line" aria-hidden="true"></i>Kotak surat lokal</RouterLink>
        </div>
      </section>

      <!-- Modal -->
      <KirimPengingat
        v-if="isAdmin"
        :open="c2.open"
        :rk="rk"
        :sasaran-awal="c2.sasaran"
        :divisi-awal="c2.divisi"
        :terpilih="c2Terpilih"
        :tampilan="c2.tampilan"
        @close="tutupC2"
        @selesai="refresh"
      />
      <PerpanjangTutup v-if="isAdmin" :open="c4.open" :mode="c4.mode" :rk="rk" @close="c4.open = false" @selesai="refresh" @ubah="(c4.open = false), bukaUbah()" />
      <UbahJadwalDialog v-if="isAdmin" :open="ubahJadwal.open" :kondisi="ubahJadwal.kondisi" @close="ubahJadwal.open = false" @selesai="sesudahUbah" />
      <ModalDialog :open="antreanOpen" title="Antrean WhatsApp hari ini" :width="640" @close="antreanOpen = false">
        <p class="b3 muted m-0">Tombol membuka WhatsApp Anda dengan pesan dan tautan pribadi orang itu. Setelah terkirim, tekan "Tandai terkirim".</p>
        <LoadState v-if="antreanQ.isPending.value" loading />
        <LoadState v-else-if="antreanQ.isError.value" :error="(antreanQ.error.value as Error)?.message" @retry="antreanQ.refetch()" />
        <LoadState v-else-if="!antreanQ.data.value?.baris.length" empty empty-text="Belum ada antrean WhatsApp hari ini." />
        <DaftarAntreanWa v-else :baris="antreanQ.data.value!.baris" @berubah="refresh" />
        <template #actions>
          <button class="btn btn-primary" type="button" @click="antreanOpen = false">Selesai</button>
        </template>
      </ModalDialog>
    </template>
    <TambahPeserta
      v-if="bisaTambah && rk"
      :open="tambahOpen"
      :selesai="rk.angka.selesai"
      :belum-selesai="rk.angka.belumSelesai"
      @close="tambahOpen = false"
      @ditambahkan="refresh"
    />
  </AppShell>
</template>

<style scoped>
.kpi-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 760px) { .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 420px) { .kpi-row { grid-template-columns: minmax(0, 1fr); } }
.t-unit th, .t-unit td { white-space: nowrap; }
</style>
