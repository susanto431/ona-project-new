<script setup lang="ts">
/**
 * MVP-E3 · Sifat kerja tim, tampilan tim analis (langkah 2 dari 5). Satu baris per divisi: sifat kerja yang dipakai,
 * status alur (pill biru/abu-abu, bukan warna kategori), label di jaringan Berbagi informasi, dan aksi Isi/Revisi lewat modal
 * dengan alasan wajib. Label dihitung ulang otomatis di server; halaman ini tidak memuat jawaban survei.
 */
import { computed, nextTick, ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, put } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { SIFAT, angka, angka1, gabung, jam, tglPendek, waktuLengkap } from './_komponen/format';

type Nilai = 'mandiri' | 'saling' | 'melayani' | 'tidak_tahu';
type Status = 'dikonfirmasi' | 'dikoreksi_kepala' | 'belum_dikonfirmasi' | 'diisi_analis' | 'direvisi_analis';
type Label = { labelSilo: boolean; cara: number; kerapatanDalam: number | null; medianKerapatan: number | null; keLuar: number | null; medianKeLuar: number | null; lebihKeDalam: boolean; pusatInformasi: number | null };
type Divisi = {
  unitId: string;
  nama: string;
  kepala: string | null;
  admin: { nilai: Nilai; oleh: string | null; pada: string | null };
  kepalaDivisi: { keputusan: string | null; nilai: Nilai; alasan: string | null; nama: string | null; pada: string | null } | null;
  analis: { jenis: 'isi' | 'revisi'; nilai: Nilai; alasan: string | null; oleh: string | null; pada: string | null } | null;
  berlaku: { nilai: Nilai; sumber: string };
  status: Status;
  bisaIsi: boolean;
  bisaRevisi: boolean;
  label: Label | null;
  /** E13: usulan sistem dari data tambahan (uraian jabatan). Hanya usulan; keputusan lewat Isi/Revisi. */
  usulanData?: { nilai: Nilai; ringkasan: string; berkas: string; sesuai: boolean }[];
};
type Data = {
  keadaan: 'belum_ditutup' | 'siap';
  gelombang: { nama: string; tutup: string | null; ditutupPada: string | null };
  run?: { selesaiPada: string } | null;
  jaringanLabel?: { kunci: string; label: string } | null;
  kartu?: { dikonfirmasi: number; total: number; direvisi: number; diisi: number; belum: number };
  lengkap?: boolean;
  divisi?: Divisi[];
};

const PILL: Record<Status, { pill: string; ikon: string; label: string }> = {
  dikonfirmasi: { pill: 'pill-info', ikon: 'ri-checkbox-circle-line', label: 'Dikonfirmasi' },
  dikoreksi_kepala: { pill: 'pill-info', ikon: 'ri-checkbox-circle-line', label: 'Dikoreksi kepala divisi' },
  direvisi_analis: { pill: 'pill-info', ikon: 'ri-checkbox-circle-line', label: 'Direvisi analis' },
  diisi_analis: { pill: 'pill-info', ikon: 'ri-user-star-line', label: 'Diisi analis' },
  belum_dikonfirmasi: { pill: 'pill-neutral', ikon: 'ri-time-line', label: 'Belum dikonfirmasi · pengumpulan ditutup' },
};
const PILIHAN: Exclude<Nilai, 'tidak_tahu'>[] = ['mandiri', 'saling', 'melayani'];
const L = (n: Nilai) => SIFAT[n]?.label ?? n;
const pendek = (t: string | null) => (!t ? '' : t.length > 60 ? `${t.slice(0, 57)}…` : t);
const jumlahKata = (n: number) => (n === 6 ? 'Keenam' : `Semua ${n}`);

const toast = useToast();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['analisis', 'sifat-kerja'], queryFn: () => get<Data>('/analisis/sifat-kerja') });
const d = computed(() => q.data.value);
const div = computed(() => d.value?.divisi ?? []);
const belum = computed(() => div.value.filter((x) => x.status === 'belum_dikonfirmasi'));
const jaringan = computed(() => d.value?.jaringanLabel?.label ?? 'Berbagi informasi');

