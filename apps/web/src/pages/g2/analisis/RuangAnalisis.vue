<script setup lang="ts">
/**
 * MVP-E1 · Ruang analisis (tim analis). Lima langkah berurutan, tiga kartu sama besar dengan Cara membaca,
 * siapa yang sudah bisa melihat, data mentah (kode email, izin 10 menit), dan aktivitas terakhir.
 * Warna hanya pada tingkat respons (punya batas) dan pil catatan uji kualitas; temuan netral.
 */
import { computed, ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import UnduhDataMentah from '@/pages/pemantauan/_komponen/UnduhDataMentah.vue';
import KeadaanAnalisis from './_komponen/KeadaanAnalisis.vue';
import { ApiError, get, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { IKON_KATEGORI, KPI_KATEGORI, PILL_KATEGORI, angka1, gabung, tglJam, tglTahun, waktuLengkap, waktuPendek, type Kategori } from './_komponen/format';

type Catatan =
  | { jenis: 'ditinjau'; oleh: string | null; pada: string }
  | { jenis: 'belum_ditinjau' }
  | { jenis: 'lengkap' }
  | { jenis: 'belum_lengkap'; divisi: string[] }
  | { jenis: 'silo'; daftar: { divisi: string; jaringan: string; cara: number }[] }
  | { jenis: 'temuan'; perlu: { kode: string; judul: string; dugaan: boolean }[] }
  | { jenis: 'terbit'; versi: string; pada: string }
  | { jenis: 'kurang'; daftar: string[] };
type Langkah = { n: number; judul: string; status: 'selesai' | 'berjalan' | 'terkunci'; ringkas: string; waktu?: string; catatan: Catatan; ke: string; aksi: string; sisa: number };
type Ruang = {
  keadaan: 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';
  perusahaan: string;
  gelombang: { nama: string; tutup: string | null; ditutupPada: string | null };
  run?: { selesaiPada: string };
  kartu?: {
    respons: { persen: number | null; selesai: number; diundang: number; sebagian: number; belumMulai: number; batasTotal: number; batasDivisi: number; kategori: Kategori; label: string | null };
    uji: { lolos: number; perluPerhatian: number; informasi: number; gagal: number; belum: number; total: number; catatan: number; ujiCatatan: { no: number; nama: string }[] };
    temuan: { siap: number; total: number; disetujui: string[]; perluDitinjau: number; ditolak: { kode: string; judul: string }[]; dugaan: string[] };
  };
  langkah?: Langkah[];
  langkahSelesai?: number;
  banner?: { judul: string; teks: string; tombol: { label: string; ke: string; utama: boolean; ikon: string }[] };
  siapa?: { peran: string; siapa: string; keterangan: string; aksesSampai?: string | null; melihat: string; bisa: boolean; kosong?: boolean; sekarang: string }[];
  aktivitas?: { id: string; pada: string; ikon: string; teks: string; sub: string }[];
  dataMentah?: { terakhir: { pada: string; format: string | null } | null };
};

const toast = useToast();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['analisis', 'ruang'], queryFn: () => get<Ruang>('/analisis/ruang') });
const d = computed(() => q.data.value);
const terbuka = computed(() => d.value?.keadaan === 'siap');

const busy = ref(false);
const errJalan = ref('');
async function jalankan() {
  if (busy.value) return;
  busy.value = true;
  errJalan.value = '';
  try {
    const r = await post<{ rekap: { lolos: number; perluPerhatian: number; informasi: number; gagal: number } }>('/analisis/jalankan');
    toast.show(`Uji kualitas dan metrik selesai: ${r.rekap.lolos} lolos, ${r.rekap.perluPerhatian} perlu perhatian, ${r.rekap.informasi} informasi, ${r.rekap.gagal} gagal.`);
    await qc.invalidateQueries({ queryKey: ['analisis'] });
  } catch (e) {
    errJalan.value = e instanceof ApiError ? e.message : 'Analisis belum berhasil dijalankan. Coba lagi.';
  } finally {
    busy.value = false;
  }
}

