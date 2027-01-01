<script setup lang="ts">
/**
 * MVP-E3 · Sifat kerja tim, tampilan admin perusahaan (menu Pengaturan › Sifat kerja tim).
 * Admin melihat isian per divisi dan status konfirmasi kepala divisi, mengubah isiannya selama kepala divisi belum menjawab,
 * dan mengirim pengingat (email, paling banyak sekali per hari per divisi). Tanpa jawaban survei dan tanpa hasil analisis.
 */
import { computed, nextTick, ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, post, put } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { SIFAT, gabung, jam, tglLengkap, tglTahun, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';
import { PILL_STATUS, URUT_PILIHAN, hariTgl, type Nilai, type StatusSisi } from './_komponen/sifat';

type Divisi = {
  unitId: string;
  nama: string;
  jumlahPegawai: number;
  kepala: { nama: string | null; punyaEmail: boolean; pengisiSurvei: boolean; survei: { status: 'not_started' | 'partial' | 'complete'; bagian: number; dari: number } | null } | null;
  admin: { nilai: Nilai; oleh: string | null; pada: string | null };
  kepalaDivisi: { keputusan: 'sesuai' | 'koreksi' | null; nilai: Nilai; alasan: string | null; nama: string | null; pada: string | null; sumber: 'survei' | 'halaman' } | null;
  analis: { jenis: 'isi' | 'revisi'; nilai: Nilai; oleh: string | null; pada: string | null } | null;
  status: StatusSisi;
  diingatkanPada: string | null;
  bisaUbah: boolean;
  bisaIngatkan: boolean;
  sudahDiingatkanHariIni: boolean;
};
type Data = {
  gelombang: { nama: string; status: string; mulai: string | null; tutup: string | null; ditutupPada: string | null };
  bisaDiubah: boolean;
  diunggahPada: string | null;
  kartu: { total: number; dijawab: number; dikoreksi: number; menunggu: number; tidakTahu: number; belum: number };
  divisi: Divisi[];
};

const L = (n: Nilai) => SIFAT[n]?.label ?? n;
const toast = useToast();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['admin', 'sifat-kerja'], queryFn: () => get<Data>('/admin/sifat-kerja') });
const d = computed(() => q.data.value);
const div = computed(() => d.value?.divisi ?? []);
const g = computed(() => d.value?.gelombang);
const berjalan = computed(() => g.value?.status === 'running');
const ditutup = computed(() => g.value?.status === 'closed');
const menunggu = computed(() => div.value.filter((x) => x.status === 'menunggu' || x.status === 'tidak_tahu_menunggu'));
const tenggat = computed(() => (g.value?.tutup ? `${hariTgl(g.value.tutup)} ${jam(g.value.tutup)}` : 'saat pengumpulan ditutup'));
const tenggatLengkap = computed(() => (g.value?.tutup ? waktuLengkap(g.value.tutup) : 'saat pengumpulan ditutup'));
const kepalaNama = (x: Divisi) => x.kepala?.nama ?? 'Kepala divisi';
const diSurvei = (x: Divisi) => !!x.kepala?.pengisiSurvei;

const sub = computed(() => {
  if (!d.value || !g.value) return '';
  const unggah = d.value.diunggahPada ? `Isian dari unggahan data pegawai ${tglTahun(d.value.diunggahPada)}` : 'Isian admin per divisi';
  if (ditutup.value) return `${unggah} · pengumpulan ditutup ${waktuLengkap(g.value.ditutupPada ?? g.value.tutup)}`;
  return `${unggah} · kepala divisi mengonfirmasi selama pengumpulan, sampai ${tenggatLengkap.value}`;
});