function sumber(x: Divisi): string {
  if (x.analis) return `${x.analis.jenis === 'revisi' ? 'Direvisi' : 'Diisi'} ${x.analis.oleh ?? 'tim analis'} · ${tglPendek(x.analis.pada)} ${jam(x.analis.pada)} · alasan: ${pendek(x.analis.alasan)}`;
  const k = x.kepalaDivisi;
  if (k) {
    if (k.keputusan === 'koreksi') return `Dikoreksi ${k.nama ?? 'kepala divisi'} di survei (admin: ${L(x.admin.nilai)}) · ${tglPendek(k.pada)}`;
    return `Dikonfirmasi ${k.nama ?? 'kepala divisi'} di survei · ${tglPendek(k.pada)}`;
  }
  if (x.admin.nilai === 'tidak_tahu') return `Isian admin "Tidak tahu" · ${x.kepala ?? 'kepala divisi'} tidak mengirim survei sampai ditutup ${tglPendek(d.value?.gelombang.ditutupPada)} ${jam(d.value?.gelombang.ditutupPada)}`;
  return `Isian admin · belum dikonfirmasi ${x.kepala ?? 'kepala divisi'} sampai pengumpulan ditutup`;
}

function label(x: Divisi): { silo: boolean; teks: string; catatan: string } {
  const l = x.label;
  const tanda = x.status === 'diisi_analis' ? 'sifat kerja diisi analis' : '';
  const sambung = (a: string) => [a, tanda].filter(Boolean).join(' · ');
  if (!l) return { silo: false, teks: 'Belum dihitung', catatan: sambung('Jalankan analisis di Ruang analisis') };
  if (x.berlaku.nilai === 'tidak_tahu') return { silo: false, teks: 'Belum bisa dinilai', catatan: sambung(`Pola ${l.cara}/3 cara uji; label menunggu sifat kerja`) };
  if (l.labelSilo)
    return {
      silo: true,
      teks: `Berpotensi silo · ${l.cara}/3`,
      catatan: sambung(`Kerapatan dalam ${angka(l.kerapatanDalam)} (median ${angka(l.medianKerapatan)}) · ke luar ${angka1(l.keLuar)} (median ${angka1(l.medianKeLuar)})`),
    };
  let cat = '';
  if (l.cara === 3 && x.berlaku.nilai !== 'saling') cat = '3/3 cara uji tetap tercatat; sifat kerja bukan "saling bergantung"';
  else if (l.pusatInformasi !== null) cat = `Pusat informasi: ${Math.round(l.pusatInformasi * 100)}% sebutan dari divisi lain`;
  return { silo: false, teks: `Tanpa label · ${l.cara}/3`, catatan: sambung(cat) };
}

// ---- Dampak sifat kerja ke label silo (papan E3: baris di atas tabel, tautan ke Peta dan pola)
const dampakLabel = computed(() => {
  const asal = (x: Divisi) => {
    if (x.analis) return `${x.analis.jenis === 'revisi' ? 'direvisi' : 'diisi'} ${x.analis.oleh ?? 'tim analis'}, ${tglPendek(x.analis.pada)}`;
    if (x.kepalaDivisi) return `${x.kepalaDivisi.keputusan === 'koreksi' ? 'dikoreksi' : 'dikonfirmasi'} ${x.kepalaDivisi.nama ?? 'kepala divisi'} di survei, ${tglPendek(x.kepalaDivisi.pada)}`;
    return 'isian admin';
  };
  const bagian: string[] = [];
  for (const x of div.value) {
    if (x.label?.labelSilo) bagian.push(`Label ${x.nama} "berpotensi silo" memakai sifat kerja yang ${asal(x)}.`);
    else if (x.label?.cara === 3 && x.analis?.jenis === 'revisi' && x.berlaku.nilai !== 'saling')
      bagian.push(`Label ${x.nama} "berpotensi silo" dilepas: sifat kerja ${asal(x)} menjadi "${L(x.berlaku.nilai)}". Temuan terkait perlu ditinjau ulang.`);
  }
  if (!div.value.some((x) => x.label)) return '';
  return bagian.length ? bagian.join(' ') : `Belum ada divisi berlabel "berpotensi silo" di jaringan ${jaringan.value}.`;
});