const k = computed(() => d.value?.kartu);
const caraRespons = computed<[string, string][]>(() => {
  const r = k.value!.respons;
  return [
    ['Apa yang diukur', `Persentase pegawai yang diundang (${r.diundang}) dan menyelesaikan keenam pertanyaan sampai pengumpulan ditutup ${waktuLengkap(d.value!.gelombang.ditutupPada)}. Yang baru sebagian (${r.sebagian}) dan belum mulai (${r.belumMulai}) tidak dihitung.`],
    ['Kapan wajar atau perlu perhatian', 'Baik: 80% atau lebih. Perlu perhatian: 60–79%. Perlu perhatian utama: di bawah 60%. Batas yang sama untuk perusahaan dan per divisi.'],
    ['Pembanding', `Batas minimal pengisian ${r.batasTotal}% total dan ${r.batasDivisi}% per divisi.`],
    ['Bukan ukuran kinerja', 'Angka ini menunjukkan kelengkapan data untuk analisis, bukan kinerja divisi atau orang.'],
  ];
});
const caraUji = computed<[string, string][]>(() => {
  const u = k.value!.uji;
  return [
    ['Apa yang diukur', `Berapa dari ${u.total} uji otomatis yang hasilnya di dalam batas waspada. Uji terakhir dijalankan ${waktuLengkap(d.value!.run?.selesaiPada)}.`],
    ['Kapan wajar atau perlu perhatian', 'Lolos: di dalam batas. Perlu perhatian: temuan terkait otomatis ditulis "dugaan". Gagal: temuan terkait tidak bisa disetujui tanpa catatan analis. Informasi: tidak punya batas, hanya untuk dibaca.'],
    ['Pembanding', `Batas waspada tiap uji, diatur di Parameter.${u.ujiCatatan.length ? ` Catatan di gelombang ini: ${u.ujiCatatan.map((x) => `uji ${x.no}, ${x.nama.toLowerCase()}`).join('; ')}.` : ''}`],
    ['Bukan ukuran kinerja', 'Uji ini menilai apakah data layak dibaca, bukan menilai responden atau divisi.'],
  ];
});
const caraTemuan = computed<[string, string][]>(() => {
  const t = k.value!.temuan;
  return [
    ['Apa yang diukur', `Temuan draf yang sudah Anda setujui, dari temuan yang masih bisa terbit.${t.ditolak.length ? ` Draf yang ditolak (${t.ditolak.map((x) => x.kode).join(', ')}) tidak dihitung.` : ''}`],
    ['Kapan wajar atau perlu perhatian', 'Tanpa warna karena tidak ada batas baku. Terbitkan baru aktif bila semua temuan sudah divalidasi: disetujui, diubah, atau ditolak.'],
    ['Pembanding', `${t.total} temuan yang bisa terbit: ${t.siap} disetujui; ${t.perluDitinjau} perlu ditinjau.${t.dugaan.length ? ` ${gabung(t.dugaan)} ditulis sebagai dugaan.` : ''}`],
    ['Bukan ukuran kinerja', 'Jumlah temuan tidak menunjukkan baik atau buruknya perusahaan. Temuan adalah pola hubungan kerja untuk didalami, bukan penilaian.'],
  ];
});
const subUji = computed(() => {
  const u = k.value!.uji;
  const warn = u.ujiCatatan.length ? ` (${u.ujiCatatan.map((x) => `uji ${x.no}`).join(', ')})` : '';
  return `${u.perluPerhatian} perlu perhatian${u.perluPerhatian ? warn : ''}, ${u.informasi} informasi, ${u.gagal} gagal.${u.belum ? ` ${u.belum} belum dicatat.` : ''}`;
});
const subTemuan = computed(() => {
  const t = k.value!.temuan;
  const bagian = [];
  if (t.disetujui.length) bagian.push(`${gabung(t.disetujui)} disetujui`);
  bagian.push(`${t.perluDitinjau} perlu ditinjau`);
  if (t.ditolak.length) bagian.push(`${t.ditolak.length} draf ditolak tidak dihitung`);
  return `${bagian.join(' · ')}.`;
});