// ---- Banner
const banner = computed(() => {
  const k = d.value?.kartu;
  if (!k || !g.value) return null;
  const head = `${k.dijawab} dari ${k.total} divisi sudah dikonfirmasi`;
  if (ditutup.value) {
    const belum = div.value.filter((x) => !x.kepalaDivisi);
    return {
      judul: `${k.dijawab} dari ${k.total} divisi dikonfirmasi kepala divisi · pengumpulan ditutup`,
      teks: belum.length
        ? `${gabung(belum.map((x) => x.nama))} tidak dikonfirmasi sampai pengumpulan ditutup. Tim analis yang mengisi sifat kerjanya, dengan alasan yang tercatat.`
        : 'Tidak ada tindakan lagi; semua baris terkunci.',
      ingatkan: null as Divisi | null,
    };
  }
  if (!berjalan.value) {
    return {
      judul: 'Pengumpulan belum dibuka',
      teks: `Kepala divisi mengonfirmasi atau mengoreksi sifat kerja divisinya selama pengumpulan${g.value.mulai ? `, mulai ${waktuLengkap(g.value.mulai)}` : ''}. Sampai itu isian Anda masih bisa diubah.`,
      ingatkan: null,
    };
  }
  const m = menunggu.value;
  if (!m.length) return { judul: head, teks: 'Tidak ada tindakan lagi; semua baris terkunci.', ingatkan: null };
  if (m.length === 1) {
    const x = m[0];
    const nama = kepalaNama(x);
    let teks: string;
    if (x.sudahDiingatkanHariIni && x.diingatkanPada) teks = `Pengingat tambahan terkirim ke ${nama}, ${waktuLengkap(x.diingatkanPada)}. Isian ${x.nama} masih bisa Anda ubah sampai ia menjawab.`;
    else if (diSurvei(x))
      teks = `${nama} menjawab di langkah akhir survei${x.kepala?.survei?.status === 'complete' ? '' : ', yang belum ia kirim'}. Kirim pengingat tambahan bila perlu; isian ${x.nama} masih bisa Anda ubah sampai ia menjawab.`;
    else teks = `${nama} menjawab lewat halaman Sifat kerja divisi. Kirim pengingat bila perlu; isian ${x.nama} masih bisa Anda ubah sampai ia menjawab.`;
    return { judul: `${head} · ${x.nama} menunggu ${nama} sampai pengumpulan ditutup, ${tenggat.value}`, teks, ingatkan: x };
  }
  return {
    judul: `${head} · ${m.length} divisi menunggu kepala divisi sampai pengumpulan ditutup, ${tenggat.value}`,
    teks: `${gabung(m.map((x) => x.nama))} belum dijawab. Kirim pengingat dari tabel bila perlu; isiannya masih bisa Anda ubah sampai kepala divisinya menjawab.`,
    ingatkan: null,
  };
});