// ---- Kartu
const kartuDikonfirmasi = computed(() => {
  const b = belum.value.filter((x) => !x.analis);
  const sudahDiisi = div.value.filter((x) => x.status === 'diisi_analis');
  if (!sudahDiisi.length && !b.length) return 'Semua divisi dikonfirmasi kepala divisi selama pengumpulan.';
  const nama = [...b, ...sudahDiisi].map((x) => x.nama);
  return `${gabung(nama)} belum: tidak dikonfirmasi kepala divisi sampai pengumpulan ditutup.`;
});
const BK = 'Angka ini hanya kelengkapan isian sifat kerja, bukan penilaian divisi atau kepala divisinya.';
const caraDikonfirmasi = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Divisi yang sifat kerjanya sudah disetujui, dikoreksi, atau diisi sendiri oleh kepala divisinya.'],
  ['Kapan wajar atau perlu perhatian', `Wajar bila semua divisi selesai sebelum pengumpulan ditutup, ${waktuLengkap(d.value?.gelombang.ditutupPada)}. Tidak ada batas warna.`],
  ['Pembanding', `${d.value?.kartu?.total ?? 0} divisi yang ikut ${d.value?.gelombang.nama ?? 'survei'}.`],
  ['Bukan ukuran kinerja', BK],
]);
const caraRevisi = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Divisi yang sifat kerjanya diubah tim analis setelah dijawab admin atau kepala divisi.'],
  ['Kapan wajar atau perlu perhatian', 'Revisi wajar bila ada bukti lain, misalnya hasil wawancara. Alasan selalu wajib dan tercatat.'],
  ['Pembanding', `${d.value?.kartu?.total ?? 0} divisi.`],
  ['Bukan ukuran kinerja', 'Revisi tidak menilai kepala divisi; label silo dihitung ulang otomatis.'],
]);
const caraIsi = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Divisi yang belum dikonfirmasi kepala divisi saat pengumpulan ditutup, lalu diisi tim analis.'],
  ['Kapan wajar atau perlu perhatian', 'Sebaiknya 0. Label yang memakai isian ini diberi tanda "sifat kerja diisi analis".'],
  ['Pembanding', `${d.value?.kartu?.total ?? 0} divisi.`],
  ['Bukan ukuran kinerja', 'Isian analis tidak menilai kepala divisi; isian tercatat dengan nama dan alasan.'],
]);
const caraTabel = computed<[string, string][]>(() => {
  const l = div.value.find((x) => x.label)?.label;
  return [
    ['Apa arti kolom label', `Kolom "Label di jaringan ${jaringan.value}" menunjukkan apakah pola divisi diberi label "berpotensi silo". "Tanpa label" berarti syaratnya tidak terpenuhi. Angka 0/3 atau 3/3 adalah jumlah cara uji yang dipenuhi pola divisi itu.`],
    ['Kapan label dipakai', 'Label "berpotensi silo" hanya dipakai bila pola divisi memenuhi 3 dari 3 cara uji dan sifat kerja divisi "Saling bergantung dengan divisi lain" sudah dikonfirmasi. Bila sifat kerjanya berubah, label dihitung ulang otomatis.'],
    [
      'Pembanding',
      `Ketiga cara uji membandingkan divisi dengan median ${div.value.length} divisi${l ? ` (kerapatan dalam ${angka(l.medianKerapatan)}; ke luar ${angka1(l.medianKeLuar)} per anggota)` : ''}, sepertiga teratas dan terbawah, dan 2.000 kelompok acak.`,
    ],
    ['Bukan ukuran kinerja', 'Label adalah bahan pertanyaan pendalaman, bukan penilaian divisi atau kepala divisinya. Rapat di dalam divisi itu wajar.'],
  ];
});
const kartuRevisi = computed(() => (d.value?.kartu?.direvisi ? 'Tercatat dengan nama analis dan alasannya.' : 'Revisi selalu disertai alasan dan tercatat.'));
const kartuIsi = computed(() => {
  const diisi = div.value.filter((x) => x.status === 'diisi_analis');
  if (diisi.length) return `${diisi.map((x) => `${x.nama} · diisi ${x.analis?.oleh ?? 'tim analis'}`).join('; ')} dengan alasan.`;
  if (belum.value.length) return `${gabung(belum.value.map((x) => x.nama))} perlu diisi: belum dikonfirmasi saat pengumpulan ditutup.`;
  return 'Tidak ada divisi yang perlu diisi tim analis.';
});