const META = {
  selesai: { pill: 'pill-brand', ikon: 'ri-check-line', label: 'Selesai' },
  berjalan: { pill: 'pill-info', ikon: 'ri-time-line', label: 'Sedang berjalan' },
  terkunci: { pill: 'pill-neutral', ikon: 'ri-lock-line', label: 'Terkunci' },
} as const;

function ringkas(s: Langkah) {
  return s.ringkas.replace('{waktu}', tglJam(s.waktu));
}
function catatan(c: Catatan): string {
  switch (c.jenis) {
    case 'ditinjau':
      return `Ditinjau ${c.oleh ?? 'tim analis'}, ${waktuLengkap(c.pada)}.`;
    case 'belum_ditinjau':
      return 'Baca hasil sebelas uji, lalu tandai sudah ditinjau.';
    case 'lengkap':
      return 'Semua divisi punya sifat kerja.';
    case 'belum_lengkap':
      return `${gabung(c.divisi)} belum dikonfirmasi kepala divisi saat pengumpulan ditutup, jadi tim analis yang mengisinya.`;
    case 'silo':
      return c.daftar.length
        ? `${c.daftar.map((s) => `${s.divisi} berpotensi silo di ${s.jaringan} (${s.cara} dari 3 cara uji)`).join('; ')}.`
        : 'Belum ada divisi berlabel "berpotensi silo".';
    case 'temuan':
      return c.perlu.length ? `${c.perlu.length} perlu ditinjau: ${c.perlu.map((f) => `${f.kode}${f.dugaan ? ' (dugaan)' : ''}`).join(', ')}.` : 'Semua temuan sudah divalidasi.';
    case 'terbit':
      return `Versi ${c.versi} terbit ${waktuLengkap(c.pada)}.`;
    case 'kurang':
      return c.daftar.length ? `Masih kurang: ${gabung(c.daftar)}. Terbitkan membuat Versi 1.0.` : 'Langkah 1–4 selesai. Terbitkan membuat Versi 1.0.';
  }
}