// ---- Kartu dan Cara membaca
const BK = 'Angka ini hanya kelengkapan isian sifat kerja, bukan penilaian divisi atau kepala divisinya.';
const kartuDijawab = computed(() => {
  const k = d.value?.kartu;
  if (!k) return '';
  const koreksi = div.value.filter((x) => x.kepalaDivisi?.keputusan === 'koreksi').map((x) => x.nama);
  const lewatSurvei = div.value.filter((x) => x.kepalaDivisi?.sumber === 'survei').length;
  const awal = k.dijawab && lewatSurvei === k.dijawab ? 'Semua lewat langkah akhir survei.' : k.dijawab ? `${lewatSurvei} lewat langkah akhir survei.` : 'Belum ada yang menjawab.';
  return `${awal}${koreksi.length ? ` Termasuk ${koreksi.length} koreksi (${gabung(koreksi)}).` : ''}`;
});
const kartuMenunggu = computed(() => {
  if (ditutup.value) {
    const b = div.value.filter((x) => x.status === 'belum_dikonfirmasi' || (!x.kepalaDivisi && x.analis));
    return b.length ? `${gabung(b.map((x) => x.nama))} · tidak dijawab sampai pengumpulan ditutup.` : 'Tidak ada yang menunggu.';
  }
  const m = menunggu.value;
  return m.length ? `${gabung(m.map((x) => x.nama))} · tenggat ${tenggatLengkap.value}, saat pengumpulan ditutup.` : 'Tidak ada yang menunggu.';
});
const kartuTidakTahu = computed(() => {
  const t = div.value.filter((x) => x.admin.nilai === 'tidak_tahu');
  if (!t.length) return 'Semua divisi Anda isi dengan salah satu pilihan.';
  if (t.length > 2) return `${gabung(t.map((x) => x.nama))} · kepala divisinya memilih sendiri saat konfirmasi.`;
  // Hanya yang sudah terjadi ditulis sebagai fakta: kepala divisi yang belum/tidak menjawab tidak disebut "memilih sendiri".
  const satu = (x: Divisi) => {
    if (x.kepalaDivisi) return `${x.kepalaDivisi.nama ?? 'kepala divisi'} sudah memilih sendiri`;
    if (ditutup.value) return x.analis ? `${kepalaNama(x)} tidak menjawab, jadi tim analis yang mengisi` : `${kepalaNama(x)} tidak menjawab sampai pengumpulan ditutup`;
    return `menunggu ${kepalaNama(x)} memilih sendiri ${diSurvei(x) ? 'di langkah akhir survei' : 'lewat halaman Sifat kerja divisi'}`;
  };
  return t.map((x) => `${x.nama} · ${satu(x)}`).join('; ') + '.';
});
const caraDijawab = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Divisi yang sifat kerjanya sudah disetujui, dikoreksi, atau diisi sendiri oleh kepala divisinya.'],
  ['Kapan wajar atau perlu perhatian', `Wajar bila semua divisi selesai sebelum pengumpulan ditutup, ${tenggatLengkap.value}. Tidak ada batas warna.`],
  ['Pembanding', `${d.value?.kartu.total ?? 0} divisi yang ikut ${g.value?.nama ?? 'survei'}.`],
  ['Bukan ukuran kinerja', BK],
]);
const caraMenunggu = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Divisi yang jawabannya belum disetujui atau dikoreksi kepala divisi.'],
  [
    'Kapan wajar atau perlu perhatian',
    'Wajar selama pengumpulan berjalan. Kepala divisi pengisi survei menjawab di langkah akhir survei, jadi pengingat survei juga mengingatkan mereka; Anda bisa mengirim pengingat tambahan.',
  ],
  ['Pembanding', `Tenggat ${tenggatLengkap.value}, saat pengumpulan ditutup.`],
  ['Bukan ukuran kinerja', BK],
]);
const caraTidakTahu = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Divisi yang Anda isi "Tidak tahu" (atau kosong) saat mengunggah data pegawai, sehingga kepala divisinya yang mengisi saat konfirmasi.'],
  ['Kapan wajar atau perlu perhatian', 'Memilih "Tidak tahu" itu wajar; kepala divisi yang paling paham cara kerja divisinya.'],
  ['Pembanding', `${d.value?.kartu.total ?? 0} divisi.`],
  ['Bukan ukuran kinerja', BK],
]);

// ---- Baris tabel
function catatanKepala(x: Divisi): string {
  const k = x.kepalaDivisi;
  if (k) {
    const di = k.sumber === 'survei' ? ' di survei' : '';
    if (k.keputusan === 'koreksi') return `Mengoreksi${di} menjadi "${L(k.nilai)}" · ${hariTgl(k.pada)}`;
    if (x.admin.nilai === 'tidak_tahu') return `Memilih sendiri${di} "${L(k.nilai)}" · ${hariTgl(k.pada)}`;
    return `Setuju${di} · ${hariTgl(k.pada)}`;
  }
  if (!x.kepala) return 'Belum ada kepala divisi. Tetapkan di Data pegawai.';
  if (ditutup.value) return 'Tidak menjawab sampai pengumpulan ditutup';
  const s = x.kepala.survei;
  const t = `tenggat ${tenggat.value}`;
  if (!s) return `Belum menjawab · ${t}`;
  if (s.status === 'complete') return `Survei sudah dikirim, sifat kerja belum dijawab · ${t}`;
  if (s.status === 'partial') return `Survei belum dikirim (${s.bagian} dari ${s.dari} bagian) · ${t}`;
  return `Survei belum dimulai · ${t}`;
}
function catatanAdmin(x: Divisi): string {
  if (x.kepalaDivisi || ditutup.value || !x.kepala) return '';
  const tempat = diSurvei(x) ? 'di langkah akhir survei' : 'lewat halaman Sifat kerja divisi';
  return x.admin.nilai === 'tidak_tahu' ? `${kepalaNama(x)} memilih sendiri ${tempat}` : `${kepalaNama(x)} menyetujui atau mengoreksi ${tempat}`;
}