// ---- Banner
const banner = computed(() => {
  const k = d.value?.kartu;
  if (!k) return null;
  if (!d.value?.lengkap) {
    const b = belum.value;
    const nama = gabung(b.map((x) => x.nama));
    const satu = b[0];
    return {
      judul: `${k.dikonfirmasi} dari ${k.total} sifat kerja dikonfirmasi · ${nama} perlu diisi tim analis`,
      teks:
        b.length === 1 && satu
          ? `${satu.kepala ?? 'Kepala divisi'} tidak mengirim survei sampai pengumpulan ditutup, dan isian admin untuk ${satu.nama} "${L(satu.admin.nilai)}". Pilih sifat kerja ${satu.nama} sebagai analis; alasan wajib.`
          : `Kepala divisi ${nama} tidak mengonfirmasi sampai pengumpulan ditutup. Pilih sifat kerjanya sebagai analis; alasan wajib.`,
      isi: satu ?? null,
    };
  }
  const diisi = div.value.filter((x) => x.status === 'diisi_analis');
  return {
    judul: `${jumlahKata(k.total)} sifat kerja lengkap · siap lanjut ke validasi temuan`,
    teks: diisi.length
      ? diisi.map((x) => `${x.nama} diisi ${x.analis?.oleh ?? 'tim analis'} dan diberi tanda "sifat kerja diisi analis". Label ${x.nama} dihitung ulang otomatis${x.label ? `; polanya memenuhi ${x.label.cara} dari 3 cara uji` : ''}.`).join(' ')
      : 'Semua sifat kerja dikonfirmasi kepala divisi. Label dihitung dengan sifat kerja ini.',
    isi: null,
  };
});

const artiTerbuka = ref(false);

// ---- Modal isi / revisi
const modal = ref<null | { mode: 'isi' | 'revisi'; d: Divisi }>(null);
const dlg = ref<{ requestClose: () => void } | null>(null);
const pilih = ref<Nilai | ''>('');
const alasan = ref('');
const dicoba = ref(false);
const busy = ref(false);
const errServer = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const panjang = computed(() => alasan.value.trim().length);
const sekarang = computed(() => modal.value?.d.berlaku.nilai ?? 'tidak_tahu');
const errPilih = computed(() => {
  if (!modal.value) return '';
  if (!pilih.value) return 'Pilih satu sifat kerja.';
  if (modal.value.mode === 'revisi' && pilih.value === sekarang.value) return 'Pilihan ini sama dengan yang sekarang. Pilih yang berbeda.';
  return '';
});
const errAlasan = computed(() => (panjang.value < 10 ? `Tulis alasan minimal 10 karakter (sekarang ${panjang.value}).` : ''));
const kotor = computed(() => !!pilih.value || !!alasan.value);

function buka(mode: 'isi' | 'revisi', x: Divisi) {
  modal.value = { mode, d: x };
  pilih.value = '';
  alasan.value = '';
  dicoba.value = false;
  errServer.value = { fields: {} };
}
function tutup() {
  modal.value = null;
}

const dampak = computed(() => {
  const m = modal.value;
  if (!m || !pilih.value || errPilih.value) return '';
  const l = m.d.label;
  const nama = m.d.nama;
  if (m.mode === 'isi') return `Label ${nama} dihitung dengan sifat kerja ini${l ? `; polanya memenuhi ${l.cara} dari 3 cara uji` : ''}. Sifat kerjanya diberi tanda "sifat kerja diisi analis".`;
  if (l?.labelSilo && pilih.value !== 'saling') return `Label "berpotensi silo" ${nama} dilepas. Temuan terkait ditandai untuk ditinjau ulang di Validasi temuan.`;
  if (l?.labelSilo) return `Label ${nama} tetap "berpotensi silo".`;
  return `Label Divisi ${nama} dihitung ulang otomatis; polanya memenuhi ${l?.cara ?? 0} dari 3 cara uji.`;
});