const semuaAktivitas = ref(false);
const aktivitas = computed(() => (semuaAktivitas.value ? (d.value?.aktivitas ?? []) : (d.value?.aktivitas ?? []).slice(0, 5)));
const terakhirUnduh = computed(() => {
  const t = d.value?.dataMentah?.terakhir;
  return t ? `Terakhir diunduh: ${waktuLengkap(t.pada)} oleh Anda${t.format ? ` (.${t.format})` : ''}.` : 'Belum pernah Anda unduh.';
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat ruang analisis</span>
      <div class="skeleton" style="height: 32px; width: 40%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 240px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Ruang analisis belum bisa dimuat</h1>
      <p class="b2 m-0">Draf dan hasil uji Anda aman. Periksa koneksi, lalu coba lagi.</p>
      <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <h1 class="h1">Analisis · {{ d.gelombang.nama }}</h1>
        <p v-if="d.gelombang.ditutupPada" class="b2 m-0">
          Pengumpulan ditutup {{ waktuLengkap(d.gelombang.ditutupPada) }}<template v-if="terbuka && d.langkah?.[4].status !== 'selesai'"> · hasil belum terlihat oleh siapa pun selain tim analis</template>
        </p>
      </header>

      <template v-if="!terbuka">
        <KeadaanAnalisis :keadaan="d.keadaan as 'belum_ditutup'" layar="ruang" :tutup="d.gelombang.tutup" :busy="busy" @jalankan="jalankan" />
        <p v-if="errJalan" class="error-text" role="alert">{{ errJalan }}</p>
      </template>

      <template v-else-if="k && d.langkah && d.banner">
        <!-- Langkah berikutnya -->
        <section class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" aria-labelledby="banner-judul">
          <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
            <span class="b3s muted">Langkah berikutnya</span>
            <h2 id="banner-judul" class="h2">{{ d.banner.judul }}</h2>
            <p v-if="d.banner.teks" class="b2 m-0">{{ d.banner.teks }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <RouterLink v-for="b in d.banner.tombol" :key="b.ke + b.label" :to="b.ke" :class="['btn', b.utama ? 'btn-primary' : 'btn-secondary']" style="min-height: 44px">
              <i :class="b.ikon" aria-hidden="true"></i>{{ b.label }}
            </RouterLink>
          </div>
        </section>

        <!-- Tiga kartu sama besar -->
        <section class="kartu-3" aria-label="Ringkasan">
          <div :class="['kpi flex flex-col gap-2', k.respons.kategori ? KPI_KATEGORI[k.respons.kategori] : '']" style="min-width: 0">
            <span class="b2s">Tingkat respons akhir</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ angka1(k.respons.persen) }}%</span>
              <span v-if="k.respons.kategori" :class="['pill', PILL_KATEGORI[k.respons.kategori]]"><i :class="IKON_KATEGORI[k.respons.kategori]" aria-hidden="true"></i>{{ k.respons.label }}</span>
            </div>
            <p class="b2 tnum m-0">{{ k.respons.selesai }} dari {{ k.respons.diundang }} pegawai yang diundang · batas minimal {{ k.respons.batasTotal }}%.</p>
            <CaraMembaca judul="Tingkat respons akhir" :isi="caraRespons" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Uji kualitas lolos</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ k.uji.lolos }} dari {{ k.uji.total }}</span>
              <span v-if="k.uji.catatan" class="pill pill-warn"><i class="ri-error-warning-line" aria-hidden="true"></i>{{ k.uji.catatan }} catatan</span>
            </div>
            <p class="b2 tnum m-0">{{ subUji }}</p>
            <CaraMembaca judul="Uji kualitas lolos" :isi="caraUji" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Temuan siap terbit</span>
            <span class="h1 tnum">{{ k.temuan.siap }} dari {{ k.temuan.total }}</span>
            <p class="b2 tnum m-0">{{ subTemuan }}</p>
            <CaraMembaca judul="Temuan siap terbit" :isi="caraTemuan" />
          </div>
        </section>

        <!-- Urutan langkah -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="langkah-judul">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex flex-col gap-1">
              <h2 id="langkah-judul" class="h2">Urutan langkah analisis</h2>
              <p class="b2 muted m-0">Kerjakan berurutan. Terbitkan baru aktif setelah langkah 1–4 selesai; angka di tiap langkah menunjukkan apa yang belum selesai.</p>
            </div>
            <span class="pill pill-neutral tnum">{{ d.langkahSelesai }} dari 5 langkah selesai</span>
          </div>
          <ol class="flex flex-col gap-3 m-0 p-0" style="list-style: none">
            <li v-for="s in d.langkah" :key="s.n" class="section flex flex-wrap items-start justify-between gap-3">
              <div class="flex items-start gap-3" style="flex: 1 1 420px; min-width: 0">
                <span :class="['pill', META[s.status].pill]" style="min-width: 32px; justify-content: center" aria-hidden="true">
                  <i v-if="s.status !== 'berjalan'" :class="META[s.status].ikon"></i><template v-else>{{ s.n }}</template>
                </span>
                <div class="flex flex-col gap-1" style="min-width: 0">
                  <span class="b3 muted">Langkah {{ s.n }}</span>
                  <h3 class="h3 m-0">
                    {{ s.judul }}<span class="sr-only">, {{ META[s.status].label }}</span>
                  </h3>
                  <span class="b2s tnum">{{ ringkas(s) }}</span>
                  <span class="b2">{{ catatan(s.catatan) }}</span>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <span :class="['pill', META[s.status].pill]"><i :class="META[s.status].ikon" aria-hidden="true"></i>{{ META[s.status].label }}</span>
                <RouterLink v-if="s.status !== 'terkunci'" :to="s.ke" class="btn btn-ghost btn-sm" style="min-height: 44px">{{ s.aksi }}<i class="ri-arrow-right-line" aria-hidden="true"></i></RouterLink>
                <span v-else class="btn btn-sm btn-disabled" aria-disabled="true" style="min-height: 44px"><i class="ri-lock-line" aria-hidden="true"></i>Terbitkan</span>
              </div>
            </li>
          </ol>
        </section>

        <!-- Siapa yang sudah bisa melihat -->
        <section v-if="d.siapa" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="siapa-judul">
          <div class="flex flex-col gap-1">
            <h2 id="siapa-judul" class="h2">Siapa yang sudah bisa melihat</h2>
            <p class="b2 muted m-0">Sampai Anda menekan Terbitkan, hasil analisis hanya terbuka untuk tim analis. Peran lain melihat tahap dan tingkat respons saja.</p>
          </div>
          <div class="table-scroll" style="position: relative">
            <table class="t">
              <thead>
                <tr><th scope="col">Peran</th><th scope="col">Siapa</th><th scope="col">Melihat hasil?</th><th scope="col">Yang tampil bagi mereka sekarang</th></tr>
              </thead>
              <tbody>
                <tr v-for="a in d.siapa" :key="a.peran">
                  <td class="b2s">{{ a.peran }}</td>
                  <td>
                    <div class="b2">{{ a.siapa }}</div>
                    <div v-if="a.keterangan" class="b3 muted">{{ a.keterangan.replace('{tanggal}', tglTahun(a.aksesSampai)) }}</div>
                  </td>
                  <td>
                    <span :class="['pill', a.bisa ? 'pill-brand' : 'pill-neutral']"><i :class="a.bisa ? 'ri-eye-line' : a.kosong ? 'ri-subtract-line' : 'ri-eye-off-line'" aria-hidden="true"></i>{{ a.melihat }}</span>
                  </td>
                  <td class="b2">{{ a.sekarang }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <div class="grid gap-6" style="grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr))">
          <!-- Data mentah -->
          <section class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="mentah-judul">
            <h2 id="mentah-judul" class="h2">Data mentah</h2>
            <p class="b2 m-0">Jawaban dengan identitas peserta semua responden, untuk pemeriksaan di luar aplikasi.</p>
            <UnduhDataMentah />
            <p class="b2 flex items-start gap-2 m-0">
              <i class="ri-shield-keyhole-line" aria-hidden="true" style="font-size: 20px"></i>Kode 6 angka dikirim ke email Anda, lalu izin unduh berlaku 10 menit di sesi ini. Setiap unduhan tercatat di riwayat akses.
            </p>
            <p class="b3 muted m-0">{{ terakhirUnduh }}</p>
          </section>

          <!-- Aktivitas terakhir -->
          <section class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="aktivitas-judul">
            <div class="flex flex-col gap-1">
              <h2 id="aktivitas-judul" class="h2">Aktivitas terakhir</h2>
              <p class="b2 muted m-0">Kejadian terbaru di gelombang ini, terbaru di atas.</p>
            </div>
            <p v-if="!d.aktivitas?.length" class="b2 muted m-0">Belum ada aktivitas.</p>
            <ul v-else id="daftar-aktivitas" class="flex flex-col gap-3 m-0 p-0" style="list-style: none">
              <li v-for="ev in aktivitas" :key="ev.id" class="flex items-start gap-3">
                <i :class="ev.ikon" aria-hidden="true" style="font-size: 20px"></i>
                <div class="flex flex-col">
                  <span class="b3 muted tnum">{{ waktuPendek(ev.pada) }}</span>
                  <span class="b2">{{ ev.teks }}</span>
                  <span v-if="ev.sub" class="b3 muted">{{ ev.sub }}</span>
                </div>
              </li>
            </ul>
            <button
              v-if="(d.aktivitas?.length ?? 0) > 5"
              type="button"
              class="btn btn-ghost btn-sm self-start"
              style="min-height: 44px"
              aria-controls="daftar-aktivitas"
              :aria-expanded="semuaAktivitas"
              @click="semuaAktivitas = !semuaAktivitas"
            >
              <i :class="semuaAktivitas ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>{{ semuaAktivitas ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${d.aktivitas?.length})` }}
            </button>
          </section>
        </div>

        <p class="info flex items-start gap-2 m-0">
          <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>
          Semua draf di ruang ini hanya terlihat oleh tim analis sampai Anda menekan Terbitkan. Terbitkan meminta konfirmasi, tercatat, dan membuat Versi 1.0; perubahan sesudahnya menjadi versi baru, versi lama tetap tersimpan.
        </p>
      </template>
    </div>
  </AppShell>
</template>

<style scoped>
.kartu-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
@media (max-width: 900px) {
  .kartu-3 {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
