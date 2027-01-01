<script setup lang="ts">
/**
 * E15 Layar 1 · Ukur ulang (desain MVP-E15), khusus admin perusahaan.
 * Salin kuesioner gelombang sebelumnya, atur jadwal, dan lihat tiga pengingat otomatis (H-1 bulan, H-2 minggu, hari H, pukul 09.00 WIB).
 * Tanggal, penerima, isi email, dan status kirim datang dari API; layar hanya menghitung pratinjau tanggal selama jadwal belum disimpan.
 */
import { computed, reactive, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import { ApiError, get, post } from '@/lib/api';
import { fmtNum } from '@/lib/format';
import PageHero from '@/pages/admin/_komponen/PageHero.vue';
import Notice from '@/pages/admin/_komponen/Notice.vue';
import AturanJadwalUkurUlang, { type AturanUkurUlang } from '@/components/jadwal/AturanJadwalUkurUlang.vue';
import { errFields, errMsg, fmtYmd, hm, useLoad } from '@/pages/admin/_komponen/useLoad';

type Jenis = 'h_min_1_bulan' | 'h_min_2_minggu' | 'hari_h';
type Peran = 'company_admin' | 'management' | 'unit_head' | 'hr_manager' | 'analyst';
type Jadwal = { startDate: string; startTime: string; endDate: string; endTime: string };
type Pengingat = {
  id: string; jenis: Jenis; label: string; tujuan: string; tanggal: string; kirimPada: string; digeser: boolean; jatuh: string;
  status: 'terjadwal' | 'terkirim' | 'gagal_sebagian' | 'lewat' | 'batal'; dikirimPada: string | null; total: number; terkirim: number; gagal: number;
  daftarGagal: { nama: string; peran: string; email: string; percobaan: number; alasan: string; waktu: string }[];
};
type Data = {
  hariIni: string;
  sekarang: string;
  perusahaan: string;
  status: 'belum_bisa' | 'belum' | 'draf' | 'terjadwal';
  lama: {
    id: string; nomor: number; nama: string; sebutan: string; bulan: string | null; status: string; dibuka: string | null; ditutup: string | null; terbitPada: string | null;
    versi: string | null; jaringan: number; pertanyaan: number; batasPilihan: number; saranAntara: { dari: string; sampai: string };
  };
  usulan: Jadwal | null;
  baru: {
    id: string; nomor: number; nama: string; sebutan: string | null; status: string; jadwal: Jadwal | null; dijadwalkanPada: string | null; dijadwalkanOleh: string | null;
    disalinPada: string | null; disalinOleh: string | null; kuesionerDikunci: boolean; bisaUbahJadwal: boolean; aturanJadwal?: AturanUkurUlang;
  } | null;
  kuesioner: {
    jaringan: number; pertanyaan: number; sama: number; tidakBisa: number; disalinPada: string | null; diubahOleh: string | null; diubahPada: string | null; pemberitahuan: string;
    baris: { jaringan: string; kode: string; teks: string; status: 'sama' | 'diubah' | 'baru'; teksLama: string | null; jaringanBaru: boolean }[];
    dihapus: { kode: string; teks: string; jaringan: string }[];
  } | null;
  pegawai: {
    terbaru: number; baru: number; keluar: number; pindah: number; gelombangLama: number; diunggahPada: string | null; diunggahOleh: string | null;
    diperbaruiUntukBaru: boolean; akanDiundang: number; dikeluarkan: number;
  };
  penerima: { perPeran: { peran: Peran; label: string; nama: string; jumlah: number; contoh: string | null }[]; orang: number };
  pengingat: Pengingat[];
};
type Pratinjau = { subjek: string; sapaan: string; paragraf: string[]; tautan: { label: string; url: string } | null; penutup: string };

const { data, loading, error, load } = useLoad(() => get<Data>('/admin/ukur-ulang'));

// ------------------------------------------------------------------ tanggal (WIB)
const DAY = 86400000;
const parse = (v: string) => {
  const p = (v || '').split('-').map(Number);
  return p.length === 3 && p[0] ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN;
};
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const tambahHari = (v: string, n: number) => ymd(parse(v) + n * DAY);
/** ISO → { tanggal 'YYYY-MM-DD', jam 'HH.MM' } dalam WIB. */
function wib(iso: string | null | undefined) {
  if (!iso) return null;
  const x = new Date(new Date(iso).getTime() + 7 * 3600_000);
  return { tgl: x.toISOString().slice(0, 10), jam: `${String(x.getUTCHours()).padStart(2, '0')}.${String(x.getUTCMinutes()).padStart(2, '0')}` };
}
const padaWib = (iso: string | null | undefined) => {
  const w = wib(iso);
  return w ? `${fmtYmd(w.tgl)} pukul ${w.jam} WIB` : '—';
};
const hariKerja = (v: string) => {
  let d = v;
  while ([0, 6].includes(new Date(parse(d)).getUTCDay())) d = tambahHari(d, 1);
  return d;
};
const sebulanSebelum = (v: string) => {
  const [y, m, d] = v.split('-').map(Number);
  const akhir = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return ymd(Date.UTC(y, m - 2, Math.min(d, akhir)));
};
const JENIS: { jenis: Jenis; label: string; tujuan: string }[] = [
  { jenis: 'h_min_1_bulan', label: 'H-1 bulan', tujuan: 'Jalankan dan pantau program menjelang monitoring dan evaluasi' },
  { jenis: 'h_min_2_minggu', label: 'H-2 minggu', tujuan: 'Siapkan data pegawai terbaru dan kuesioner' },
  { jenis: 'hari_h', label: 'Hari H', tujuan: 'Pengumpulan dibuka' },
];
function tanggalPengingat(dibuka: string) {
  const jatuh: Record<Jenis, string> = { h_min_1_bulan: sebulanSebelum(dibuka), h_min_2_minggu: tambahHari(dibuka, -14), hari_h: dibuka };
  return JENIS.map((j) => {
    const kirim = j.jenis === 'hari_h' ? jatuh[j.jenis] : hariKerja(jatuh[j.jenis]);
    return { ...j, jatuh: jatuh[j.jenis], kirim, digeser: kirim !== jatuh[j.jenis] };
  });
}

// ------------------------------------------------------------------ formulir
const f = reactive<Jadwal>({ startDate: '', startTime: '08:00', endDate: '', endTime: '17:00' });
const mulai = ref(false);
const ubahJadwal = ref(false);
const dicoba = ref(false);
const menyimpan = ref(false);
const menyalin = ref(false);
const pesanGagal = ref('');
const salahServer = ref<Record<string, string>>({});
const baruSaja = ref(false);

watch(
  data,
  (d) => {
    if (!d) return;
    const j = d.baru?.jadwal ?? d.usulan;
    if (j) Object.assign(f, j);
  },
  { immediate: true },
);
watch(f, () => {
  salahServer.value = {};
  baruSaja.value = false;
});

// Keputusan PO 31 Des: gelombang disebut dengan bulan dan tahun ("Survei Jan 2027"), tanpa nomor.
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const sebutanDari = (v: string) => {
  const [y, m] = (v || '').split('-').map(Number);
  return y && m ? `Survei ${BULAN[m - 1]} ${y}` : null;
};
const n1 = computed(() => data.value?.lama.sebutan ?? 'survei sebelumnya');
/** Ukur ulang: ikut tanggal dibuka di formulir (pratinjau), lalu jadwal tersimpan. */
const n2 = computed(() => sebutanDari(f.startDate) ?? data.value?.baru?.sebutan ?? 'survei ukur ulang');
const disalin = computed(() => !!data.value?.kuesioner);
const terjadwal = computed(() => data.value?.status === 'terjadwal');
const tampilForm = computed(() => !!data.value && (data.value.status === 'draf' || data.value.status === 'terjadwal' || (data.value.status === 'belum' && mulai.value)));
const bisaUbah = computed(() => !data.value?.baru || data.value.baru.bisaUbahJadwal);
const bisaIsi = computed(() => bisaUbah.value && (!terjadwal.value || ubahJadwal.value));

const salah = computed(() => {
  const e: Record<string, string> = {};
  const d = data.value;
  if (!d) return e;
  const t0 = parse(f.startDate);
  const t1 = parse(f.endDate);
  if (isNaN(t0)) e.startDate = 'Isi tanggal dibuka.';
  else if (f.startDate <= d.hariIni) e.startDate = `Tanggal dibuka harus sesudah hari ini (${fmtYmd(d.hariIni)}).`;
  if (!isNaN(t0) && (isNaN(t1) || t1 < t0 || (t1 === t0 && f.endTime <= f.startTime))) e.endDate = 'Tanggal tutup harus sesudah tanggal dibuka.';
  else if (!isNaN(t0) && Math.round((t1 - t0) / DAY) + 1 > 60) e.endDate = 'Rentang pengumpulan paling lama 60 hari.';
  return { ...e, ...salahServer.value };
});
const tanggalOk = computed(() => !salah.value.startDate && !salah.value.endDate);
const daftarSalah = computed(() => {
  const out: { href: string; text: string }[] = [];
  if (salah.value.startDate) out.push({ href: '#e15-jadwal', text: `Jadwal: ${salah.value.startDate}` });
  if (salah.value.endDate) out.push({ href: '#e15-jadwal', text: `Jadwal: ${salah.value.endDate.charAt(0).toLowerCase()}${salah.value.endDate.slice(1)}` });
  if (!disalin.value) out.push({ href: '#e15-kuesioner', text: `Kuesioner: salin kuesioner ${n1.value} dulu.` });
  return out;
});

const dibukaLama = computed(() => wib(data.value?.lama.dibuka)?.tgl ?? null);
const jadwalTampil = computed<Jadwal | null>(() => (bisaIsi.value ? (tanggalOk.value ? { ...f } : null) : (data.value?.baru?.jadwal ?? null)));
const bulanSetelah = computed(() => {
  const j = jadwalTampil.value;
  if (!j || !dibukaLama.value) return null;
  const [ay, am, ad] = dibukaLama.value.split('-').map(Number);
  const [by, bm, bd] = j.startDate.split('-').map(Number);
  return (by - ay) * 12 + (bm - am) - (bd < ad ? 1 : 0);
});
const rentang = computed(() => {
  const j = jadwalTampil.value;
  return j ? `${fmtYmd(j.startDate)}, ${hm(j.startTime)} – ${fmtYmd(j.endDate)}, ${hm(j.endTime)} WIB` : 'Perbaiki tanggal di bawah';
});
const durasi = computed(() => {
  const j = jadwalTampil.value;
  if (!j) return 'Durasi belum bisa dihitung';
  const a = parse(j.startDate);
  const b = parse(j.endDate);
  let kerja = 0;
  for (let t = a; t <= b; t += DAY) if (![0, 6].includes(new Date(t).getUTCDay())) kerja++;
  const bulan = bulanSetelah.value === null ? '' : ` · ${bulanSetelah.value} bulan setelah ${n1.value} dibuka`;
  return `${Math.round((b - a) / DAY) + 1} hari · ${kerja} hari kerja${bulan}`;
});
const jarak = computed(() => {
  const m = bulanSetelah.value;
  if (m === null || (m >= 6 && m <= 12)) return '';
  return m < 6
    ? `Kurang dari 6 bulan setelah ${n1.value}. Program tindak lanjut mungkin belum sempat berdampak, sehingga perubahan sulit terlihat.`
    : `Lebih dari 12 bulan setelah ${n1.value}. Banyak pegawai mungkin sudah berganti, sehingga perbandingan lebih sulit dibaca.`;
});
const usulanTeks = computed(() => {
  const u = data.value?.usulan;
  if (!u) return `Zona waktu WIB, sama dengan ${n1.value}.`;
  const hari = Math.round((parse(u.endDate) - parse(u.startDate)) / DAY) + 1;
  return `Usulan sistem: 6 bulan setelah ${n1.value}, dengan lama dan jam yang sama (${hari} hari, ${hm(u.startTime)}–${hm(u.endTime)} WIB). Zona waktu WIB, sama dengan ${n1.value}.`;
});

// ------------------------------------------------------------------ pengingat (tanggal + status)
const PIL_STATUS: Record<string, { cls: string; icon: string }> = {
  rencana: { cls: 'pill-neutral', icon: 'ri-draft-line' },
  terjadwal: { cls: 'pill-neutral', icon: 'ri-time-line' },
  terkirim: { cls: 'pill-good', icon: 'ri-checkbox-circle-line' },
  gagal_sebagian: { cls: 'pill-alert', icon: 'ri-alarm-warning-line' },
  lewat: { cls: 'pill-warn', icon: 'ri-error-warning-line' },
  batal: { cls: 'pill-neutral', icon: 'ri-close-circle-line' },
};
const waktu = computed(() => {
  const d = data.value;
  if (!d) return [];
  const pakaiSimpan = terjadwal.value && !ubahJadwal.value && d.pengingat.length > 0;
  const rencana = jadwalTampil.value ? tanggalPengingat(jadwalTampil.value.startDate) : null;
  return JENIS.map((j) => {
    const r = pakaiSimpan ? d.pengingat.find((p) => p.jenis === j.jenis) : undefined;
    const t = rencana?.find((x) => x.jenis === j.jenis);
    const kirim = r?.tanggal ?? t?.kirim ?? null;
    const jatuh = r?.jatuh ?? t?.jatuh ?? null;
    const digeser = r ? r.digeser : !!t?.digeser;
    let kunci = 'rencana';
    let status = 'Rencana';
    if (r) {
      kunci = r.status;
      status = {
        terjadwal: 'Terjadwal',
        terkirim: `Terkirim ke ${fmtNum(r.terkirim)} orang`,
        gagal_sebagian: `Gagal ke ${fmtNum(r.gagal)} dari ${fmtNum(r.total)} orang`,
        lewat: 'Tanggal sudah lewat, tidak dikirim',
        batal: 'Dibatalkan',
      }[r.status];
    } else if (kirim && kirim <= d.hariIni) {
      kunci = 'lewat';
      status = 'Tanggal sudah lewat, tidak dikirim';
    }
    return {
      ...j,
      kirim,
      tanggal: kirim ? `${fmtYmd(kirim)}, 09.00 WIB` : 'Menunggu tanggal dibuka',
      catatanGeser: digeser && jatuh ? `${fmtYmd(jatuh)} jatuh pada akhir pekan, jadi dikirim hari kerja berikutnya.` : '',
      status,
      pil: PIL_STATUS[kunci],
    };
  });
});
const gagal = computed(() => (terjadwal.value ? (data.value?.pengingat ?? []).filter((p) => p.gagal > 0) : []));
const terkirimUlang = ref<{ label: string; jam: string; total: number } | null>(null);
const mengirimUlang = ref('');
async function kirimUlang(p: Pengingat) {
  mengirimUlang.value = p.id;
  pesanGagal.value = '';
  try {
    data.value = await post<Data>(`/admin/ukur-ulang/pengingat/${p.id}/kirim-ulang`);
    terkirimUlang.value = { label: p.label, jam: wib(new Date().toISOString())!.jam, total: p.total };
  } catch (e) {
    pesanGagal.value = errMsg(e);
    if (e instanceof ApiError && e.status === 502) await load(true);
  } finally {
    mengirimUlang.value = '';
  }
}

// ------------------------------------------------------------------ pratinjau email
const pilihWaktu = ref<Jenis>('h_min_1_bulan');
const pilihPeran = ref<Peran>('company_admin');
const PERAN: { v: Peran; l: string }[] = [
  { v: 'company_admin', l: 'Admin perusahaan' },
  { v: 'management', l: 'Manajemen perusahaan' },
  { v: 'unit_head', l: 'Kepala divisi' },
  { v: 'hr_manager', l: 'HR manager' },
  { v: 'analyst', l: 'Tim analis' },
];
const email = ref<Pratinjau | null>(null);
const emailGagal = ref('');
let urutan = 0;
async function muatEmail() {
  const j = jadwalTampil.value;
  if (!tampilForm.value) return;
  if (!j) {
    email.value = null;
    emailGagal.value = 'Pratinjau tampil setelah tanggal dibuka dan ditutup benar.';
    return;
  }
  const no = ++urutan;
  emailGagal.value = '';
  try {
    const q = new URLSearchParams({ waktu: pilihWaktu.value, peran: pilihPeran.value, ...j });
    const r = await get<Pratinjau>(`/admin/ukur-ulang/pratinjau?${q.toString()}`);
    if (no === urutan) email.value = r;
  } catch (e) {
    if (no === urutan) {
      email.value = null;
      emailGagal.value = errMsg(e);
    }
  }
}
let tunda = 0;
watch([pilihWaktu, pilihPeran, jadwalTampil, tampilForm], () => {
  window.clearTimeout(tunda);
  tunda = window.setTimeout(muatEmail, 250);
}, { immediate: true });
const waktuDipilih = computed(() => waktu.value.find((w) => w.jenis === pilihWaktu.value));

// ------------------------------------------------------------------ tindakan
async function salin() {
  menyalin.value = true;
  pesanGagal.value = '';
  try {
    data.value = await post<Data>('/admin/ukur-ulang/salin-kuesioner');
  } catch (e) {
    pesanGagal.value = errMsg(e);
  } finally {
    menyalin.value = false;
  }
}
async function jadwalkan() {
  dicoba.value = true;
  pesanGagal.value = '';
  if (daftarSalah.value.length) return;
  menyimpan.value = true;
  try {
    data.value = await post<Data>('/admin/ukur-ulang', { ...f });
    dicoba.value = false;
    ubahJadwal.value = false;
    baruSaja.value = true;
  } catch (e) {
    const { kuesioner, ...lain } = errFields(e);
    salahServer.value = lain;
    pesanGagal.value = kuesioner ?? (Object.keys(lain).length ? '' : errMsg(e));
  } finally {
    menyimpan.value = false;
  }
}

function batalUbah() {
  ubahJadwal.value = false;
  dicoba.value = false;
  if (data.value?.baru?.jadwal) Object.assign(f, data.value.baru.jadwal);
}

// ------------------------------------------------------------------ teks kepala dan ringkasan
const judul = computed(() => {
  const d = data.value;
  if (!d || d.status === 'belum' || d.status === 'belum_bisa') return tampilForm.value ? 'Jadwalkan ukur ulang' : 'Ukur ulang';
  return terjadwal.value ? 'Ukur ulang terjadwal' : 'Jadwalkan ukur ulang';
});
const pembuka = computed(() => {
  const d = data.value;
  if (!d) return '';
  if (d.status === 'belum_bisa') return 'Ukur ulang bisa dijadwalkan setelah pengumpulan gelombang sebelumnya ditutup.';
  if (d.status === 'belum' && !mulai.value) return 'Jadwalkan pengukuran berikutnya untuk melihat apakah program tindak lanjut berdampak.';
  if (terjadwal.value && gagal.value.length && !terkirimUlang.value) return 'Satu pengingat tidak sampai. Periksa alamat email penerima, lalu kirim ulang.';
  if (terjadwal.value && (d.kuesioner?.tidakBisa ?? 0) > 0) return `Ada pertanyaan yang diubah tim analis. Periksa bagian 2: pertanyaan yang diubah atau ditambah tidak bisa dibandingkan.`;
  if (terjadwal.value) return 'Jadwal, kuesioner, dan pengingat sudah tersimpan. Sistem mengirim pengingat otomatis sesuai tanggal di bagian 4.';
  return `Ukur ulang memakai pertanyaan yang sama dengan ${n1.value}, agar hasilnya bisa dibandingkan. Periksa empat bagian di bawah, lalu tekan Jadwalkan ukur ulang.`;
});
const eyebrow = computed(() => {
  const d = data.value;
  if (!d) return '';
  const t = wib(d.lama.terbitPada);
  return t ? `${fmtYmd(d.hariIni)} · hasil ${n1.value} terbit ${fmtYmd(t.tgl)}` : fmtYmd(d.hariIni);
});
const teksBelum = computed(() => {
  const d = data.value;
  if (!d) return '';
  const t = wib(d.lama.terbitPada);
  const awal = t ? `Hasil ${n1.value} terbit ${fmtYmd(t.tgl)}.` : `Pengumpulan ${n1.value} sudah ditutup.`;
  return `${awal} Agar bisa melihat apakah program tindak lanjut berdampak, ukur ulang disarankan 6 sampai 12 bulan setelah ${n1.value}: antara ${d.lama.saranAntara.dari} dan ${d.lama.saranAntara.sampai}.`;
});
const ringkasKuesioner = computed(() => {
  const k = data.value?.kuesioner;
  if (!k) return 'Belum disalin';
  return k.tidakBisa
    ? `${k.jaringan} jaringan · ${k.pertanyaan} pertanyaan · ${k.sama} bisa dibandingkan, ${k.tidakBisa} tidak`
    : `Disalin dari ${n1.value} · ${k.jaringan} jaringan · ${k.pertanyaan} pertanyaan · semua bisa dibandingkan`;
});
const catatanUbah = computed(() => {
  const k = data.value?.kuesioner;
  if (!k || !k.tidakBisa) return null;
  const diubah = k.baris.filter((b) => b.status === 'diubah').map((b) => b.kode);
  const baru = k.baris.filter((b) => b.status === 'baru').map((b) => b.kode);
  const apa = [diubah.length ? `${diubah.join(', ')} diubah` : '', baru.length ? `${baru.join(', ')} ditambahkan` : ''].filter(Boolean).join(' dan ');
  const oleh = k.diubahOleh ? ` oleh ${k.diubahOleh}` : '';
  const pada = k.diubahPada ? ` pada ${padaWib(k.diubahPada)}` : '';
  return { judul: `${k.tidakBisa} pertanyaan tidak bisa dibandingkan dengan ${n1.value}.`, rinci: `${apa}${oleh}${pada}.` };
});
const catatanSalin = computed(() => {
  const k = data.value?.kuesioner;
  if (!k) return '';
  const ubah = k.diubahPada ? ` · diubah tim analis ${padaWib(k.diubahPada)}` : '';
  return `Disalin ${padaWib(k.disalinPada)} dari kuesioner ${n1.value} versi terkunci${ubah}.`;
});
const STATUS_TANYA = {
  sama: { t: 'Sama · bisa dibandingkan', cls: 'pill-good', icon: 'ri-checkbox-circle-line' },
  diubah: { t: 'Diubah · tidak bisa dibandingkan', cls: 'pill-warn', icon: 'ri-error-warning-line' },
  baru: { t: 'Baru · tidak bisa dibandingkan', cls: 'pill-warn', icon: 'ri-error-warning-line' },
};
const pegawai = computed(() => {
  const d = data.value;
  if (!d) return null;
  const p = d.pegawai;
  const h14 = waktu.value.find((w) => w.jenis === 'h_min_2_minggu')?.kirim;
  return {
    sub: `${p.diunggahPada ? `Diunggah ${padaWib(p.diunggahPada)}${p.diunggahOleh ? ` oleh ${p.diunggahOleh}` : ''}` : 'Belum ada unggahan baru'} · ${n1.value}: ${fmtNum(p.gelombangLama)} pegawai`,
    ubin: [
      { n: p.terbaru, l: 'pegawai di data terbaru' },
      { n: p.baru, l: `pegawai baru sejak ${n1.value}` },
      { n: p.keluar, l: 'pegawai keluar' },
      { n: p.pindah, l: 'pindah divisi' },
    ],
    teks: p.diperbaruiUntukBaru
      ? `Data sudah diperbarui untuk ${n2.value}. ${fmtNum(p.akanDiundang)} pegawai akan diundang; ${fmtNum(p.dikeluarkan)} dikeluarkan.`
      : `Unggah data pegawai terbaru paling lambat ${h14 ? fmtYmd(h14) : 'dua minggu sebelum dibuka'}. Pengingat H-2 minggu akan meminta Anda melakukannya.`,
  };
});
const ringkasan = computed(() => {
  const d = data.value;
  if (!d) return [];
  const j = jadwalTampil.value;
  const k = d.kuesioner;
  const ok = 'var(--status-good-text)';
  const warn = 'var(--status-warn-text)';
  const err = 'var(--status-alert-text)';
  const netral = 'var(--text-black-secondary)';
  const h14 = waktu.value.find((w) => w.jenis === 'h_min_2_minggu')?.kirim;
  const adaGagal = gagal.value.length > 0 && !terkirimUlang.value;
  return [
    j
      ? { icon: 'ri-checkbox-circle-line', color: ok, t: `${n2.value}: ${fmtYmd(j.startDate)} – ${fmtYmd(j.endDate)}` }
      : { icon: 'ri-error-warning-line', color: err, t: 'Jadwal perlu diperbaiki' },
    !k
      ? { icon: 'ri-error-warning-line', color: err, t: 'Kuesioner belum disalin' }
      : k.tidakBisa
        ? { icon: 'ri-error-warning-line', color: warn, t: `${k.sama} dari ${k.pertanyaan} pertanyaan bisa dibandingkan` }
        : { icon: 'ri-checkbox-circle-line', color: ok, t: `${k.pertanyaan} pertanyaan disalin, semua bisa dibandingkan` },
    d.pegawai.diperbaruiUntukBaru
      ? { icon: 'ri-checkbox-circle-line', color: ok, t: `Data pegawai diperbarui ${fmtYmd(wib(d.pegawai.diunggahPada)?.tgl, false)}` }
      : { icon: 'ri-time-line', color: netral, t: `Data pegawai diperbarui paling lambat ${h14 ? fmtYmd(h14, false) : 'H-2 minggu'}` },
    adaGagal
      ? { icon: 'ri-error-warning-line', color: err, t: `${gagal.value.length} pengingat gagal terkirim` }
      : { icon: 'ri-mail-line', color: netral, t: `3 pengingat email ke ${fmtNum(d.penerima.orang)} orang` },
  ];
});
const terakhir = computed(() => {
  const b = data.value?.baru;
  if (!b) return 'Belum disimpan';
  if (terjadwal.value && b.dijadwalkanPada) return `Dijadwalkan ${padaWib(b.dijadwalkanPada)}${b.dijadwalkanOleh ? ` oleh ${b.dijadwalkanOleh}` : ''}`;
  return b.disalinPada ? `Draf tersimpan ${padaWib(b.disalinPada)}` : 'Belum disimpan';
});
const teksTersimpan = computed(() => {
  const w = waktu.value.find((x) => x.pil === PIL_STATUS.terjadwal);
  const awal = w ? `Pengingat pertama (${w.label}) dikirim ${w.tanggal}.` : 'Semua tanggal pengingat sudah lewat; hanya pemberitahuan jadwal yang dikirim.';
  return `${awal} Penerima mendapat email ringkas sekarang bahwa ukur ulang sudah dijadwalkan.`;
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda', to: '/admin' }, { label: 'Ukur ulang' }]">
    <LoadState :loading="loading" :error="error ? 'Periksa koneksi Anda, lalu coba lagi. Jadwal dan pengingat yang sudah tersimpan tetap aman.' : null" @retry="load()">
      <template v-if="data">
        <PageHero id="e15-a-h" :eyebrow="eyebrow" :title="judul" :status="pembuka" />

        <!-- Belum bisa / belum dijadwalkan -->
        <section v-if="data.status === 'belum_bisa'" class="card flex items-start gap-3" aria-labelledby="e15-belum-h">
          <i class="ri-calendar-line" aria-hidden="true" style="font-size: 24px"></i>
          <div class="flex flex-col gap-2">
            <h2 id="e15-belum-h" class="h2">Ukur ulang belum bisa dijadwalkan</h2>
            <p class="b2 m-0">{{ n1 }} masih {{ data.lama.status === 'running' ? 'berjalan' : 'disiapkan' }}. Ukur ulang dijadwalkan setelah pengumpulan {{ n1 }} ditutup.</p>
          </div>
        </section>
        <section v-else-if="data.status === 'belum' && !mulai" class="card flex flex-col items-start gap-4" aria-labelledby="e15-belum-h">
          <div class="flex items-start gap-3">
            <i class="ri-calendar-line" aria-hidden="true" style="font-size: 24px"></i>
            <div class="flex flex-col gap-2">
              <h2 id="e15-belum-h" class="h2">Ukur ulang belum dijadwalkan</h2>
              <p class="b2 m-0">{{ teksBelum }}</p>
              <p class="b3 muted m-0">Pertanyaan {{ n1 }} bisa disalin, jadi Anda tidak perlu menyusun kuesioner dari awal.</p>
            </div>
          </div>
          <button class="btn btn-primary" style="min-height: 44px" type="button" @click="mulai = true"><i class="ri-calendar-check-line" aria-hidden="true"></i>Mulai jadwalkan ukur ulang</button>
        </section>

        <template v-if="tampilForm">
          <Notice v-if="dicoba && daftarSalah.length && bisaIsi" kind="alert">
            <div class="flex flex-col gap-1">
              <span class="b2s tnum">{{ daftarSalah.length }} hal perlu diperbaiki sebelum dijadwalkan.</span>
              <a v-for="e in daftarSalah" :key="e.text" class="link b2" :href="e.href">{{ e.text }}</a>
            </div>
          </Notice>
          <Notice v-if="pesanGagal" kind="alert"><span>{{ pesanGagal }}</span></Notice>
          <Notice v-if="baruSaja && terjadwal" kind="good"><span class="tnum"><span class="b2s">Ukur ulang terjadwal.</span> {{ teksTersimpan }}</span></Notice>
          <!-- Temuan 5 QA G2: jadwal E15 belum mengundang peserta; langkah berikutnya ada di Jadwal & akses (A4) lalu Tinjau & jadwalkan (A5). -->
          <section
            v-if="terjadwal && data.baru && data.baru.status === 'draft'"
            class="section flex flex-wrap items-center justify-between gap-3"
            style="background: var(--bg-light)"
            aria-labelledby="e15-lanjut-h"
          >
            <div class="flex items-start gap-3" style="flex: 1 1 420px; min-width: 0">
              <i class="ri-arrow-right-circle-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>
              <div class="flex flex-col gap-1">
                <h2 id="e15-lanjut-h" class="b2s m-0">Langkah berikutnya: atur cara masuk dan undangan</h2>
                <p class="b2 m-0">
                  Jadwal ini menyimpan tanggal dan pengingat, tetapi undangan ke peserta belum dijadwalkan. Atur cara masuk dan undangan di Jadwal &amp; akses.
                  {{ data.baru.kuesionerDikunci ? 'Lalu jadwalkan di Tinjau & jadwalkan.' : 'Setelah tim analis mengunci kuesioner salinan, jadwalkan di Tinjau & jadwalkan.' }}
                </p>
              </div>
            </div>
            <RouterLink class="btn btn-secondary btn-sm" style="min-height: 44px" to="/admin/jadwal">Buka Jadwal &amp; akses</RouterLink>
          </section>

          <!-- Pengingat gagal terkirim -->
          <Notice v-if="terkirimUlang && !gagal.length" kind="good">
            <span class="flex flex-col gap-1">
              <span class="b2s">Pengingat {{ terkirimUlang.label }} terkirim ulang pukul {{ terkirimUlang.jam }} WIB.</span>
              <span class="b2">Kini semua {{ fmtNum(terkirimUlang.total) }} penerima sudah mendapat pengingat {{ terkirimUlang.label }}. Kejadian ini tercatat di riwayat perubahan.</span>
            </span>
          </Notice>
          <div v-for="p in gagal" :key="p.id" class="section flex flex-col gap-3" role="alert" style="background: var(--status-alert-bg); border-color: var(--status-alert-line)">
            <div class="flex items-start gap-3">
              <i class="ri-mail-close-line" aria-hidden="true" style="font-size: 20px; color: var(--status-alert-text)"></i>
              <div class="flex flex-col gap-1">
                <span class="b2s tnum">Pengingat {{ p.label }} gagal terkirim ke {{ fmtNum(p.gagal) }} dari {{ fmtNum(p.total) }} orang.</span>
                <span class="b2 tnum">{{ fmtNum(p.total - p.gagal) }} orang sudah menerima email pukul 09.00 WIB. Sistem sudah mencoba 3 kali. Periksa alamat email penerima, lalu kirim ulang.</span>
              </div>
            </div>
            <div class="section flex flex-wrap items-center justify-between gap-3" style="background: var(--card-bg)">
              <div class="flex flex-col gap-1">
                <template v-for="g in p.daftarGagal" :key="g.email">
                  <span class="b2s">{{ g.nama }}{{ g.peran ? ` · ${g.peran}` : '' }}</span>
                  <span class="b3 muted tnum">{{ g.email }} · {{ g.alasan }} · dicoba {{ g.percobaan }} kali sampai {{ wib(g.waktu)?.jam }} WIB</span>
                </template>
              </div>
              <div class="flex flex-wrap gap-2">
                <RouterLink class="btn btn-secondary btn-sm" style="min-height: 44px" to="/admin/pengguna"><i class="ri-edit-line" aria-hidden="true"></i>Periksa email di Pengguna &amp; peran</RouterLink>
                <button class="btn btn-primary btn-sm" style="min-height: 44px" type="button" :disabled="mengirimUlang === p.id" @click="kirimUlang(p)">
                  <i class="ri-send-plane-line" aria-hidden="true"></i>{{ mengirimUlang === p.id ? 'Mengirim…' : 'Kirim ulang' }}
                </button>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-start gap-6">
            <div class="flex flex-col gap-6" style="flex: 999 1 560px; min-width: 0">
              <!-- 1 · Jadwal -->
              <section id="e15-jadwal" class="card flex flex-col gap-4" aria-labelledby="e15-h1">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="flex items-start gap-3">
                    <span class="no b3s">1</span>
                    <div>
                      <h2 id="e15-h1" class="h2">Jadwal {{ n2 }}</h2>
                      <p class="b2s tnum m-0">{{ rentang }}</p>
                      <p class="b3 muted tnum m-0">{{ durasi }}</p>
                    </div>
                  </div>
                  <button v-if="terjadwal && !ubahJadwal && bisaUbah" class="btn btn-secondary btn-sm" style="min-height: 44px" type="button" @click="ubahJadwal = true">
                    <i class="ri-edit-line" aria-hidden="true"></i>Ubah jadwal
                  </button>
                </div>
                <div v-if="bisaIsi" class="section flex flex-col gap-4">
                  <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
                    <div>
                      <label class="label" for="e15-mulai">Dibuka</label>
                      <div class="flex gap-2">
                        <input id="e15-mulai" v-model="f.startDate" class="field" :class="{ 'field-error': dicoba && salah.startDate }" type="date" :aria-invalid="dicoba && !!salah.startDate" />
                        <input v-model="f.startTime" class="field" style="max-width: 130px" type="time" aria-label="Jam dibuka" />
                      </div>
                      <div v-if="dicoba && salah.startDate" class="error-text">{{ salah.startDate }}</div>
                    </div>
                    <div>
                      <label class="label" for="e15-tutup">Ditutup</label>
                      <div class="flex gap-2">
                        <input id="e15-tutup" v-model="f.endDate" class="field" :class="{ 'field-error': dicoba && salah.endDate }" type="date" :aria-invalid="dicoba && !!salah.endDate" />
                        <input v-model="f.endTime" class="field" style="max-width: 130px" type="time" aria-label="Jam ditutup" />
                      </div>
                      <div v-if="dicoba && salah.endDate" class="error-text">{{ salah.endDate }}</div>
                    </div>
                  </div>
                  <span class="help m-0">{{ usulanTeks }}</span>
                  <div v-if="terjadwal && ubahJadwal" class="flex flex-wrap items-center gap-3">
                    <span class="b3 muted">Tanggal pengingat ikut menyesuaikan. Penerima mendapat email ringkas bahwa jadwal berubah.</span>
                    <button class="btn btn-ghost btn-sm" style="min-height: 44px" type="button" @click="batalUbah">Batalkan ubahan</button>
                  </div>
                </div>
                <p v-else-if="terjadwal && !bisaUbah" class="b3 muted m-0">{{ n2 }} sudah dijadwalkan di Tinjau &amp; jadwalkan. Ubah jadwal dari Jadwal &amp; akses; tanggal pengingat ikut menyesuaikan.</p>
                <div v-if="jarak" class="section flex items-start gap-2" role="note" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
                  <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
                  <span class="b2">{{ jarak }}</span>
                </div>
              </section>

              <!-- US-74 · Aturan ubah dan hapus jadwal (MVP-A4c) -->
              <AturanJadwalUkurUlang v-if="data.baru?.aturanJadwal" :aturan="data.baru.aturanJadwal" :sebutan="n2" @tersimpan="(r) => (data = r as Data)" />

              <!-- 2 · Kuesioner -->
              <section id="e15-kuesioner" class="card flex flex-col gap-4" aria-labelledby="e15-h2">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="flex items-start gap-3">
                    <span class="no b3s">2</span>
                    <div>
                      <h2 id="e15-h2" class="h2">Kuesioner</h2>
                      <p class="b2s tnum m-0">{{ ringkasKuesioner }}</p>
                      <p class="b3 muted m-0">Perbandingan hanya untuk jaringan dan pertanyaan yang sama persis dengan {{ n1 }}.</p>
                    </div>
                  </div>
                  <RouterLink v-if="disalin" class="btn btn-secondary btn-sm" style="min-height: 44px" to="/admin/kuesioner"><i class="ri-survey-line" aria-hidden="true"></i>Lihat di Kuesioner</RouterLink>
                </div>
                <div v-if="!disalin" class="section flex flex-wrap items-center justify-between gap-3">
                  <div class="flex flex-col gap-1">
                    <span class="b2s tnum">{{ n1 }} memakai {{ data.lama.jaringan }} jaringan dan {{ data.lama.pertanyaan }} pertanyaan.</span>
                    <span class="b2">Salin semuanya agar hasil kedua gelombang bisa dibandingkan.</span>
                    <span v-if="dicoba" class="error-text">Salin kuesioner {{ n1 }} dulu.</span>
                  </div>
                  <button class="btn btn-secondary" style="min-height: 44px" type="button" :disabled="menyalin" @click="salin">
                    <i class="ri-file-copy-line" aria-hidden="true"></i>{{ menyalin ? 'Menyalin…' : `Salin kuesioner ${n1}` }}
                  </button>
                </div>
                <template v-else-if="data.kuesioner">
                  <div class="table-scroll relative">
                    <table class="t">
                      <caption class="sr-only">Pertanyaan {{ n2 }} dan apakah bisa dibandingkan dengan {{ n1 }}</caption>
                      <thead>
                        <tr><th scope="col">Jaringan</th><th scope="col">Kode</th><th scope="col">Pertanyaan</th><th scope="col">Dibandingkan?</th></tr>
                      </thead>
                      <tbody>
                        <tr v-for="q in data.kuesioner.baris" :key="q.kode">
                          <td class="b2">{{ q.jaringan }}{{ q.jaringanBaru ? ' (baru)' : '' }}</td>
                          <td class="b2s">{{ q.kode }}</td>
                          <td class="b2">
                            {{ q.teks }}
                            <div v-if="q.teksLama" class="b3 muted">Teks {{ n1 }}: "{{ q.teksLama }}"</div>
                          </td>
                          <td>
                            <span class="pill" :class="STATUS_TANYA[q.status].cls"><i :class="STATUS_TANYA[q.status].icon" aria-hidden="true"></i>{{ STATUS_TANYA[q.status].t }}</span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div v-if="catatanUbah" class="section flex items-start gap-2" role="note" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
                    <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
                    <div class="flex flex-col gap-1">
                      <span class="b2s">{{ catatanUbah.judul }}</span>
                      <span class="b2">{{ catatanUbah.rinci }}</span>
                      <span class="b2">Akibatnya: pertanyaan yang diubah atau ditambah tampil tanpa perbandingan, dan angka {{ n1 }} dihitung ulang dengan pertanyaan yang sama.</span>
                      <span class="b3 muted">Bila ingin tetap dibandingkan penuh, minta tim analis memakai lagi teks asli pertanyaan.</span>
                    </div>
                  </div>
                  <p v-if="data.kuesioner.dihapus.length" class="b2 m-0">
                    Tidak lagi ditanyakan: {{ data.kuesioner.dihapus.map((x) => x.kode).join(', ') }}. Pertanyaan ini tidak ikut dibandingkan.
                  </p>
                  <ul class="b2 m-0 pl-6 flex flex-col gap-1" style="list-style: disc">
                    <li>Aturan jawaban ikut disalin: pilih paling banyak {{ data.lama.batasPilihan }} rekan, atau "Tidak ada yang sesuai".</li>
                    <li>Pertanyaan diubah atau ditambah oleh tim analis di Kuesioner. Yang diubah atau ditambah otomatis ditandai "Tidak bisa dibandingkan".</li>
                    <li>Pemberitahuan untuk peserta memakai versi terbaru ({{ data.kuesioner.pemberitahuan }}).</li>
                    <li class="tnum">{{ catatanSalin }}</li>
                  </ul>
                </template>
              </section>

              <!-- 3 · Data pegawai -->
              <section v-if="pegawai" id="e15-pegawai" class="card flex flex-col gap-4" aria-labelledby="e15-h3">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="flex items-start gap-3">
                    <span class="no b3s">3</span>
                    <div>
                      <h2 id="e15-h3" class="h2">Data pegawai</h2>
                      <p class="b3 muted tnum m-0">{{ pegawai.sub }}</p>
                    </div>
                  </div>
                  <RouterLink class="btn btn-secondary btn-sm" style="min-height: 44px" to="/admin/pegawai"><i class="ri-upload-2-line" aria-hidden="true"></i>Perbarui di Data pegawai</RouterLink>
                </div>
                <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr))">
                  <div v-for="u in pegawai.ubin" :key="u.l" class="section flex flex-col gap-1">
                    <span class="h2 tnum">{{ fmtNum(u.n) }}</span><span class="b2">{{ u.l }}</span>
                  </div>
                </div>
                <p class="b2 m-0 tnum">{{ pegawai.teks }}</p>
                <p class="b3 muted m-0">Pegawai baru ikut diundang. Di perbandingan, mereka tidak dihitung sebagai perubahan dan tidak diberi label "sedikit terhubung".</p>
              </section>

              <!-- 4 · Pengingat -->
              <section id="e15-pengingat" class="card flex flex-col gap-4" aria-labelledby="e15-h4">
                <div class="flex items-start gap-3">
                  <span class="no b3s">4</span>
                  <div>
                    <h2 id="e15-h4" class="h2">Pengingat ukur ulang</h2>
                    <p class="b2s tnum m-0">3 email otomatis ke {{ fmtNum(data.penerima.orang) }} orang, pukul 09.00 WIB</p>
                    <p class="b3 muted m-0">Isi email berbeda di setiap waktu. Bila jadwal berubah, tanggal pengingat ikut menyesuaikan.</p>
                  </div>
                </div>
                <div class="flex flex-col gap-2">
                  <span class="h3">Penerima</span>
                  <div class="table-scroll relative">
                    <table class="t">
                      <caption class="sr-only">Penerima pengingat ukur ulang</caption>
                      <thead>
                        <tr><th scope="col">Peran</th><th scope="col">Siapa</th><th scope="col" class="num">Orang</th></tr>
                      </thead>
                      <tbody>
                        <tr v-for="w in data.penerima.perPeran" :key="w.peran">
                          <th scope="row" class="b2s">{{ w.label }}</th>
                          <td class="b2">{{ w.nama }}</td>
                          <td class="num tnum">{{ fmtNum(w.jumlah) }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <span class="b3 muted">Lewat email saja. WhatsApp belum tersedia untuk pengingat ini. Undangan ke responden tetap diatur di Jadwal &amp; akses dan dikirim saat pengumpulan dibuka.</span>
                </div>
                <div class="flex flex-col gap-3">
                  <span class="h3">Waktu dan isi</span>
                  <div role="tablist" aria-label="Waktu pengingat" class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
                    <button
                      v-for="w in waktu"
                      :key="w.jenis"
                      class="section flex flex-col items-start gap-1 text-left tl"
                      :class="{ 'tl-on': pilihWaktu === w.jenis }"
                      type="button"
                      role="tab"
                      :aria-selected="pilihWaktu === w.jenis"
                      aria-controls="e15-mail"
                      @click="pilihWaktu = w.jenis"
                    >
                      <span class="b2s">{{ w.label }}</span>
                      <span class="b2 tnum">{{ w.tanggal }}</span>
                      <span class="b3 muted">{{ w.tujuan }}</span>
                      <span v-if="w.catatanGeser" class="b3 muted tnum">{{ w.catatanGeser }}</span>
                      <span class="pill" :class="w.pil.cls"><i :class="w.pil.icon" aria-hidden="true"></i>{{ w.status }}</span>
                    </button>
                  </div>
                  <div class="flex flex-wrap items-end justify-between gap-3">
                    <span class="b2s tnum">Pratinjau email · {{ waktuDipilih?.label }} · {{ waktuDipilih?.tanggal }}</span>
                    <div>
                      <label class="label" for="e15-who">Pratinjau untuk</label>
                      <select id="e15-who" v-model="pilihPeran" class="field">
                        <option v-for="p in PERAN" :key="p.v" :value="p.v">{{ p.l }}</option>
                      </select>
                    </div>
                  </div>
                  <div id="e15-mail" class="section flex flex-col gap-3 b2" role="tabpanel" aria-label="Pratinjau email">
                    <template v-if="email">
                      <span class="b3 muted">Subjek: {{ email.subjek }}</span>
                      <span>{{ email.sapaan }} <span class="b3 muted">(nama diganti otomatis)</span>,</span>
                      <span v-for="(p, i) in email.paragraf" :key="i" class="tnum">{{ p }}</span>
                      <RouterLink v-if="email.tautan" class="btn btn-secondary btn-sm self-start" style="min-height: 44px" :to="email.tautan.url">
                        <i class="ri-arrow-right-line" aria-hidden="true"></i>{{ email.tautan.label }}
                      </RouterLink>
                      <span class="b3 muted">{{ email.penutup }}</span>
                    </template>
                    <span v-else-if="emailGagal" class="b2 muted">{{ emailGagal }}</span>
                    <span v-else class="b2 muted" role="status">Memuat pratinjau email…</span>
                  </div>
                  <span class="b3 muted">
                    Tautan program tindak lanjut hanya ada di email untuk peran yang bisa membuka program. Kepala divisi hanya melihat program divisinya dan program organisasi yang diikutinya. Admin perusahaan tidak melihat hasil survei, jadi emailnya tanpa tautan program.
                  </span>
                </div>
              </section>
            </div>

            <aside class="card flex flex-col gap-4" style="flex: 1 1 260px; position: sticky; top: 24px" aria-label="Ringkasan dan simpan">
              <span class="h3">Ringkasan</span>
              <ul class="b2 tnum m-0 p-0 flex flex-col gap-2" style="list-style: none">
                <li v-for="s in ringkasan" :key="s.t" class="flex items-start gap-2">
                  <i :class="s.icon" aria-hidden="true" :style="{ fontSize: '18px', color: s.color }"></i><span>{{ s.t }}</span>
                </li>
              </ul>
              <button v-if="bisaIsi" class="btn btn-primary" style="min-height: 44px" type="button" :disabled="menyimpan" @click="jadwalkan">
                <i class="ri-calendar-check-line" aria-hidden="true"></i>{{ menyimpan ? 'Menjadwalkan…' : terjadwal ? 'Simpan jadwal baru' : 'Jadwalkan ukur ulang' }}
              </button>
              <RouterLink v-else class="btn btn-secondary" style="min-height: 44px" to="/admin">Kembali ke Beranda</RouterLink>
              <span class="b3 muted tnum">{{ terakhir }}</span>
            </aside>
          </div>
        </template>
      </template>
    </LoadState>
  </AppShell>
</template>

<style scoped>
.no {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--action-soft);
  color: var(--action);
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
}
.tl {
  cursor: pointer;
  min-height: 44px;
}
.tl-on {
  border-color: var(--action);
  box-shadow: inset 0 0 0 1px var(--action);
}
</style>