async function simpan() {
  const m = modal.value;
  if (!m || busy.value) return;
  dicoba.value = true;
  errServer.value = { fields: {} };
  if (errPilih.value || errAlasan.value) {
    await nextTick();
    document.getElementById(errPilih.value ? 'f-nilai-err' : 'f-alasan')?.focus();
    return;
  }
  busy.value = true;
  try {
    const r = await put<{ jenis: 'isi' | 'revisi'; dampak: string; dihitungUlang: boolean; temuanPerluDitinjau: string[] }>(`/analisis/sifat-kerja/${m.d.unitId}`, {
      nilai: pilih.value,
      alasan: alasan.value.trim(),
    });
    modal.value = null;
    toast.show(
      r.jenis === 'revisi'
        ? `Revisi tercatat · label dihitung ulang otomatis. ${r.dampak}`
        : `Sifat kerja ${m.d.nama} diisi analis. Label diberi tanda "sifat kerja diisi analis". Isian tercatat dengan nama dan alasan Anda.`,
      7000,
    );
    await qc.invalidateQueries({ queryKey: ['analisis'] });
  } catch (e) {
    errServer.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Sifat kerja belum tersimpan. Coba lagi.', fields: {} };
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis', to: '/analisis' }, { label: 'Sifat kerja tim' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat sifat kerja</span>
      <div class="skeleton" style="height: 32px; width: 40%"></div>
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
        <p class="b2 m-0">Langkah 2 dari 5{{ d.gelombang.ditutupPada ? ` · pengumpulan ditutup ${waktuLengkap(d.gelombang.ditutupPada)}` : '' }}</p>
        <p class="b2 flex items-start gap-2 m-0">
          <i class="ri-question-line" aria-hidden="true" style="font-size: 20px"></i>Kenapa ditanyakan: Label "berpotensi silo" hanya dipakai bila sifat kerja divisi memang saling bergantung dengan divisi lain.
        </p>
      </header>

      <!-- belum ditutup -->
      <section v-if="d.keadaan === 'belum_ditutup'" class="card flex flex-col items-start gap-3" style="padding: 24px">
        <h2 class="h2 flex items-center gap-2"><i class="ri-time-line" aria-hidden="true" style="font-size: 24px"></i>Pengumpulan belum ditutup</h2>
        <p class="b2 m-0">Kepala divisi masih bisa mengonfirmasi sifat kerja sampai pengumpulan ditutup {{ waktuLengkap(d.gelombang.tutup) }}. Setelah itu tim analis mengisi divisi yang belum dikonfirmasi.</p>
        <RouterLink to="/admin/pemantauan" class="btn btn-secondary" style="min-height: 44px"><i class="ri-bar-chart-box-line" aria-hidden="true"></i>Pantau pengisian</RouterLink>
      </section>

      <!-- kosong -->
      <section v-else-if="!div.length" class="card flex flex-col items-start gap-3" style="padding: 24px">
        <h2 class="h2 flex items-center gap-2"><i class="ri-inbox-line" aria-hidden="true" style="font-size: 24px"></i>Belum ada konfirmasi sifat kerja</h2>
        <p class="b2 m-0">Sifat kerja muncul di sini dari isian admin saat unggah dan konfirmasi kepala divisi selama pengumpulan.</p>
        <RouterLink to="/analisis" class="btn btn-secondary" style="min-height: 44px"><i class="ri-dashboard-line" aria-hidden="true"></i>Buka Ruang analisis</RouterLink>
      </section>

      <template v-else-if="d.kartu && banner">
        <!-- Banner -->
        <section class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" aria-labelledby="banner-judul">
          <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
            <h2 id="banner-judul" class="h2">{{ banner.judul }}</h2>
            <p class="b2 m-0">{{ banner.teks }}</p>
          </div>
          <button v-if="banner.isi" type="button" class="btn btn-primary" style="min-height: 44px" @click="buka('isi', banner.isi)">
            <i class="ri-edit-line" aria-hidden="true"></i>Isi sifat kerja {{ banner.isi.nama }}
          </button>
          <RouterLink v-else to="/analisis/temuan" class="btn btn-primary" style="min-height: 44px">Lanjut ke validasi temuan<i class="ri-arrow-right-line" aria-hidden="true"></i></RouterLink>
        </section>

        <!-- Kartu -->
        <section class="kartu-3" aria-label="Ringkasan sifat kerja">
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Dikonfirmasi kepala divisi</span>
            <span class="h1 tnum">{{ d.kartu.dikonfirmasi }} dari {{ d.kartu.total }}</span>
            <p class="b2 m-0">{{ kartuDikonfirmasi }}</p>
            <CaraMembaca judul="Dikonfirmasi kepala divisi" :isi="caraDikonfirmasi" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Direvisi tim analis</span>
            <span class="h1 tnum">{{ d.kartu.direvisi }} divisi</span>
            <p class="b2 m-0">{{ kartuRevisi }}</p>
            <CaraMembaca judul="Direvisi tim analis" :isi="caraRevisi" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Diisi tim analis</span>
            <span class="h1 tnum">{{ d.kartu.diisi }} divisi</span>
            <p class="b2 m-0">{{ kartuIsi }}</p>
            <CaraMembaca judul="Diisi tim analis" :isi="caraIsi" />
          </div>
        </section>

        <div v-if="dampakLabel" class="section flex flex-wrap items-center gap-2" role="note" style="column-gap: 12px">
          <i class="ri-links-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>
          <span class="b2" style="flex: 1 1 480px">{{ dampakLabel }}</span>
          <RouterLink to="/analisis/peta" class="link b2 inline-flex items-center" style="min-height: 44px">Lihat di Peta dan pola</RouterLink>
        </div>

        <!-- Tabel -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="tabel-judul">
          <div class="flex flex-col gap-1">
            <h2 id="tabel-judul" class="h2">Sifat kerja yang dipakai untuk label</h2>
            <p class="b2 muted m-0">Satu baris per divisi. Revisi wajib beralasan, tercatat, dan label dihitung ulang otomatis.</p>
            <div class="flex flex-wrap items-start gap-2">
              <CaraMembaca judul="Sifat kerja yang dipakai untuk label" :isi="caraTabel" />
              <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" aria-controls="arti-pilihan" :aria-expanded="artiTerbuka" @click="artiTerbuka = !artiTerbuka">
                <i class="ri-information-line" aria-hidden="true"></i>Arti pilihan
              </button>
            </div>
            <div v-if="artiTerbuka" id="arti-pilihan" class="section grid gap-3" style="background: var(--bg-light); grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
              <div v-for="k in PILIHAN" :key="k" class="flex flex-col gap-1">
                <span class="b2s">{{ SIFAT[k].label }}</span>
                <span class="b2">{{ SIFAT[k].desc }}</span>
                <span class="b3 muted">{{ SIFAT[k].eff }}</span>
              </div>
            </div>
          </div>
          <div class="table-scroll" style="position: relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">Divisi</th>
                  <th scope="col">Sifat kerja yang dipakai</th>
                  <th scope="col">Status</th>
                  <th scope="col">Label di jaringan {{ jaringan }}</th>
                  <th scope="col">Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="x in div" :key="x.unitId">
                  <td class="b2s">{{ x.nama }}</td>
                  <td>
                    <div class="b2">{{ L(x.berlaku.nilai) }}</div>
                    <div class="b3 muted">{{ sumber(x) }}</div>
                    <div v-for="(u, i) in x.usulanData ?? []" :key="i" class="b3 flex items-start gap-1" style="margin-top: 4px">
                      <i class="ri-stack-line" aria-hidden="true" style="font-size: 16px"></i>
                      <span
                        >Usulan sistem dari data tambahan: <span class="b3s">{{ L(u.nilai).toLowerCase() }}</span>{{ u.sesuai ? ' (sudah sama dengan yang dipakai)' : '' }} ·
                        <RouterLink to="/analisis/triangulasi" class="link">{{ u.berkas }}</RouterLink></span
                      >
                    </div>
                  </td>
                  <td>
                    <span :class="['pill', PILL[x.status].pill]"><i :class="PILL[x.status].ikon" aria-hidden="true"></i>{{ PILL[x.status].label }}</span>
                  </td>
                  <td>
                    <span v-if="label(x).silo" class="pill pill-neutral tnum"><i class="ri-focus-3-line" aria-hidden="true"></i>{{ label(x).teks }}</span>
                    <span v-else class="b2 tnum">{{ label(x).teks }}</span>
                    <div v-if="label(x).catatan" class="b3 muted tnum">{{ label(x).catatan }}</div>
                  </td>
                  <td>
                    <button v-if="x.bisaIsi" type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" :aria-label="`Isi sifat kerja Divisi ${x.nama} sebagai analis`" @click="buka('isi', x)">
                      Isi sebagai analis
                    </button>
                    <button v-else type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" :aria-label="`Revisi sifat kerja Divisi ${x.nama}`" @click="buka('revisi', x)">Revisi</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="b2 flex items-start gap-2 m-0">
            <i class="ri-survey-line" aria-hidden="true" style="font-size: 20px"></i>
            Kepala divisi pengisi survei mengonfirmasi sifat kerja di langkah akhir survei, sebelum Kirim. Kepala divisi yang bukan pengisi survei menerima permintaan terpisah saat pengumpulan dibuka.
          </p>
        </section>

        <p class="info flex items-start gap-2 m-0">
          <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>
          Tim analis melihat keenam divisi. Kepala divisi hanya melihat divisinya sendiri, dan admin melihat status tanpa hasil analisis. Halaman ini tidak memuat jawaban survei.
        </p>
      </template>
    </div>

    <ModalDialog
      ref="dlg"
      :open="!!modal"
      :title="modal ? (modal.mode === 'isi' ? `Isi sifat kerja Divisi ${modal.d.nama} sebagai analis` : `Revisi sifat kerja Divisi ${modal.d.nama}`) : ''"
      :width="640"
      :dirty="kotor"
      @close="tutup"
    >
      <template v-if="modal">
        <ErrorSummary v-if="errServer.message || Object.keys(errServer.fields).length" :message="errServer.message" :fields="errServer.fields" :labels="{ nilai: 'Sifat kerja', alasan: 'Alasan' }" />
        <div class="section flex flex-col gap-1" style="background: var(--bg-light)">
          <span class="b3s muted">{{ modal.mode === 'isi' ? 'Keadaan sekarang' : 'Sifat kerja yang dipakai sekarang' }}</span>
          <span class="b2s">{{ modal.mode === 'isi' ? `${L(modal.d.berlaku.nilai)} · isian admin, belum dijawab kepala divisi` : L(modal.d.berlaku.nilai) }}</span>
          <span class="b3 muted">{{ modal.mode === 'isi' ? `${modal.d.kepala ?? 'Kepala divisi'} tidak mengirim survei sampai pengumpulan ditutup, ${tglPendek(d?.gelombang.ditutupPada)} ${jam(d?.gelombang.ditutupPada)}` : sumber(modal.d) }}</span>
        </div>
        <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0" :aria-describedby="dicoba && errPilih ? 'f-nilai-err' : undefined">
          <legend class="b2s mb-2">Sifat kerja yang dipakai</legend>
          <label v-for="k in PILIHAN" :key="k" class="section flex items-start gap-3" style="cursor: pointer; min-height: 44px">
            <input v-model="pilih" class="check" type="radio" name="nilai" :value="k" style="flex: none; margin-top: 2px" />
            <span class="flex flex-col gap-1">
              <span class="b2s">{{ SIFAT[k].label }}<span v-if="modal.mode === 'revisi' && sekarang === k" class="b3 muted"> · dipakai sekarang</span></span>
              <span class="b2">{{ SIFAT[k].desc }}</span>
            </span>
          </label>
          <p v-if="dicoba && errPilih" id="f-nilai-err" class="error-text flex items-center gap-1 m-0" tabindex="-1">
            <i class="ri-error-warning-line" aria-hidden="true"></i>{{ errPilih }}
          </p>
        </fieldset>
        <div class="flex flex-col gap-1">
          <label class="label" for="f-alasan">Alasan (wajib)</label>
          <textarea
            id="f-alasan"
            v-model="alasan"
            :class="['field', dicoba && errAlasan ? 'field-error' : '']"
            rows="3"
            maxlength="300"
            :aria-invalid="dicoba && !!errAlasan"
            :aria-describedby="dicoba && errAlasan ? 'f-alasan-err f-alasan-h' : 'f-alasan-h'"
          ></textarea>
          <p v-if="dicoba && errAlasan" id="f-alasan-err" class="error-text m-0">{{ errAlasan }}</p>
          <div id="f-alasan-h" class="help flex justify-between gap-3">
            <span>Minimal 10 karakter, contoh: "Wawancara kepala divisi 21 Jan: kerja lini sepenuhnya internal."</span>
            <span class="tnum">{{ alasan.length }}/300</span>
          </div>
        </div>
        <p v-if="dampak" class="b2 flex items-start gap-2 m-0" aria-live="polite">
          <i class="ri-links-line" aria-hidden="true" style="font-size: 20px"></i><span>Dampak: {{ dampak }}</span>
        </p>
        <p class="b3 muted m-0">
          {{
            modal.mode === 'isi'
              ? 'Hanya untuk divisi yang belum dikonfirmasi saat pengumpulan ditutup. Tercatat di riwayat perubahan dengan nama dan alasan Anda.'
              : 'Revisi tercatat di riwayat perubahan dengan nama Anda, waktu, dan alasan. Label dihitung ulang otomatis.'
          }}
        </p>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busy" @click="dlg?.requestClose()">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="busy" @click="simpan">
          <i class="ri-save-line" aria-hidden="true"></i>{{ busy ? 'Menyimpan…' : modal?.mode === 'isi' ? 'Simpan sebagai analis' : 'Simpan revisi' }}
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
@media (max-width: 900px) {
  .kartu-3 {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