const artiTerbuka = ref(false);

// ---- Ingatkan
const ingatBusy = ref<string | null>(null);
async function ingatkan(x: Divisi) {
  if (ingatBusy.value) return;
  ingatBusy.value = x.unitId;
  try {
    const r = await post<{ kepala: string; email: string; tautanSurvei: boolean; tutup: string | null; gagal: boolean }>(`/admin/sifat-kerja/${x.unitId}/ingatkan`);
    toast.show(
      r.gagal
        ? `Email ke ${r.email} belum terkirim. Coba lagi beberapa saat lagi.`
        : `Pengingat terkirim ke ${r.kepala}. Email ke ${r.email} berisi ${r.tautanSurvei ? 'tautan survei pribadinya' : 'tautan ke halaman Sifat kerja divisi'}. Tenggat tetap ${r.tutup ? waktuLengkap(r.tutup) : 'saat pengumpulan ditutup'}.`,
      7000,
    );
    await qc.invalidateQueries({ queryKey: ['admin', 'sifat-kerja'] });
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Pengingat belum terkirim. Coba lagi.', 7000);
    await qc.invalidateQueries({ queryKey: ['admin', 'sifat-kerja'] });
  } finally {
    ingatBusy.value = null;
  }
}

// ---- Modal Ubah isian
const modal = ref<Divisi | null>(null);
const dlg = ref<{ requestClose: () => void } | null>(null);
const pilih = ref<Nilai | ''>('');
const dicoba = ref(false);
const busy = ref(false);
const errServer = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errPilih = computed(() => {
  if (!modal.value) return '';
  if (!pilih.value) return 'Pilih satu sifat kerja.';
  if (pilih.value === modal.value.admin.nilai && modal.value.admin.pada) return 'Pilihan ini sama dengan yang sekarang. Pilih yang berbeda.';
  return '';
});
function buka(x: Divisi) {
  modal.value = x;
  pilih.value = '';
  dicoba.value = false;
  errServer.value = { fields: {} };
}
async function simpan() {
  const m = modal.value;
  if (!m || busy.value) return;
  dicoba.value = true;
  errServer.value = { fields: {} };
  if (errPilih.value) {
    await nextTick();
    document.getElementById('f-nilai-err')?.focus();
    return;
  }
  busy.value = true;
  try {
    const r = await put<{ divisi: string; nilai: Nilai; kepala: string | null; tutup: string | null }>(`/admin/sifat-kerja/${m.unitId}`, { nilai: pilih.value });
    modal.value = null;
    const kepala = r.kepala ?? 'Kepala divisi';
    const tempat = diSurvei(m) ? 'di langkah akhir survei' : 'di halaman Sifat kerja divisi';
    toast.show(
      r.nilai === 'tidak_tahu'
        ? `Isian ${r.divisi} diubah menjadi "Tidak tahu". ${kepala} diminta mengisi sifat kerja divisinya ${tempat}. Tenggat tetap ${r.tutup ? waktuLengkap(r.tutup) : 'saat pengumpulan ditutup'}.`
        : `Isian ${r.divisi} diperbarui. ${kepala} melihat isian baru ${tempat}, untuk disetujui atau dikoreksi.`,
      7000,
    );
    await qc.invalidateQueries({ queryKey: ['admin', 'sifat-kerja'] });
  } catch (e) {
    errServer.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Isian belum tersimpan. Coba lagi.', fields: {} };
  } finally {
    busy.value = false;
  }
}
const sumberModal = computed(() => {
  const m = modal.value;
  if (!m) return '';
  const s = m.kepala?.survei;
  if (!m.kepala) return 'Belum ada kepala divisi';
  if (s && s.status !== 'complete') return `${kepalaNama(m)} belum mengirim survei · tenggat ${tenggat.value}`;
  return `${kepalaNama(m)} belum menjawab · tenggat ${tenggat.value}`;
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Pengaturan' }, { label: 'Sifat kerja tim' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat sifat kerja</span>
      <div class="skeleton" style="height: 40px; width: 40%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 280px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Sifat kerja belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi. Isian yang belum dikirim tetap tersimpan di perangkat ini.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <h1 class="h1">Sifat kerja tim</h1>
        <p class="b2 muted tnum m-0">{{ sub }}</p>
        <p class="b2 flex items-start gap-2 m-0">
          <i class="ri-question-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>
          <span><span class="b2s">Kenapa ditanyakan:</span> Label "cenderung tertutup ke luar kelompoknya" hanya dipakai bila sifat kerja divisi memang saling bergantung dengan divisi lain.</span>
        </p>
      </header>

      <!-- kosong -->
      <section v-if="!div.length" class="card flex flex-col items-start gap-3" style="padding: 24px">
        <h2 class="h2 flex items-center gap-2"><i class="ri-inbox-line" aria-hidden="true" style="font-size: 24px"></i>Belum ada konfirmasi sifat kerja</h2>
        <p class="b2 m-0">Status konfirmasi muncul di sini setelah pengumpulan dibuka. Isian sifat kerja Anda ada di Data pegawai.</p>
        <RouterLink to="/admin/pegawai" class="btn btn-secondary" style="min-height: 44px"><i class="ri-team-line" aria-hidden="true"></i>Buka Data pegawai</RouterLink>
      </section>

      <template v-else-if="banner">
        <!-- Banner -->
        <section class="card flex flex-wrap items-center justify-between gap-6" style="padding: 24px" aria-labelledby="banner-judul">
          <div class="flex flex-col gap-2" style="flex: 1 1 480px; min-width: 0">
            <h2 id="banner-judul" class="h2 tnum">{{ banner.judul }}</h2>
            <p class="b2 tnum m-0">{{ banner.teks }}</p>
          </div>
          <template v-if="banner.ingatkan">
            <button
              v-if="banner.ingatkan.bisaIngatkan && !banner.ingatkan.sudahDiingatkanHariIni"
              type="button"
              class="btn btn-primary"
              style="min-height: 44px"
              :aria-busy="ingatBusy === banner.ingatkan.unitId"
              @click="ingatkan(banner.ingatkan)"
            >
              <i class="ri-mail-send-line" aria-hidden="true"></i>{{ ingatBusy === banner.ingatkan.unitId ? 'Mengirim…' : `Kirim pengingat ke ${kepalaNama(banner.ingatkan)}` }}
            </button>
            <span v-else-if="banner.ingatkan.sudahDiingatkanHariIni" class="pill pill-info"><i class="ri-check-line" aria-hidden="true"></i>Pengingat terkirim · {{ jam(banner.ingatkan.diingatkanPada) }}</span>
          </template>
        </section>

        <!-- Kartu -->
        <section class="kartu-3" aria-label="Ringkasan sifat kerja">
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Sudah dijawab kepala divisi</span>
            <span class="h1 tnum">{{ d.kartu.dijawab }} dari {{ d.kartu.total }}</span>
            <p class="b2 tnum m-0">{{ kartuDijawab }}</p>
            <CaraMembaca judul="Sudah dijawab kepala divisi" :isi="caraDijawab" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">{{ ditutup ? 'Tidak dijawab kepala divisi' : 'Menunggu kepala divisi' }}</span>
            <span class="h1 tnum">{{ ditutup ? d.kartu.total - d.kartu.dijawab : d.kartu.menunggu }} divisi</span>
            <p class="b2 tnum m-0">{{ kartuMenunggu }}</p>
            <CaraMembaca judul="Menunggu kepala divisi" :isi="caraMenunggu" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Isian admin "Tidak tahu"</span>
            <span class="h1 tnum">{{ d.kartu.tidakTahu }} divisi</span>
            <p class="b2 tnum m-0">{{ kartuTidakTahu }}</p>
            <CaraMembaca judul='Isian admin "Tidak tahu"' :isi="caraTidakTahu" />
          </div>
        </section>

        <!-- Tabel -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="tabel-judul">
          <div class="flex flex-wrap items-start justify-between gap-2" style="gap: 8px 16px">
            <div style="flex: 1 1 480px; min-width: 0">
              <h2 id="tabel-judul" class="h2">Sifat kerja per divisi</h2>
              <p class="b2 muted m-0" style="margin-top: 4px">
                Isian ini berasal dari lembar "Divisi" saat Anda mengunggah data pegawai{{ d.diunggahPada ? ` (${tglLengkap(d.diunggahPada)})` : '' }}. Isian Anda adalah usulan. Kepala divisi menyetujui atau
                mengoreksi untuk divisinya sendiri, sekali saja; setelah itu terkunci untuk admin.
              </p>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" aria-controls="arti-pilihan" :aria-expanded="artiTerbuka" @click="artiTerbuka = !artiTerbuka">
              <i class="ri-information-line" aria-hidden="true"></i>Arti pilihan
            </button>
          </div>
          <div v-if="artiTerbuka" id="arti-pilihan" role="region" aria-label="Arti pilihan sifat kerja" class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr))">
            <div v-for="k in URUT_PILIHAN" :key="k" class="section flex flex-col gap-1">
              <span class="b2s">{{ SIFAT[k].label }}</span>
              <span class="b2">{{ SIFAT[k].desc }}</span>
              <span class="b3 muted">{{ SIFAT[k].eff }}</span>
            </div>
          </div>
          <div class="table-scroll">
            <table class="t" style="min-width: 900px">
              <thead>
                <tr>
                  <th scope="col" style="width: 16%">Divisi</th>
                  <th scope="col" style="width: 25%">Kepala divisi</th>
                  <th scope="col" style="width: 23%">Isian admin saat unggah</th>
                  <th scope="col" style="width: 18%">Status</th>
                  <th scope="col" style="width: 18%">Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="x in div" :key="x.unitId">
                  <td class="b2s">{{ x.nama }}</td>
                  <td>
                    <div class="b2">{{ x.kepala?.nama ?? '—' }}</div>
                    <div class="b3 muted tnum">{{ catatanKepala(x) }}</div>
                  </td>
                  <td>
                    <div class="b2">{{ L(x.admin.nilai) }}</div>
                    <div v-if="catatanAdmin(x)" class="b3 muted">{{ catatanAdmin(x) }}</div>
                  </td>
                  <td>
                    <span :class="['pill', PILL_STATUS[x.status].pill]"><i :class="PILL_STATUS[x.status].ikon" aria-hidden="true"></i>{{ PILL_STATUS[x.status].label }}</span>
                  </td>
                  <td>
                    <div v-if="x.bisaUbah || x.bisaIngatkan" class="flex flex-wrap items-center" style="gap: 4px">
                      <button
                        v-if="x.bisaIngatkan && !x.sudahDiingatkanHariIni"
                        type="button"
                        class="btn btn-secondary btn-sm"
                        style="min-height: 44px"
                        :aria-label="`Kirim pengingat ke ${kepalaNama(x)}`"
                        :aria-busy="ingatBusy === x.unitId"
                        @click="ingatkan(x)"
                      >
                        {{ ingatBusy === x.unitId ? 'Mengirim…' : 'Kirim pengingat' }}
                      </button>
                      <span v-else-if="x.sudahDiingatkanHariIni" class="b3 muted tnum">Pengingat terkirim {{ jam(x.diingatkanPada) }}</span>
                      <button v-if="x.bisaUbah" type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" :aria-label="`Ubah isian Divisi ${x.nama}`" @click="buka(x)">Ubah</button>
                    </div>
                    <span v-else class="b3 muted flex items-center gap-1">
                      <i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>{{ x.kepalaDivisi || x.analis ? 'Terkunci · sudah dijawab' : 'Terkunci · pengumpulan ditutup' }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="section flex flex-col gap-2">
            <span class="b3s muted">Arti status</span>
            <div class="b3 flex flex-wrap" style="gap: 8px 24px">
              <span class="flex flex-wrap items-center" style="gap: 4px 8px"><span class="pill pill-info"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>Dikonfirmasi</span>kepala divisi setuju atau mengisi sendiri</span>
              <span class="flex flex-wrap items-center" style="gap: 4px 8px"><span class="pill pill-info"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>Dikoreksi kepala divisi</span>jawaban kepala divisi yang dipakai</span>
              <span class="flex flex-wrap items-center" style="gap: 4px 8px"><span class="pill pill-brand"><i class="ri-time-line" aria-hidden="true"></i>Menunggu kepala divisi</span>masih bisa Anda ubah</span>
              <span class="flex flex-wrap items-center" style="gap: 4px 8px"><span class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>Tidak tahu · menunggu kepala divisi</span>kepala divisi yang mengisi</span>
            </div>
          </div>
        </section>
      </template>

      <p class="info flex items-start gap-2 m-0">
        <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>
        <span class="b2">Anda melihat sifat kerja dan status {{ div.length === 6 ? 'keenam' : 'semua' }} divisi. Jawaban survei dan hasil analisis tidak tampil untuk admin perusahaan. Setiap kepala divisi hanya melihat divisinya sendiri.</span>
      </p>
    </div>

    <ModalDialog ref="dlg" :open="!!modal" :title="modal ? `Ubah isian Divisi ${modal.nama}` : ''" :width="600" :dirty="!!pilih" @close="modal = null">
      <template v-if="modal">
        <ErrorSummary v-if="errServer.message || Object.keys(errServer.fields).length" :message="errServer.message" :fields="errServer.fields" :labels="{ nilai: 'Jawaban baru' }" />
        <div class="section flex flex-col gap-1">
          <span class="b3s muted">Jawaban Anda sekarang</span>
          <span class="b2s">{{ L(modal.admin.nilai) }}</span>
          <span class="b3 muted tnum">{{ sumberModal }}</span>
        </div>
        <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0" :aria-describedby="dicoba && errPilih ? 'f-nilai-err' : undefined">
          <legend class="label" style="padding: 0">Jawaban baru</legend>
          <label
            v-for="k in URUT_PILIHAN"
            :key="k"
            class="opsi"
            :class="{ 'opsi-on': pilih === k }"
          >
            <input v-model="pilih" class="check" type="radio" name="admin-nilai" :value="k" :id="k === URUT_PILIHAN[0] ? 'f-nilai' : undefined" />
            <span class="flex flex-col" style="gap: 2px"><span class="b2s">{{ SIFAT[k].label }}</span><span class="b3 muted">{{ SIFAT[k].desc }}</span></span>
          </label>
          <p v-if="dicoba && errPilih" id="f-nilai-err" class="error-text flex items-center gap-1 m-0" tabindex="-1" role="alert">
            <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 16px"></i>{{ errPilih }}
          </p>
        </fieldset>
        <p class="b3 muted m-0">Bisa diubah selama kepala divisi belum menjawab. Perubahan tercatat di riwayat perubahan.</p>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busy" @click="dlg?.requestClose()">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" :aria-busy="busy" @click="simpan">
          <i class="ri-save-line" aria-hidden="true"></i>{{ busy ? 'Menyimpan…' : 'Simpan jawaban' }}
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
@media (max-width: 760px) {
  .kartu-3 {
    grid-template-columns: minmax(0, 1fr);
  }
}
.opsi {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  min-height: 44px;
  box-sizing: border-box;
  border: 1px solid var(--line-grey);
  border-radius: 8px;
  background: var(--bg-light);
  cursor: pointer;
}
.opsi input {
  margin-top: 2px;
  flex: none;
}
.opsi-on {
  border-color: var(--action);
  background: var(--action-soft);
}
</style>
