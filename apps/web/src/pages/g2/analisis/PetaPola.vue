<script setup lang="ts">
/**
 * MVP-E4 · Peta jaringan dan pola (tim analis, langkah 3 dari 5).
 * - Angka tanpa nama (kartu jaringan, pola antardivisi, sebaran peran) dari GET /analisis/jaringan; selalu terbuka.
 * - Peta dengan identitas peserta terkunci sampai analis memilih keperluan + kode email (POST /analisis/jaringan/peta/buka);
 *   GET /analisis/jaringan/peta menjawab 403 'perlu_keperluan' bila sesi belum dibuka atau kedaluwarsa → gerbang tampil lagi.
 * - Peta SVG role="img" dengan ringkasan; jalur keyboard lewat "Cari orang" dan "Lihat sebagai tabel".
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, post } from '@/lib/api';
import { pastikanVerifikasiUlang } from '@/lib/verifikasi-ulang';
import { useToast } from '@/stores/toast';
import KeadaanAnalisis from './_komponen/KeadaanAnalisis.vue';
import PetaSvg from './_komponen/PetaSvg.vue';
import PetaIkonPeran from './_komponen/PetaIkonPeran.vue';
import { PERAN_URUT, labelPeran, type OrangPeta } from './_komponen/PetaBentuk';
import { IKON_KATEGORI, PILL_KATEGORI, angka, angka1, gabung, jam, persen, tglPendek, waktuLengkap, type Kategori } from './_komponen/format';

type Keadaan = 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';
type Cara = { median: boolean; sepertiga: boolean; permutasi: boolean; jumlah: number; p: number | null; q: number | null; z: number | null };
type DivisiPola = {
  id: string;
  nama: string;
  responden: number;
  anggota: number;
  kerapatanDalam: number | null;
  keLuarPerAnggota: number | null;
  indeksEI: number | null;
  kelipatanKerapatan: number | null;
  kelipatanKeLuar: number | null;
  cara: Cara;
  labelSilo: boolean;
  kategori: Kategori;
  labelKategori: string | null;
  lebihKeDalam: boolean;
  sifat: { nilai: string; label: string; status: string | null; statusLabel: string | null; oleh: string | null; pada: string | null; tervalidasi: boolean };
  pusatInformasi: { porsiSebutan: number | null; porsiPegawai: number; konsentrasiTeratas: number | null } | null;
  temuan: { kode: string; status: string }[];
  peran: { sentral: number; penjembatan: number; perantara: number; pinggiran: number };
};
type Jaringan = {
  kunci: string;
  label: string;
  titik: number;
  hubungan: number;
  perResponden: number | null;
  lintasDivisi: number | null;
  acuanAcak: number | null;
  timbalBalik: number | null;
  konsentrasi10: number;
  konsentrasi10TanpaKepala: number | null;
  gini: number;
  medianKerapatan: number | null;
  medianKeLuar: number | null;
  medianEI: number | null;
  peran: { sentral: number; penjembatan: number; perantara: number; pinggiran: number; orangKunci: number };
  berlapis: { porsi: number | null; perJumlahJaringan: number[]; pasangan: number } | null;
  pertanyaan: { code: string; text: string }[];
  divisi: DivisiPola[];
};
type Sesi = { keperluan: string; dibuka: string };
type Ringkasan = {
  keadaan: Keadaan;
  gelombang: { nama: string; tutup?: string | null; ditutupPada?: string | null };
  run?: { selesaiPada: string | null; otomatis: boolean; responden: number; diundang: number; sebagian: number; persen: number | null; versiMesin: string; versiAturan: string };
  parameter?: { batasPeran: number; aturanSilo: number; batasPinggiran: number; batasPegawaiBaruBulan: number; kelompokMinimal: number };
  pegawaiBaru?: number;
  jumlahDivisi?: number;
  banner?: { silo: { divisi: string; jaringan: string; cara: number; sifat: string | null }[]; pusat: { divisi: string; jaringan: string; porsi: number | null }[] };
  jaringan?: Jaringan[];
  identitas?: { kodeBerlaku: boolean; sampai: string | null; sesi: Sesi | null };
  keperluan?: { kunci: string; label: string }[];
};
type Peta = { jaringan: string; jaringanAda: string[]; orang: OrangPeta[]; garis: [number, number][]; sesi: Sesi };

const SESI_MENIT = 60;
const STATUS_TEMUAN: Record<string, string> = { perlu_ditinjau: 'perlu ditinjau', disetujui: 'disetujui', ditolak: 'ditolak' };
const NK = 'Bukan ukuran kinerja';
const TIDAK_BAKU = 'Tidak ada batas baku yang berlaku untuk semua ukuran organisasi, jadi angka ini tidak diberi warna.';

const toast = useToast();
const qc = useQueryClient();

// ---------------------------------------------------------------- ringkasan (tanpa nama)
const q = useQuery({
  queryKey: ['analisis', 'jaringan'],
  queryFn: () => get<Ringkasan>('/analisis/jaringan'),
  refetchInterval: (query) => (query.state.data?.keadaan === 'berjalan' ? 5000 : false),
});
const d = computed(() => q.data.value);
const run = computed(() => d.value?.run ?? null);
const par = computed(() => d.value?.parameter ?? { batasPeran: 0.1, aturanSilo: 3, batasPinggiran: 2, batasPegawaiBaruBulan: 3, kelompokMinimal: 5 });
const daftar = computed(() => d.value?.jaringan ?? []);
const nResponden = computed(() => run.value?.responden ?? 0);

const ei = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${angka(Math.abs(x))}`);
const kali = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${angka1(x)}×`);
const nilaiP = (p: number | null) => (p === null ? '–' : p < 0.001 ? '< 0,001' : angka(p, 3));

// ---------------------------------------------------------------- tab jaringan
const aktif = ref('');
watch(
  daftar,
  (js) => {
    if (!js.some((x) => x.kunci === aktif.value)) aktif.value = (js.find((x) => x.kunci === 'informasi') ?? js[0])?.kunci ?? '';
  },
  { immediate: true },
);
const j = computed(() => daftar.value.find((x) => x.kunci === aktif.value) ?? null);
const jGab = computed(() => daftar.value.find((x) => !!x.berlapis) ?? null);
const nJaringanDasar = computed(() => daftar.value.filter((x) => !x.berlapis && x.kunci !== 'gabungan').length);

async function tabKey(e: KeyboardEvent, idx: number) {
  const n = daftar.value.length;
  if (!n) return;
  let k = -1;
  if (e.key === 'ArrowRight') k = (idx + 1) % n;
  else if (e.key === 'ArrowLeft') k = (idx - 1 + n) % n;
  else if (e.key === 'Home') k = 0;
  else if (e.key === 'End') k = n - 1;
  if (k < 0) return;
  e.preventDefault();
  aktif.value = daftar.value[k].kunci;
  await nextTick();
  document.getElementById(`e4-tab-${aktif.value}`)?.focus();
}

// ---------------------------------------------------------------- banner
const banner = computed(() => {
  const b = d.value?.banner;
  if (!b) return null;
  const n = b.silo.length + b.pusat.length;
  const kalimat = [
    ...b.silo.map((s) => `${s.divisi} memenuhi ${s.cara} dari 3 cara uji di jaringan ${s.jaringan} dengan sifat kerja yang sudah ${s.sifat ?? 'dikonfirmasi'}.`),
    ...b.pusat.map((p) => `${p.divisi} menerima ${persen(p.porsi)} sebutan ${p.jaringan} dari divisi lain.`),
  ];
  return n
    ? {
        judul: `Pola siap dipakai untuk temuan: ${b.silo.length} divisi berpotensi silo, ${b.pusat.length} pusat informasi`,
        teks: `${kalimat.join(' ')} ${n === 1 ? 'Pola ini' : n === 2 ? 'Keduanya' : 'Semuanya'} sudah menjadi draf temuan.`,
      }
    : { judul: 'Belum ada pola antardivisi yang memenuhi aturan label', teks: 'Angka per divisi di bawah tetap bisa dibaca sebagai bahan pertanyaan pendalaman.' };
});

// ---------------------------------------------------------------- kartu angka jaringan
type Kartu = { kunci: string; label: string; nilai: string; unit: string; teks: string; cara: [string, string][] };
function rincianBerlapis(b: NonNullable<Jaringan['berlapis']>): string {
  const total = nJaringanDasar.value || b.perJumlahJaringan.length - 1;
  const bagian: string[] = [];
  for (let k = 2; k < b.perJumlahJaringan.length; k++) {
    const porsi = b.pasangan ? b.perJumlahJaringan[k] / b.pasangan : null;
    bagian.push(`${persen(porsi)} ${k === total ? (k === 3 ? 'di ketiganya' : 'di semua jaringan') : k === 2 ? 'di dua jaringan' : `di ${k} jaringan`}`);
  }
  return gabung(bagian);
}
const kartu = computed<Kartu[]>(() => {
  const x = j.value;
  if (!x) return [];
  const n = nResponden.value;
  const isGab = !!x.berlapis;
  const g = jGab.value?.berlapis ?? null;
  const pembandingHub = `${daftar.value.map((y) => `${y.label} ${angka(y.hubungan, 0)}`).join(' · ')} pasangan.`;
  const pembandingLintas = `${daftar.value.map((y) => `${y.label} ${persen(y.lintasDivisi)}`).join(' · ')}. Bila acak menurut ukuran divisi ≈ ${persen(x.acuanAcak)}; angka acak bukan target.`;
  return [
    {
      kunci: 'hub',
      label: 'Hubungan',
      nilai: angka(x.hubungan, 0),
      unit: 'pasangan',
      teks: isGab ? `Terhubung di minimal satu jaringan; rata-rata ${angka1(x.perResponden)} per responden (${n}).` : `Rata-rata ${angka1(x.perResponden)} per responden (${n}).`,
      cara: [
        ['Apa yang diukur', `Jumlah pasangan berarah unik (A memilih B) di jaringan ini dari ${n} jawaban lengkap. A ke B dan B ke A dihitung dua pasangan.`],
        ['Kapan wajar atau perlu perhatian', `${TIDAK_BAKU} Jumlah dipengaruhi batas pilihan per pertanyaan dan jumlah responden.`],
        ['Pembanding', pembandingHub],
        [NK, 'Lebih banyak hubungan tidak berarti lebih baik; ini gambaran cara orang bekerja.'],
      ],
    },
    {
      kunci: 'lintas',
      label: 'Hubungan lintas divisi',
      nilai: persen(x.lintasDivisi),
      unit: 'dari semua hubungan',
      teks: `Bila pilihan acak menurut ukuran divisi ≈ ${persen(x.acuanAcak)}. Lebih rendah itu wajar: tim banyak bekerja ke dalam.`,
      cara: [
        ['Apa yang diukur', 'Persentase hubungan yang menghubungkan dua orang dari divisi berbeda.'],
        ['Kapan wajar atau perlu perhatian', `${TIDAK_BAKU} Tim wajar lebih banyak berhubungan ke dalam. Perlu dibaca bila satu divisi jauh di bawah median ke luar per anggota (lihat Pola antardivisi).`],
        ['Pembanding', pembandingLintas],
        [NK, 'Tidak dipakai untuk menilai divisi atau orang.'],
      ],
    },
    {
      kunci: 'berlapis',
      label: 'Hubungan berlapis',
      nilai: isGab && x.berlapis ? persen(x.berlapis.porsi) : '—',
      unit: isGab ? 'pasangan' : '',
      teks: isGab && x.berlapis ? `${rincianBerlapis(x.berlapis)}.`.replace(/^./, (c) => c.toUpperCase()) : `Hanya di tab Gabungan: pasangan yang sama muncul di minimal 2 jaringan.`,
      cara: [
        ['Apa yang diukur', g ? `Persentase pasangan di Gabungan yang muncul di minimal 2 dari ${nJaringanDasar.value} jaringan: ${rincianBerlapis(g)}, total ${persen(g.porsi)}.` : 'Persentase pasangan di Gabungan yang muncul di minimal 2 jaringan.'],
        ['Kapan wajar atau perlu perhatian', `${TIDAK_BAKU} Hubungan berlapis biasanya lebih kuat dan tahan perubahan, tetapi bisa juga berarti beban bertumpu pada sedikit pasangan.`],
        ['Pembanding', 'Rincian dua dan tiga jaringan. Jaringan yang masuk gabungan dan batas minimal 2 jaringan diatur di Parameter.'],
        [NK, 'Tidak dipakai untuk memeringkat divisi atau orang, dan tidak diringkas menjadi skor tunggal 0–100.'],
      ],
    },
  ];
});

// ---------------------------------------------------------------- peta dengan identitas peserta
const terbuka = ref<boolean | null>(null);
const petaTerbuka = computed(() => terbuka.value ?? !!d.value?.identitas?.sesi);
const pesanGerbang = ref('');
const terakhirAktif = ref<number | null>(null);
const pq = useQuery({
  queryKey: computed(() => ['analisis', 'peta', aktif.value]),
  queryFn: async () => {
    const r = await get<Peta>(`/analisis/jaringan/peta?jaringan=${encodeURIComponent(aktif.value)}`);
    terakhirAktif.value = Date.now();
    return r;
  },
  enabled: computed(() => petaTerbuka.value && !!aktif.value && d.value?.keadaan === 'siap'),
  retry: false,
  refetchOnWindowFocus: false,
});
const peta = computed(() => (petaTerbuka.value ? (pq.data.value ?? null) : null));

function kunciLokal(pesan: string) {
  terbuka.value = false;
  pesanGerbang.value = pesan;
  terpilih.value = null;
  cari.value = '';
  asal.value = asal.value?.jenis === 'orang' ? null : asal.value;
  qc.removeQueries({ queryKey: ['analisis', 'peta'] });
}
watch(
  () => pq.error.value,
  (e) => {
    if (!(e instanceof ApiError)) return;
    if (e.code === 'perlu_keperluan') kunciLokal('Sesi peta sudah berakhir atau belum dibuka. Pilih keperluan, lalu verifikasi lagi untuk membuka peta. Angka tanpa nama tetap terbuka.');
    else if (e.code === 'perlu_verifikasi_ulang') kunciLokal('Verifikasi dibatalkan. Peta dengan identitas peserta tetap terkunci; angka tanpa nama tetap terbuka.');
  },
);

// Sisa waktu sesi: 60 menit sejak peta terakhir dimuat (server menyentuh sesi setiap peta dimuat).
const sekarang = ref(Date.now());
let jam30: ReturnType<typeof setInterval> | undefined;
onMounted(() => (jam30 = setInterval(() => (sekarang.value = Date.now()), 30_000)));
onBeforeUnmount(() => clearInterval(jam30));
const berakhirPada = computed(() => (terakhirAktif.value ? terakhirAktif.value + SESI_MENIT * 60_000 : null));
const sisaMenit = computed(() => (berakhirPada.value ? Math.min(SESI_MENIT, Math.max(0, Math.ceil((berakhirPada.value - sekarang.value) / 60_000))) : null));
watch(sisaMenit, (m) => {
  if (m === 0 && petaTerbuka.value) kunciLokal('Sesi peta berakhir setelah 60 menit tanpa aktivitas. Pilih keperluan dan verifikasi lagi untuk membuka peta. Angka tanpa nama tetap terbuka.');
});

// Gerbang keperluan + verifikasi
const keperluan = ref('');
const gDicoba = ref(false);
const gBusy = ref(false);
const gErr = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errKeperluan = computed(() => gErr.value.fields.keperluan || (gDicoba.value && !keperluan.value ? 'Pilih keperluan membuka peta.' : ''));
const kodeBerlaku = computed(() => !!d.value?.identitas?.kodeBerlaku);

async function bukaPeta() {
  if (gBusy.value) return;
  gDicoba.value = true;
  gErr.value = { fields: {} };
  if (!keperluan.value) {
    await nextTick();
    document.getElementById('f-keperluan')?.focus();
    return;
  }
  gBusy.value = true;
  try {
    const ok = await pastikanVerifikasiUlang();
    if (!ok) {
      gErr.value = { message: 'Verifikasi dibatalkan. Peta tetap terkunci; pilih Verifikasi dan buka peta untuk mencoba lagi.', fields: {} };
      return;
    }
    const r = await post<{ sesi: Sesi }>('/analisis/jaringan/peta/buka', { keperluan: keperluan.value });
    terbuka.value = true;
    pesanGerbang.value = '';
    gDicoba.value = false;
    terakhirAktif.value = Date.now();
    toast.show(`Peta dengan identitas peserta terbuka. Sesi berakhir otomatis setelah 60 menit tanpa aktivitas. Tercatat di riwayat akses dengan keperluan "${r.sesi.keperluan}".`, 7000);
    await qc.invalidateQueries({ queryKey: ['analisis'] });
  } catch (e) {
    gErr.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Peta belum bisa dibuka. Periksa koneksi Anda, lalu coba lagi.', fields: {} };
  } finally {
    gBusy.value = false;
  }
}

const kBusy = ref(false);
async function kunciPeta() {
  if (kBusy.value) return;
  kBusy.value = true;
  try {
    await post('/analisis/jaringan/peta/kunci');
    kunciLokal('');
    toast.show('Peta dikunci. Angka tanpa nama tetap terbuka; membuka peta lagi perlu keperluan dan kode email.');
    await qc.invalidateQueries({ queryKey: ['analisis', 'jaringan'] });
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Peta belum berhasil dikunci. Coba lagi.');
  } finally {
    kBusy.value = false;
  }
}

// Orang di peta
const orang = computed(() => peta.value?.orang ?? []);
const kunciPetaAktif = computed(() => peta.value?.jaringan ?? aktif.value);
const peranDi = (o: OrangPeta, k = kunciPetaAktif.value) => o.peran[k] ?? 'tanpa_peran';
const kunciOrang = (o: OrangPeta) => o.kode || `#${o.i}`;
const terpilih = ref<string | null>(null);
const orangTerpilih = computed(() => (terpilih.value ? (orang.value.find((o) => kunciOrang(o) === terpilih.value) ?? null) : null));
function pilih(o: OrangPeta | undefined) {
  if (o) terpilih.value = kunciOrang(o);
}
const pilihIndeks = (i: number) => pilih(orang.value.find((o) => o.i === i));

const urutDivisi = computed(() => (j.value?.divisi ?? daftar.value[0]?.divisi ?? []).map((x) => ({ id: x.id, nama: x.nama })));
const jumlahPeran = computed(() => {
  const c: Record<string, number> = {};
  for (const o of orang.value) c[peranDi(o)] = (c[peranDi(o)] ?? 0) + 1;
  return c;
});

// Cari orang
const cari = ref('');
const kata = computed(() =>
  cari.value
    .trim()
    .toLowerCase()
    .split(/[\s-]+/)
    .filter(Boolean),
);
const token = computed(() => new Map(orang.value.map((o) => [o.i, `${o.nama} ${o.kode} ${o.jabatan} ${o.divisi} ${o.departemen ?? ''}`.toLowerCase().split(/[\s\-·/&,()]+/).filter(Boolean)])));
const cocok = computed(() => (kata.value.length ? orang.value.filter((o) => kata.value.every((w) => (token.value.get(o.i) ?? []).some((t) => t.startsWith(w)))) : []));
const cocokIdx = computed(() => cocok.value.map((o) => o.i));
const hasilCari = computed(() => (kata.value.length ? cocok.value.slice(0, 6) : orang.value.filter((o) => o.orangKunci).slice(0, 6)));
const bantuCari = computed(() => {
  if (kata.value.length) return cocok.value.length ? `${cocok.value.length} cocok${cocok.value.length > 6 ? ', 6 pertama ditampilkan' : ''}; titik yang cocok disorot di peta.` : '';
  return hasilCari.value.length ? 'Orang kunci di jaringan ini:' : 'Ketik nama, kode, atau divisi.';
});

// Tabel orang (alternatif peta)
const tampilTabel = ref(false);
const barisTabel = computed(() => [...(kata.value.length ? cocok.value : orang.value)].sort((a, b) => a.divisi.localeCompare(b.divisi, 'id') || a.nama.localeCompare(b.nama, 'id')));

const ariaPeta = computed(() => {
  const p = peta.value;
  const x = j.value;
  if (!p || !x) return '';
  const per = new Map<string, number>();
  for (const o of p.orang) per.set(o.divisi, (per.get(o.divisi) ?? 0) + 1);
  const kel = [...per.entries()].map(([n, c]) => `${n} ${c} orang`).join(', ');
  const peran = PERAN_URUT.map((r) => `${jumlahPeran.value[r] ?? 0} ${labelPeran(r).toLowerCase()}`).join(', ');
  const sel = orangTerpilih.value ? ` Terpilih: ${orangTerpilih.value.nama}, ${labelPeran(peranDi(orangTerpilih.value)).toLowerCase()}.` : '';
  const cr = kata.value.length ? ` ${cocok.value.length} orang cocok dengan pencarian disorot.` : '';
  return `Peta jaringan ${x.label}: ${p.orang.length} orang dalam ${per.size} kelompok divisi (${kel}), ${p.garis.length} garis. Peran: ${peran}.${sel}${cr} Rincian per orang ada di tombol Lihat sebagai tabel.`;
});

const caraPeta = computed<[string, string][]>(() => [
  ['Apa yang diukur', 'Setiap titik satu orang, setiap garis satu hubungan di jaringan terpilih. Bentuk dan warna titik menunjukkan peran.'],
  ['Kapan wajar atau perlu perhatian', 'Kelompok yang hanya terhubung lewat 1–2 orang rawan bila orang itu pindah atau sibuk.'],
  ['Pembanding', `Peran = ${persen(par.value.batasPeran)} teratas per jaringan, ditetapkan sebelum melihat data dan diuji jackknife. Daftar, bukan peringkat.`],
  [NK, `Pinggiran tidak otomatis negatif. Pegawai baru tidak pernah diberi label pinggiran (gelombang ini: ${d.value?.pegawaiBaru ?? 0} pegawai baru).`],
]);

// ---------------------------------------------------------------- pola antardivisi
const caraPola = computed<[string, string][]>(() => {
  const x = j.value;
  const nDiv = x?.divisi.length ?? 0;
  return [
    [
      'Apa yang diukur',
      'Kerapatan dalam = bagian dari semua pasangan yang mungkin di dalam divisi yang benar-benar terhubung (0–1); di layar pembaca disebut "kerapatan interaksi". Ke luar per anggota = rata-rata hubungan ke divisi lain per responden. Indeks E-I = (hubungan ke luar − hubungan ke dalam) ÷ semua hubungan anggota divisi, dari −1 (semua ke dalam) sampai +1 (semua ke luar); pembaca tidak melihat angkanya, hanya "terbuka ke luar" atau "terbatas ke luar".',
    ],
    [
      'Kapan wajar atau perlu perhatian',
      `Label "berpotensi silo" (di layar pembaca: "cenderung tertutup ke luar kelompoknya") hanya bila ketiga cara sepakat: (1) aturan median: kerapatan ≥ 1,5 × median dan ke luar ≤ ⅔ × median; (2) aturan sepertiga: kerapatan di sepertiga teratas dan ke luar di sepertiga terbawah; (3) uji permutasi 2.000 kelompok acak, z ≤ −2, tidak pernah dipakai sendirian. Ditambah sifat kerja "saling bergantung dengan divisi lain" yang sudah dikonfirmasi. Kode warna kecenderungan ke dalam: Perlu perhatian utama bila indeks E-I lebih ke dalam daripada pola acak untuk ukuran divisinya (uji permutasi cara 3, dikoreksi Benjamini–Hochberg karena ${nDiv} divisi diuji sekaligus, tingkat temuan keliru 5%), aturan median terpenuhi, dan sifat kerja menuntut kerja lintas divisi. Perlu perhatian bila lebih ke dalam tetapi sifat kerja tidak menuntut kerja lintas divisi, atau pola mengarah ke sana tetapi belum lolos uji (dugaan). Baik bila tidak lebih ke dalam daripada pola acak.`,
    ],
    ['Pembanding', `Median ${nDiv} divisi: kerapatan ${angka(x?.medianKerapatan)} dan ke luar ${angka1(x?.medianKeLuar)}. Kolom Pembanding menunjukkan kelipatan terhadap median.`],
    [NK, 'Rapat di dalam itu wajar dan tidak perlu dikurangi. Label adalah bahan pertanyaan pendalaman, bukan penilaian divisi.'],
  ];
});
function labelPola(x: DivisiPola) {
  if (x.labelSilo) return `berpotensi silo · ${x.cara.jumlah}/3 · sifat kerja ${x.sifat.statusLabel ?? 'dikonfirmasi'}`;
  return `${x.cara.jumlah}/3${x.pusatInformasi ? ' · pusat informasi' : ''}`;
}
function catatanPola(x: DivisiPola): string[] {
  const out: string[] = [];
  if (x.labelSilo) out.push(`Sifat kerja "${x.sifat.label}" ${x.sifat.statusLabel ?? ''}${x.sifat.oleh ? ` ${x.sifat.oleh}` : ''}${x.sifat.pada ? `, ${tglPendek(x.sifat.pada)}` : ''}`.replace(/\s+/g, ' ').trim());
  if (x.pusatInformasi) out.push(`${persen(x.pusatInformasi.porsiSebutan)} sebutan ${j.value?.label ?? ''} dari divisi lain mengarah ke ${x.nama}`);
  if (x.temuan.length) out.push(`Temuan: ${x.temuan.map((t) => `${t.kode} (${STATUS_TEMUAN[t.status] ?? t.status})`).join(', ')}`);
  return out;
}
const pillPola = (x: DivisiPola) => (x.kategori ? PILL_KATEGORI[x.kategori] : 'pill-neutral');
const ikonPola = (x: DivisiPola) => (x.kategori ? IKON_KATEGORI[x.kategori] : 'ri-subtract-line');
const teksKategori = (x: DivisiPola) => x.labelKategori ?? 'Tanpa kode warna';

// ---------------------------------------------------------------- sebaran peran
const caraSebaran = computed<[string, string][]>(() => {
  const x = j.value;
  return [
    ['Apa yang diukur', `Jumlah orang per peran di tiap divisi (jaringan ${x?.label ?? ''}), dan seberapa terpusat sebutan pada sedikit orang.`],
    [
      'Kapan wajar atau perlu perhatian',
      `${TIDAK_BAKU} ${persen(par.value.batasPeran)} teratas menerima ${persen(x?.konsentrasi10)} sebutan (${persen(x?.konsentrasi10TanpaKepala)} bila kepala divisi tidak dihitung). Makin tinggi, makin bergantung pada sedikit orang. Warna ketergantungan per unit (orang kunci, uji permutasi) ada di temuan, di Validasi temuan.`,
    ],
    ['Pembanding', `Bila merata, ${persen(par.value.batasPeran)} teratas menerima ${persen(par.value.batasPeran)}. Gini ${angka(x?.gini)}: 0 berarti merata, 1 berarti semua sebutan ke satu orang.`],
    [NK, `Pinggiran (paling banyak ${par.value.batasPinggiran} rekan) tidak otomatis negatif; bisa karena pekerjaannya mandiri atau shift. Pegawai baru: ${d.value?.pegawaiBaru ?? 0}.`],
  ];
});

// ---------------------------------------------------------------- laci asal angka
type Asal = { jenis: 'orang' } | { jenis: 'divisi'; id: string };
const asal = ref<Asal | null>(null);
const asalIsi = computed(() => {
  const a = asal.value;
  const x = j.value;
  const r = run.value;
  if (!a || !x || !r) return null;
  const pertanyaan = x.pertanyaan.map((p) => `${p.code} "${p.text}"`);
  const kode = x.pertanyaan.map((p) => p.code);
  const versi = { h: 'Versi aturan', baris: [`Aturan v${r.versiAturan} · mesin hitung v${r.versiMesin} · dihitung ${waktuLengkap(r.selesaiPada)}.`] };
  const nDiv = x.divisi.length;
  if (a.jenis === 'orang') {
    const o = orangTerpilih.value;
    if (!o) return null;
    return {
      judul: `${o.nama} · ${x.label}`,
      sub: 'Peran dan angka "Dipilih rekan" di panel orang',
      bagian: [
        { h: 'Pertanyaan sumber', baris: pertanyaan },
        {
          h: 'Rumus',
          baris: [
            `Dipilih rekan = jumlah rekan berbeda yang memilih orang ini lewat ${gabung(kode)}; satu pasangan berarah dihitung sekali. Persentil = persentase responden dengan sebutan lebih sedikit.`,
            `Penghubung sentral: paling banyak dipilih. Penjembatan batas: paling banyak menghubungkan divisi berbeda. Perantara informasi: paling sering berada di jalur terpendek antarorang. Pinggiran: paling banyak ${par.value.batasPinggiran} rekan.`,
            'Di layar pembaca (manajemen, HR manager, kepala divisi) keempat peran ini ditulis: paling sering dipilih rekan, jembatan antarkelompok, penyambung jalur informasi, dan sedikit terhubung.',
          ],
        },
        {
          h: 'Ambang',
          baris: [
            `${persen(par.value.batasPeran)} teratas per jaringan, ditetapkan sebelum melihat data. Pinggiran: paling banyak ${par.value.batasPinggiran} rekan, tidak untuk pegawai baru (kurang dari ${par.value.batasPegawaiBaruBulan} bulan).`,
            'Diuji jackknife, jadi ditampilkan sebagai daftar, bukan peringkat.',
          ],
        },
        { h: 'Jumlah responden', baris: [`${r.responden} jawaban lengkap dari ${r.diundang} diundang (${angka1(r.persen)}%). ${r.sebagian} jawaban sebagian dihitung sebagai tidak mengisi.`] },
        versi,
      ],
      cara: [] as { label: string; ok: boolean; detail: string }[],
    };
  }
  const v = x.divisi.find((y) => y.id === a.id);
  if (!v) return null;
  const mk = x.medianKerapatan;
  const ml = x.medianKeLuar;
  const kodeWarna =
    v.kategori === 'alert'
      ? `Perlu perhatian utama. Indeks E-I ${ei(v.indeksEI)}: lebih ke dalam daripada pola acak untuk ukuran divisi ini (q = ${nilaiP(v.cara.q)} setelah koreksi untuk ${nDiv} divisi), aturan median terpenuhi, dan sifat kerja menuntut kerja lintas divisi.`
      : v.kategori === 'perlu_perhatian'
        ? `Perlu perhatian. Indeks E-I ${ei(v.indeksEI)}: lebih ke dalam daripada pola acak tetapi sifat kerja tidak menuntut kerja lintas divisi, atau pola mengarah ke sana tetapi belum lolos uji.`
        : v.kategori === 'baik'
          ? `Baik. Indeks E-I ${ei(v.indeksEI)}: tidak lebih ke dalam daripada pola acak untuk ukuran divisi ini setelah koreksi untuk ${nDiv} divisi.`
          : `Tanpa kode warna. Indeks E-I ${ei(v.indeksEI)}: belum ada dasar pembanding yang cukup untuk divisi ini.`;
  const sifat = `${v.sifat.label}${v.sifat.statusLabel ? ` · ${v.sifat.statusLabel}` : ''}${v.sifat.oleh ? ` ${v.sifat.oleh}` : ''}${v.sifat.pada ? `, ${tglPendek(v.sifat.pada)}` : ''}`;
  const catatan = catatanPola(v).filter((c) => !c.startsWith('Sifat kerja'));
  const bagian = [
    { h: 'Pertanyaan sumber', baris: pertanyaan },
    { h: 'Kode warna', baris: [kodeWarna] },
    {
      h: 'Rumus',
      baris: [
        `Kerapatan dalam = hubungan di dalam divisi ÷ semua pasangan yang mungkin di divisi itu. ${v.nama}: ${angka(v.kerapatanDalam)} (median ${angka(mk)}; ${kali(v.kelipatanKerapatan)}).`,
        `Ke luar per anggota = hubungan ke divisi lain ÷ responden divisi. ${v.nama}: ${angka1(v.keLuarPerAnggota)} (median ${angka1(ml)}; ${kali(v.kelipatanKeLuar)}).`,
      ],
    },
    { h: 'Ambang', baris: [`Label hanya bila ${par.value.aturanSilo} dari 3 cara uji terpenuhi dan sifat kerja "saling bergantung dengan divisi lain" sudah dikonfirmasi.`, `Sifat kerja: ${sifat}.`] },
    ...(catatan.length ? [{ h: 'Catatan', baris: catatan }] : []),
    { h: 'Jumlah responden', baris: [`${v.nama}: ${v.responden} responden dari ${v.anggota} anggota. Organisasi: ${r.responden} jawaban lengkap dari ${r.diundang} diundang.`] },
    versi,
  ];
  const c1 =
    v.kerapatanDalam !== null && v.keLuarPerAnggota !== null && mk !== null && ml !== null
      ? `Kerapatan ${angka(v.kerapatanDalam)}, ${v.kerapatanDalam >= 1.5 * mk ? 'di atas' : 'di bawah'} 1,5 × median ${angka(mk)} = ${angka(1.5 * mk)}; ke luar ${angka1(v.keLuarPerAnggota)}, ${v.keLuarPerAnggota <= (2 / 3) * ml ? 'di bawah' : 'di atas'} ⅔ × median ${angka1(ml)} ≈ ${angka1((2 / 3) * ml)}.`
      : 'Angka belum lengkap untuk divisi ini.';
  return {
    judul: `Label ${v.nama} · ${x.label}`,
    sub: `${teksKategori(v)} · ${v.labelSilo ? 'berpotensi silo' : 'tanpa label silo'} · ${v.cara.jumlah} dari 3 cara uji${v.sifat.tervalidasi ? ' · sifat kerja dikonfirmasi' : ''}`,
    bagian,
    cara: [
      { label: 'Cara 1 · aturan median', ok: v.cara.median, detail: c1 },
      {
        label: 'Cara 2 · aturan sepertiga',
        ok: v.cara.sepertiga,
        detail: v.cara.sepertiga ? `Kerapatan di sepertiga teratas dan ke luar di sepertiga terbawah dari ${nDiv} divisi.` : 'Tidak sekaligus di sepertiga teratas kerapatan dan sepertiga terbawah ke luar.',
      },
      {
        label: 'Cara 3 · uji permutasi',
        ok: v.cara.permutasi,
        detail: `2.000 kelompok acak: z = ${v.cara.z === null ? '–' : ei(v.cara.z)}, p = ${nilaiP(v.cara.p)}${v.cara.q !== null ? `, q = ${nilaiP(v.cara.q)}` : ''}; batas z ≤ −2. Tidak pernah dipakai sendirian.`,
      },
    ],
  };
});

// ---------------------------------------------------------------- keadaan belum siap
const jBusy = ref(false);
const jErr = ref('');
async function jalankan() {
  if (jBusy.value) return;
  jBusy.value = true;
  jErr.value = '';
  try {
    await post('/analisis/jalankan');
    await qc.invalidateQueries({ queryKey: ['analisis'] });
  } catch (e) {
    jErr.value = e instanceof ApiError ? e.message : 'Analisis belum berhasil dijalankan. Coba lagi.';
  } finally {
    jBusy.value = false;
  }
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis', to: '/analisis' }, { label: 'Peta dan pola' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat peta jaringan</span>
      <div class="skeleton" style="height: 32px; width: 40%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 360px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Peta belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi. Pembukaan yang gagal tidak dicatat sebagai akses.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <h1 class="h1">Peta jaringan dan pola</h1>
        <p v-if="run" class="b2 m-0 tnum">
          Dihitung {{ run.otomatis ? 'otomatis ' : '' }}{{ waktuLengkap(run.selesaiPada) }} dari {{ run.responden }} jawaban lengkap · mesin hitung v{{ run.versiMesin }}
        </p>
      </header>

      <!-- keadaan belum siap -->
      <template v-if="d.keadaan !== 'siap'">
        <section v-if="d.keadaan === 'belum_ditutup'" class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="e4-kosong">
          <h2 id="e4-kosong" class="h2 flex items-center gap-2"><i class="ri-time-line" aria-hidden="true" style="font-size: 24px"></i>Metrik dihitung setelah pengumpulan ditutup</h2>
          <p class="b2 m-0">Peta dan pola muncul otomatis setelah pengumpulan ditutup dan uji kualitas selesai.</p>
          <RouterLink to="/admin/pemantauan" class="btn btn-secondary" style="min-height: 44px"><i class="ri-bar-chart-box-line" aria-hidden="true"></i>Buka Pemantauan</RouterLink>
        </section>
        <section v-else-if="d.keadaan === 'belum_dijalankan'" class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="e4-kosong">
          <h2 id="e4-kosong" class="h2 flex items-center gap-2"><i class="ri-play-circle-line" aria-hidden="true" style="font-size: 24px"></i>Analisis belum dijalankan</h2>
          <p class="b2 m-0">Peta dan pola muncul setelah sebelas uji kualitas dan perhitungan metrik jaringan dijalankan di Ruang analisis.</p>
          <RouterLink to="/analisis" class="btn btn-secondary" style="min-height: 44px"><i class="ri-dashboard-line" aria-hidden="true"></i>Buka Ruang analisis</RouterLink>
        </section>
        <KeadaanAnalisis v-else :keadaan="d.keadaan" layar="ruang" :tutup="d.gelombang.tutup ?? null" :busy="jBusy" @jalankan="jalankan" />
        <p v-if="jErr" class="error-text m-0" role="alert">{{ jErr }}</p>
      </template>

      <template v-else>
        <!-- Banner -->
        <section v-if="banner" class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" aria-labelledby="e4-banner">
          <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
            <h2 id="e4-banner" class="h2">{{ banner.judul }}</h2>
            <p class="b2 m-0">{{ banner.teks }}</p>
          </div>
          <RouterLink to="/analisis/temuan" class="btn btn-secondary" style="min-height: 44px"><i class="ri-checkbox-multiple-line" aria-hidden="true"></i>Buka validasi temuan</RouterLink>
        </section>

        <section v-if="!daftar.length" class="card flex flex-col items-start gap-3" style="padding: 24px">
          <h2 class="h2 flex items-center gap-2"><i class="ri-inbox-line" aria-hidden="true" style="font-size: 24px"></i>Belum ada jaringan yang dihitung</h2>
          <p class="b2 m-0">Jalankan ulang analisis di Ruang analisis bila jaringan belum muncul.</p>
          <RouterLink to="/analisis" class="btn btn-secondary" style="min-height: 44px"><i class="ri-dashboard-line" aria-hidden="true"></i>Buka Ruang analisis</RouterLink>
        </section>

        <template v-else>
          <!-- Tab jaringan -->
          <div role="tablist" aria-label="Jaringan" class="flex flex-wrap gap-2">
            <button
              v-for="(x, idx) in daftar"
              :id="`e4-tab-${x.kunci}`"
              :key="x.kunci"
              type="button"
              role="tab"
              class="btn btn-sm e4-tab"
              :class="x.kunci === aktif ? 'e4-tab-on' : 'btn-ghost'"
              :aria-selected="x.kunci === aktif"
              :tabindex="x.kunci === aktif ? 0 : -1"
              aria-controls="e4-netpanel"
              style="min-height: 44px"
              @click="aktif = x.kunci"
              @keydown="tabKey($event, idx)"
            >
              {{ x.label }}
            </button>
          </div>

          <div v-if="j" id="e4-netpanel" role="tabpanel" :aria-labelledby="`e4-tab-${j.kunci}`" class="flex flex-col gap-6">
            <!-- KPI -->
            <section class="kartu-3" aria-label="Ringkasan jaringan">
              <div v-for="k in kartu" :key="k.kunci" class="kpi flex flex-col gap-2" style="min-width: 0">
                <span class="b2s">{{ k.label }}</span>
                <div class="flex items-baseline gap-2 flex-wrap">
                  <span class="h1 tnum">{{ k.nilai }}</span><span v-if="k.unit" class="b2 muted">{{ k.unit }}</span>
                </div>
                <p class="b2 m-0 tnum">{{ k.teks }}</p>
                <CaraMembaca :judul="k.label" :isi="k.cara" />
              </div>
            </section>

            <!-- Peta: gerbang keperluan + verifikasi -->
            <section v-if="!petaTerbuka" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e4-gate-h">
              <div class="flex items-start gap-3">
                <i class="ri-lock-2-line" aria-hidden="true" style="font-size: 24px; color: var(--action)"></i>
                <div class="flex flex-col gap-2">
                  <h2 id="e4-gate-h" class="h2">Verifikasi lewat email untuk membuka peta dengan identitas peserta</h2>
                  <p class="b2 m-0">
                    {{
                      kodeBerlaku
                        ? `Peta ini memuat nama dan peran setiap orang. Kode email Anda masih berlaku sampai pukul ${jam(d.identitas?.sampai)} WIB; pilih keperluan untuk membuka peta.`
                        : 'Peta ini memuat nama dan peran setiap orang. Karena belum dibuka dalam 60 menit terakhir, Anda perlu memasukkan kode dari email.'
                    }}
                  </p>
                </div>
              </div>
              <p v-if="pesanGerbang" class="info flex items-start gap-2 m-0" role="status" aria-live="polite">
                <i class="ri-time-line" aria-hidden="true" style="font-size: 20px"></i>{{ pesanGerbang }}
              </p>
              <p v-if="!kodeBerlaku" class="b2 m-0">
                Setelah Anda memilih Verifikasi dan buka peta, kode 6 angka dikirim ke email Anda. Di ponsel, kode biasanya muncul di atas keyboard dan bisa diisi otomatis. Tidak perlu memasang aplikasi apa pun.
              </p>
              <ErrorSummary v-if="gErr.message || Object.keys(gErr.fields).length" :message="gErr.message" :fields="gErr.fields" :labels="{ keperluan: 'Keperluan' }" />
              <form class="flex flex-col gap-4" novalidate @submit.prevent="bukaPeta">
                <div class="flex flex-col gap-1" style="max-width: 480px">
                  <label class="label" for="f-keperluan">Keperluan membuka peta dengan identitas peserta</label>
                  <select
                    id="f-keperluan"
                    v-model="keperluan"
                    :class="['field', errKeperluan ? 'field-error' : '']"
                    :aria-invalid="!!errKeperluan"
                    :aria-describedby="errKeperluan ? 'f-keperluan-err f-keperluan-h' : 'f-keperluan-h'"
                    style="min-height: 44px"
                  >
                    <option value="">Pilih keperluan</option>
                    <option v-for="k in d.keperluan ?? []" :key="k.kunci" :value="k.kunci">{{ k.label }}</option>
                  </select>
                  <p v-if="errKeperluan" id="f-keperluan-err" class="error-text m-0">{{ errKeperluan }}</p>
                  <span id="f-keperluan-h" class="help">Dicatat bersama nama Anda dan waktunya di riwayat akses.</span>
                </div>
                <div>
                  <button type="submit" class="btn btn-primary" style="min-height: 44px">
                    <i class="ri-shield-keyhole-line" aria-hidden="true"></i>{{ gBusy ? 'Membuka…' : kodeBerlaku ? 'Buka peta' : 'Verifikasi dan buka peta' }}
                  </button>
                </div>
              </form>
              <p class="b3 muted flex items-start gap-2 m-0">
                <i class="ri-history-line" aria-hidden="true" style="font-size: 16px"></i>Setiap pembukaan peta dengan identitas peserta tercatat di riwayat akses. Sesi data dengan identitas peserta berakhir otomatis setelah 60 menit tanpa aktivitas.
              </p>
              <div class="section flex flex-col gap-1">
                <span class="b2s">Sambil menunggu</span>
                <span class="b2">Angka per divisi, pola antardivisi, dan jumlah orang per peran di bawah tidak memuat nama, jadi tetap terbuka tanpa verifikasi.</span>
              </div>
            </section>

            <!-- Peta dengan identitas peserta -->
            <section v-else class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e4-map-h">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-col gap-1" style="flex: 1 1 360px; min-width: 0">
                  <h2 id="e4-map-h" class="h2">Peta jaringan dengan identitas peserta · {{ j.label }}</h2>
                  <p class="b2 muted m-0">Pilih titik atau cari orang untuk melihat peran dan asal angkanya. Bentuk dan warna menunjukkan peran.</p>
                </div>
                <div class="flex flex-col items-start gap-1" style="min-width: 0; max-width: 100%">
                  <span class="pill pill-brand" style="white-space: normal"><i class="ri-shield-check-line" aria-hidden="true"></i>Terverifikasi · sesi berakhir setelah 60 menit tanpa aktivitas</span>
                  <span v-if="peta" class="b3 muted tnum">Keperluan: {{ peta.sesi.keperluan }} · dibuka pukul {{ jam(peta.sesi.dibuka) }} WIB</span>
                  <span v-if="sisaMenit !== null && berakhirPada" class="b3 muted tnum" aria-live="polite">
                    Sisa sekitar {{ sisaMenit }} menit bila tidak ada aktivitas (sampai pukul {{ jam(new Date(berakhirPada)) }} WIB)
                  </span>
                  <span class="b3 muted">Setiap pembukaan peta dengan identitas peserta tercatat di riwayat akses</span>
                </div>
              </div>

              <div class="flex flex-wrap items-start gap-2">
                <CaraMembaca judul="Peta jaringan" :isi="caraPeta" />
                <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" :aria-expanded="tampilTabel" aria-controls="e4-maptbl" :disabled="!peta" @click="tampilTabel = !tampilTabel">
                  <i class="ri-table-line" aria-hidden="true"></i>{{ tampilTabel ? 'Sembunyikan tabel' : 'Lihat sebagai tabel' }}
                </button>
                <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="kunciPeta">
                  <i class="ri-lock-line" aria-hidden="true"></i>{{ kBusy ? 'Mengunci…' : 'Kunci peta sekarang' }}
                </button>
              </div>

              <!-- memuat / gagal peta -->
              <div v-if="pq.isPending.value || (pq.isFetching.value && !peta)" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
                <span class="sr-only" role="status">Memuat peta jaringan</span>
                <div class="skeleton" style="height: 420px"></div>
              </div>
              <div v-else-if="pq.isError.value && !peta" class="section flex flex-col items-start gap-2" role="alert">
                <span class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>Peta belum bisa dimuat</span>
                <span class="b2">Periksa koneksi Anda, lalu coba lagi. Pembukaan yang gagal tidak dicatat sebagai akses.</span>
                <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="pq.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
              </div>
              <div v-else-if="peta && !peta.orang.length" class="section b2">Belum ada orang di peta jaringan ini.</div>

              <div v-else-if="peta" class="peta-grid">
                <div class="flex flex-col gap-3" style="min-width: 0">
                  <div class="section" style="background: var(--bg-light); padding: 8px">
                    <PetaSvg
                      :orang="peta.orang"
                      :garis="peta.garis"
                      :kunci="kunciPetaAktif"
                      :urut-divisi="urutDivisi"
                      :terpilih="orangTerpilih?.i ?? null"
                      :cocok="cocokIdx"
                      :ringkasan="ariaPeta"
                      @pilih="pilihIndeks"
                    />
                  </div>
                  <div class="flex flex-wrap gap-x-4 gap-y-2 b3" aria-label="Legenda peran" role="list">
                    <span v-for="r in PERAN_URUT" :key="r" role="listitem" class="flex items-center gap-1 tnum">
                      <PetaIkonPeran :peran="r" />{{ labelPeran(r) }}{{ r === 'pinggiran' ? `, paling banyak ${par.batasPinggiran} rekan` : '' }} ({{ jumlahPeran[r] ?? 0 }})
                    </span>
                    <span role="listitem" class="flex items-center gap-1 tnum"><PetaIkonPeran peran="tanpa_peran" />Tanpa peran ({{ jumlahPeran.tanpa_peran ?? 0 }})</span>
                    <span role="listitem" class="flex items-center gap-1">
                      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false"><circle cx="9" cy="9" r="6.5" fill="none" stroke-width="2.5" style="stroke: var(--text-black)" /></svg>Terpilih · garis teal = hubungannya
                    </span>
                    <span role="listitem" class="flex items-center gap-1">
                      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false"><circle cx="9" cy="9" r="6.5" fill="none" stroke-width="2" style="stroke: var(--status-info-text)" /></svg>Cocok dengan pencarian
                    </span>
                  </div>
                  <p class="b3 muted m-0 tnum">
                    {{ peta.orang.length }} orang di peta ({{ peta.orang.filter((o) => o.responden).length }} responden; yang tidak mengisi tetap muncul bila dipilih rekan) · {{ peta.garis.length }} garis tanpa arah. Peran =
                    {{ persen(par.batasPeran) }} teratas per jaringan, diuji jackknife; daftar, bukan peringkat.
                  </p>

                  <div v-if="tampilTabel" id="e4-maptbl" class="table-scroll" style="position: relative">
                    <table class="t">
                      <caption class="b2s" style="text-align: left; padding: 0 0 8px">
                        Orang di peta · {{ j.label }} · {{ barisTabel.length }} orang{{ kata.length ? ' cocok dengan pencarian' : '' }}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Nama</th>
                          <th scope="col">Divisi / departemen</th>
                          <th scope="col">Peran di jaringan ini</th>
                          <th scope="col" class="num">Rekan setim</th>
                          <th scope="col" class="num">Rekan di luar divisi</th>
                          <th scope="col" class="num">Dipilih rekan</th>
                          <th scope="col" class="num">Persentil</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="o in barisTabel" :key="o.i">
                          <th scope="row" style="font-weight: 400; background: transparent; border-bottom: 1px solid var(--line-grey); padding: 12px 8px">
                            <button
                              type="button"
                              class="link b2s text-left"
                              style="min-height: 44px; background: none; border: 0; padding: 0; cursor: pointer"
                              :aria-pressed="orangTerpilih?.i === o.i"
                              @click="pilih(o)"
                            >
                              {{ o.nama }}
                            </button>
                            <div class="b3 muted tnum">{{ o.kode }}{{ o.jabatan ? ` · ${o.jabatan}` : '' }}</div>
                          </th>
                          <td class="b2">{{ o.divisi }}{{ o.departemen && o.departemen !== o.divisi ? ` / ${o.departemen}` : '' }}</td>
                          <td>
                            <span class="flex items-center gap-1 b2"><PetaIkonPeran :peran="peranDi(o)" />{{ labelPeran(peranDi(o)) }}</span>
                          </td>
                          <td class="num">{{ Math.max(0, o.rekan - o.rekanLuar) }}</td>
                          <td class="num">{{ o.rekanLuar }}</td>
                          <td class="num">{{ o.masuk }}</td>
                          <td class="num">{{ o.persentil ?? '–' }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <aside class="flex flex-col gap-4" style="min-width: 0" aria-labelledby="e4-p-name">
                  <div class="flex flex-col gap-1">
                    <label class="label" for="e4-q">Cari orang</label>
                    <input id="e4-q" v-model="cari" type="search" class="field" placeholder="Nama, kode, atau divisi" aria-describedby="e4-q-h" style="min-height: 44px" />
                    <span id="e4-q-h" class="help" aria-live="polite">{{ bantuCari }}</span>
                    <ul class="flex flex-col gap-1 m-0 p-0" style="list-style: none">
                      <li v-for="o in hasilCari" :key="o.i">
                        <button
                          type="button"
                          class="section flex flex-col items-start w-full text-left"
                          :class="{ 'e4-pilih-on': orangTerpilih?.i === o.i }"
                          style="min-height: 44px; cursor: pointer; padding: 8px 12px"
                          :aria-pressed="orangTerpilih?.i === o.i"
                          @click="pilih(o)"
                        >
                          <span class="b2s">{{ o.nama }}</span>
                          <span class="b3 muted">{{ o.jabatan ? `${o.jabatan} · ` : '' }}{{ o.divisi }}</span>
                        </button>
                      </li>
                    </ul>
                    <span v-if="kata.length && !cocok.length" class="b2 muted">Tidak ada yang cocok. Coba nama depan, kode SC-xxxx, atau nama divisi.</span>
                  </div>

                  <div class="section flex flex-col gap-3" style="background: var(--bg-light)" aria-live="polite">
                    <div class="flex flex-col gap-1">
                      <span class="b3s muted">Orang terpilih</span>
                      <h3 id="e4-p-name" class="h3 m-0">{{ orangTerpilih?.nama ?? 'Belum ada yang dipilih' }}</h3>
                      <span v-if="orangTerpilih" class="b3 muted tnum">{{ orangTerpilih.kode }}{{ orangTerpilih.jabatan ? ` · ${orangTerpilih.jabatan}` : '' }}</span>
                    </div>
                    <p v-if="!orangTerpilih" class="b2 m-0">Pilih titik di peta, hasil pencarian, atau nama di tabel untuk melihat peran dan asal angkanya.</p>
                    <template v-else>
                      <dl class="grid gap-2 m-0 b2" style="grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)">
                        <dt class="muted">Divisi / departemen</dt>
                        <dd class="m-0 text-right">{{ orangTerpilih.divisi }}{{ orangTerpilih.departemen ? ` / ${orangTerpilih.departemen}` : '' }}</dd>
                        <dt class="muted">Cabang</dt>
                        <dd class="m-0 text-right">{{ orangTerpilih.cabang ?? '—' }}</dd>
                        <dt class="muted">Rekan setim (divisi sama)</dt>
                        <dd class="m-0 text-right tnum">{{ Math.max(0, orangTerpilih.rekan - orangTerpilih.rekanLuar) }}</dd>
                        <dt class="muted">Rekan di luar divisi</dt>
                        <dd class="m-0 text-right tnum">{{ orangTerpilih.rekanLuar }}</dd>
                        <dt class="muted">Dipilih rekan</dt>
                        <dd class="m-0 text-right tnum">{{ orangTerpilih.masuk }}{{ orangTerpilih.persentil !== null ? ` · persentil ${orangTerpilih.persentil}` : '' }}</dd>
                        <dt class="muted">Pegawai baru</dt>
                        <dd class="m-0 text-right">{{ orangTerpilih.pegawaiBaru ? 'Ya' : 'Tidak' }}</dd>
                        <dt class="muted">Mengisi survei</dt>
                        <dd class="m-0 text-right">{{ orangTerpilih.responden ? 'Ya' : 'Tidak, muncul karena dipilih rekan' }}</dd>
                      </dl>
                      <div class="flex flex-col gap-1">
                        <span class="b3s muted">Peran per jaringan</span>
                        <div v-for="x in daftar" :key="x.kunci" class="flex items-center justify-between gap-2">
                          <span :class="x.kunci === aktif ? 'b2s' : 'b2 muted'">{{ x.label }}</span>
                          <span class="flex items-center gap-1 b2"><PetaIkonPeran :peran="peranDi(orangTerpilih, x.kunci)" />{{ labelPeran(peranDi(orangTerpilih, x.kunci)) }}</span>
                        </div>
                      </div>
                      <p v-if="orangTerpilih.orangKunci" class="b3 m-0 flex items-start gap-1"><i class="ri-user-star-line" aria-hidden="true"></i>Orang kunci di jaringan ini.</p>
                      <p v-if="peranDi(orangTerpilih) === 'pinggiran'" class="b3 muted m-0">
                        Pinggiran tidak otomatis negatif: bisa karena pekerjaannya mandiri atau bergiliran shift. Baca bersama sifat kerja dan wawancara.
                      </p>
                      <button type="button" class="btn btn-ghost btn-sm self-start" style="min-height: 44px; padding-left: 0" @click="asal = { jenis: 'orang' }">
                        <i class="ri-file-search-line" aria-hidden="true"></i>Lihat asal angka
                      </button>
                    </template>
                  </div>
                </aside>
              </div>
            </section>

            <!-- Pola antardivisi -->
            <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e4-pola-h">
              <div class="flex flex-col gap-1">
                <h2 id="e4-pola-h" class="h2">Pola antardivisi</h2>
                <p class="b2 muted m-0">
                  Seberapa rapat hubungan di dalam divisi dan seberapa banyak hubungan ke divisi lain, dibandingkan dengan median {{ j.divisi.length }} divisi. Jaringan {{ j.label }}.
                </p>
                <CaraMembaca judul="Pola antardivisi" :isi="caraPola" />
              </div>
              <div v-if="!j.divisi.length" class="section b2">Belum ada angka per divisi untuk jaringan ini.</div>
              <div v-else class="table-scroll" style="position: relative">
                <table class="t">
                  <thead>
                    <tr>
                      <th scope="col">Divisi</th>
                      <th scope="col" class="num">Responden</th>
                      <th scope="col" class="num">Kerapatan dalam</th>
                      <th scope="col" class="num">Ke luar per anggota</th>
                      <th scope="col" class="num">Indeks E-I</th>
                      <th scope="col">Pembanding (median)</th>
                      <th scope="col">Kecenderungan ke dalam ({{ par.aturanSilo }} cara uji)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="x in j.divisi" :key="x.id">
                      <th scope="row" class="b2s" style="background: transparent; border-bottom: 1px solid var(--line-grey); padding: 12px 8px">{{ x.nama }}</th>
                      <td class="num">{{ x.responden }}</td>
                      <td class="num">{{ angka(x.kerapatanDalam) }}</td>
                      <td class="num">{{ angka1(x.keLuarPerAnggota) }}</td>
                      <td class="num">{{ ei(x.indeksEI) }}</td>
                      <td class="b2 tnum">dalam {{ kali(x.kelipatanKerapatan) }} · luar {{ kali(x.kelipatanKeLuar) }}</td>
                      <td>
                        <button
                          type="button"
                          class="flex flex-wrap items-center gap-2 text-left"
                          style="min-height: 44px; background: none; border: 0; padding: 0; cursor: pointer"
                          :aria-label="`Lihat asal angka label ${x.nama}: ${teksKategori(x)}, ${labelPola(x)}`"
                          @click="asal = { jenis: 'divisi', id: x.id }"
                        >
                          <span :class="['pill', pillPola(x)]"><i :class="ikonPola(x)" aria-hidden="true"></i>{{ teksKategori(x) }}</span>
                          <span class="b2 tnum">{{ labelPola(x) }}</span>
                          <i class="ri-arrow-right-s-line" aria-hidden="true" style="color: var(--action)"></i>
                        </button>
                        <div v-for="c in catatanPola(x)" :key="c" class="b3 muted tnum">{{ c }}</div>
                      </td>
                    </tr>
                    <tr>
                      <th scope="row" class="b2s" style="background: transparent; padding: 12px 8px">Median {{ j.divisi.length }} divisi</th>
                      <td class="num">{{ nResponden }} total</td>
                      <td class="num">{{ angka(j.medianKerapatan) }}</td>
                      <td class="num">{{ angka1(j.medianKeLuar) }}</td>
                      <td class="num">{{ ei(j.medianEI) }}</td>
                      <td class="b2 tnum">dalam 1,0× · luar 1,0×</td>
                      <td class="b2 muted">Pembanding semua baris</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="b3 muted m-0">
                Pilih label untuk melihat asal angka. Label hanya muncul bila ketiga cara uji sepakat dan sifat kerja divisi "saling bergantung dengan divisi lain" sudah dikonfirmasi (<RouterLink
                  to="/analisis/sifat-kerja"
                  class="link"
                  >Sifat kerja tim</RouterLink
                >). Warna: Perlu perhatian utama = berpotensi silo (pembaca melihat "cenderung tertutup ke luar kelompoknya"); Perlu perhatian = lebih ke dalam daripada pola acak tetapi sifat kerja tidak menuntut kerja lintas divisi, atau belum lolos uji; Baik = tidak lebih ke dalam daripada pola acak. Dasarnya di
                Cara membaca.
              </p>
            </section>

            <!-- Konsentrasi dan sebaran peran -->
            <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e4-seb-h">
              <div class="flex flex-col gap-1">
                <h2 id="e4-seb-h" class="h2">Konsentrasi dan sebaran peran</h2>
                <p class="b2 muted m-0">Seberapa terpusat sebutan pada sedikit orang, dan berapa orang per peran di tiap divisi. Jaringan {{ j.label }}, tanpa nama.</p>
                <CaraMembaca judul="Konsentrasi dan sebaran peran" :isi="caraSebaran" />
              </div>
              <div class="kartu-3">
                <div class="kpi flex flex-col gap-1" style="min-width: 0">
                  <span class="b2s">{{ persen(par.batasPeran) }} teratas menerima</span>
                  <span class="h2 tnum">{{ persen(j.konsentrasi10) }} sebutan</span>
                  <span class="b2 tnum">{{ j.konsentrasi10TanpaKepala !== null ? `${persen(j.konsentrasi10TanpaKepala)} bila kepala divisi tidak dihitung. ` : '' }}Bila merata: {{ persen(par.batasPeran) }}.</span>
                </div>
                <div class="kpi flex flex-col gap-1" style="min-width: 0">
                  <span class="b2s">Indeks Gini sebutan</span>
                  <span class="h2 tnum">{{ angka(j.gini) }}</span>
                  <span class="b2">0 = sebutan merata ke semua orang; 1 = semua sebutan ke satu orang.</span>
                </div>
                <div class="kpi flex flex-col gap-1" style="min-width: 0">
                  <span class="b2s">Pegawai baru (&lt; {{ par.batasPegawaiBaruBulan }} bulan)</span>
                  <span class="h2 tnum">{{ d.pegawaiBaru ?? 0 }} orang</span>
                  <span class="b2">Pegawai baru tidak pernah diberi label pinggiran.</span>
                </div>
              </div>
              <div class="table-scroll" style="position: relative">
                <table class="t">
                  <thead>
                    <tr>
                      <th scope="col">Divisi</th>
                      <th scope="col" class="num">Responden</th>
                      <th scope="col" class="num">Penghubung sentral</th>
                      <th scope="col" class="num">Penjembatan batas</th>
                      <th scope="col" class="num">Perantara informasi</th>
                      <th scope="col" class="num">Pinggiran</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="x in j.divisi" :key="x.id">
                      <th scope="row" class="b2" style="font-weight: 400; background: transparent; border-bottom: 1px solid var(--line-grey); padding: 12px 8px">{{ x.nama }}</th>
                      <td class="num">{{ x.responden }}</td>
                      <td class="num">{{ x.peran.sentral }}</td>
                      <td class="num">{{ x.peran.penjembatan }}</td>
                      <td class="num">{{ x.peran.perantara }}</td>
                      <td class="num">{{ x.peran.pinggiran }}</td>
                    </tr>
                    <tr>
                      <th scope="row" class="b2s" style="background: transparent; padding: 12px 8px">Total</th>
                      <td class="num b2s">{{ nResponden }}</td>
                      <td class="num b2s">{{ j.peran.sentral }}</td>
                      <td class="num b2s">{{ j.peran.penjembatan }}</td>
                      <td class="num b2s">{{ j.peran.perantara }}</td>
                      <td class="num b2s">{{ j.peran.pinggiran }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="b3 muted m-0">
                Pinggiran (paling banyak {{ par.batasPinggiran }} rekan) tidak otomatis negatif. Di tampilan manajemen hanya jumlah ini yang terlihat; divisi kurang dari {{ par.kelompokMinimal }} orang digabung.
              </p>
            </section>
          </div>
        </template>

        <!-- Privasi -->
        <p class="info flex items-start gap-2 m-0" role="note">
          <i class="ri-shield-user-line" aria-hidden="true" style="font-size: 20px"></i>
          <span
            >Peta dengan identitas peserta hanya untuk tim analis, dan setelah hasil terbit juga HR manager untuk peserta yang menyetujui. Manajemen dan kepala divisi melihat jumlah orang per peran tanpa nama; unit kurang dari
            {{ par.kelompokMinimal }} orang digabung.</span
          >
        </p>
      </template>
    </div>

    <!-- Laci asal angka -->
    <ModalDialog :open="!!asal && !!asalIsi" :title="asalIsi ? `Asal angka · ${asalIsi.judul}` : 'Asal angka'" :width="640" @close="asal = null">
      <template v-if="asalIsi">
        <p class="b2 muted m-0">{{ asalIsi.sub }}</p>
        <div v-for="b in asalIsi.bagian" :key="b.h" class="flex flex-col gap-1">
          <span class="b2s">{{ b.h }}</span>
          <span v-for="(ln, i) in b.baris" :key="i" class="b2 tnum">{{ ln }}</span>
        </div>
        <div v-if="asalIsi.cara.length" class="section flex flex-col gap-2">
          <span class="b2s">3 cara uji</span>
          <div v-for="c in asalIsi.cara" :key="c.label" class="flex items-start gap-2">
            <i
              :class="c.ok ? 'ri-checkbox-circle-line' : 'ri-close-circle-line'"
              aria-hidden="true"
              :style="{ fontSize: '20px', color: c.ok ? 'var(--action)' : 'var(--text-black-secondary)' }"
            ></i>
            <span class="b2 tnum"
              ><span class="b2s">{{ c.label }} · {{ c.ok ? 'terpenuhi' : 'tidak terpenuhi' }}</span><br />{{ c.detail }}</span
            >
          </div>
        </div>
      </template>
      <template #actions>
        <RouterLink to="/analisis/sifat-kerja" class="btn btn-ghost" style="min-height: 44px">Buka Sifat kerja tim</RouterLink>
        <RouterLink to="/analisis/parameter" class="btn btn-secondary" style="min-height: 44px"><i class="ri-settings-3-line" aria-hidden="true"></i>Buka Parameter</RouterLink>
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
.peta-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 320px);
  gap: 20px;
  align-items: start;
}
.e4-tab-on {
  background: var(--action-soft);
  color: var(--action);
  border: 1px solid var(--action-soft-line);
}
.e4-pilih-on {
  background: var(--action-soft);
  border-color: var(--action-soft-line);
}
@media (max-width: 900px) {
  .kartu-3,
  .peta-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
