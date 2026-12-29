<script setup lang="ts">
/** C3 · Detail responden (admin): kontak dan akses, status pengisian (tanpa isi jawaban), riwayat perubahan. */
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, api, get, patch, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { initials } from '@/lib/format';
import { KANAL, jam, kapan, salin, tglPanjang, tglPendek, type Kanal, type StatusOrang } from './_komponen/tipe';

type Detail = {
  id: string;
  nama: string;
  kode: string;
  posisi: string;
  divisi: string;
  departemen: string | null;
  cabang: string | null;
  kepalaDivisi: string | null;
  kanal: Kanal;
  email: string | null;
  whatsapp: string | null;
  username: string | null;
  status: StatusOrang;
  langkah: number;
  langkahTotal: number;
  mulai: string | null;
  selesaiPada: string | null;
  dibukaTerakhir: string | null;
  aksesDiterbitkanUlang: string | null;
  kaliTerkirim: number;
  terkirimTerakhir: { kanal: Kanal; status: string; waktu: string } | null;
  emailGagalTerakhir: { jenis: string; waktu: string } | null;
  perluDicek: boolean;
  pertamaDikirim: string | null;
  antreanWa: { dispatchId: string; waUrl: string | null } | null;
  gelombangBerjalan: boolean;
  tautanMasuk: string | null;
  riwayat: { waktu: string; kejadian: string; oleh: string; nilai: string | null }[];
  /** MVP-C6: waktu ditambahkan sebagai peserta susulan; null untuk peserta awal. */
  susulan: string | null;
  divisiId: string | null;
  departemenId: string | null;
  bisaUbahPeserta: boolean;
  alasanTidakBisaHapus: string | null;
};
type Divisi = { id: string; nama: string; departemen: { id: string; nama: string }[] };
type Akses = { kanal: Kanal; status: string; waUrl: string | null; dispatchId: string | null; waktu: string };

const route = useRoute();
const qc = useQueryClient();
const id = computed(() => String(route.params.id));
const q = useQuery({ queryKey: ['pemantauan', 'detail', id], queryFn: () => get<Detail>(`/admin/pemantauan/orang/${id.value}`) });
const d = computed(() => q.data.value);
const first = computed(() => d.value?.nama.split(' ')[0] ?? '');
const notFoundErr = computed(() => q.error.value instanceof ApiError && q.error.value.status === 404);

const statusLabel = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (x.status === 'complete') return `Selesai · ${tglPanjang(x.selesaiPada).replace(/^[^,]+, /, '')}, ${jam(x.selesaiPada)}`;
  if (x.status === 'partial') return `Sebagian · ${x.langkah} dari ${x.langkahTotal} langkah`;
  return `Belum mulai · 0 dari ${x.langkahTotal} langkah`;
});
const statusPill = computed(() => (d.value?.status === 'complete' ? 'pill-good' : d.value?.status === 'partial' ? 'pill-info' : 'pill-neutral'));
const pengingatLabel = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (x.status === 'complete') return 'Tidak perlu lagi';
  if (x.kanal === 'account') return 'Diberikan langsung';
  if (x.kanal === 'email') return `${x.kaliTerkirim} email terkirim`;
  return `${x.kaliTerkirim} kali ditandai terkirim`;
});
const dibukaLabel = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (!x.dibukaTerakhir) return 'Belum pernah';
  return `${tglPendek(x.dibukaTerakhir)} ${jam(x.dibukaTerakhir)}`;
});

// ---------------- ubah kontak + kirim ulang akses
const mode = ref<'view' | 'edit'>('view');
const nilai = ref('');
const err = ref('');
const proses = ref(false);
const akses = ref<Akses | null>(null);
const ditandai = ref<string | null>(null);
const bukaLagi = ref(false);
const pesanAksi = ref('');
watch(id, () => {
  mode.value = 'view';
  akses.value = null;
  ditandai.value = null;
  pesanAksi.value = '';
});
const fieldKontak = computed<'email' | 'whatsapp'>(() => (d.value?.kanal === 'email' ? 'email' : 'whatsapp'));
const kontakSekarang = computed(() => (fieldKontak.value === 'email' ? d.value?.email : d.value?.whatsapp) ?? '');
const labelKontak = computed(() => (fieldKontak.value === 'email' ? 'Email' : 'Nomor WhatsApp'));

function mulaiUbah() {
  mode.value = 'edit';
  nilai.value = kontakSekarang.value;
  err.value = '';
  nomorSama.value = null;
}
function cekLokal(v: string): string {
  if (fieldKontak.value === 'email') return v.trim() ? '' : 'Isi email yang baru.';
  let dgt = v.replace(/\D/g, '');
  if (dgt.startsWith('62')) dgt = `0${dgt.slice(2)}`;
  if (!dgt) return 'Isi nomor WhatsApp yang baru.';
  if (!dgt.startsWith('08')) return 'Nomor diawali 08 atau +62, misalnya 0812-3456-4417.';
  if (dgt.length < 10 || dgt.length > 13) return 'Nomor belum lengkap. Isi 10–13 angka, misalnya 0812-3456-4417.';
  return '';
}
const bisaKirimUlang = computed(() => !!d.value && d.value.status !== 'complete' && d.value.gelombangBerjalan && d.value.kanal !== 'account');

// Nomor yang juga tercatat untuk pegawai lain: tampilkan peringatan, boleh tetap disimpan dengan konfirmasi.
const nomorSama = ref<{ pesan: string; kirimUlang: boolean } | null>(null);
async function simpan(kirimUlang: boolean, nomorSamaDisetujui = false) {
  err.value = cekLokal(nilai.value);
  if (err.value) return;
  proses.value = true;
  pesanAksi.value = '';
  nomorSama.value = null;
  // Buka tab lebih dulu (saat klik) agar tidak diblokir browser, lalu arahkan ke WhatsApp setelah tautan baru siap.
  const win = kirimUlang && d.value?.kanal === 'whatsapp' ? window.open('', '_blank') : null;
  try {
    const r = await patch<{ akses: Akses | null }>(`/admin/pemantauan/orang/${id.value}/kontak`, {
      [fieldKontak.value]: nilai.value,
      kirimUlang,
      nomorSamaDisetujui: nomorSamaDisetujui || undefined,
    });
    mode.value = 'view';
    akses.value = r.akses;
    ditandai.value = null;
    if (win && r.akses?.waUrl) win.location.href = r.akses.waUrl;
    else win?.close();
    if (!kirimUlang) pesanAksi.value = `${labelKontak.value} tersimpan.`;
    await qc.invalidateQueries({ queryKey: ['pemantauan'] });
  } catch (e) {
    win?.close();
    if (e instanceof ApiError && e.code === 'nomor_sama') nomorSama.value = { pesan: e.message, kirimUlang };
    else if (e instanceof ApiError) err.value = e.fields[fieldKontak.value] ?? Object.values(e.fields)[0] ?? e.message;
    else err.value = 'Belum tersimpan. Coba lagi.';
  } finally {
    proses.value = false;
  }
}

const konfirmUlang = ref(false);
async function kirimUlangSaja() {
  proses.value = true;
  pesanAksi.value = '';
  const win = d.value?.kanal === 'whatsapp' ? window.open('', '_blank') : null;
  try {
    const r = await post<Akses>(`/admin/pemantauan/orang/${id.value}/kirim-ulang-akses`);
    akses.value = r;
    ditandai.value = null;
    konfirmUlang.value = false;
    if (win && r.waUrl) win.location.href = r.waUrl;
    else win?.close();
    await qc.invalidateQueries({ queryKey: ['pemantauan'] });
  } catch (e) {
    win?.close();
    konfirmUlang.value = false;
    pesanAksi.value = e instanceof ApiError ? e.message : 'Akses belum terkirim. Coba lagi.';
  } finally {
    proses.value = false;
  }
}

const waUrlSekarang = computed(() => akses.value?.waUrl ?? d.value?.antreanWa?.waUrl ?? null);
const dispatchSekarang = computed(() => akses.value?.dispatchId ?? d.value?.antreanWa?.dispatchId ?? null);
async function tandai() {
  if (!dispatchSekarang.value) return;
  proses.value = true;
  try {
    const r = await post<{ ditandaiPada: string }>(`/admin/pemantauan/antrean-wa/${dispatchSekarang.value}/tandai`);
    ditandai.value = r.ditandaiPada;
    await qc.invalidateQueries({ queryKey: ['pemantauan'] });
  } catch (e) {
    pesanAksi.value = e instanceof ApiError ? e.message : 'Belum bisa ditandai. Coba lagi.';
  } finally {
    proses.value = false;
  }
}

const sukses = computed(() => {
  if (!akses.value) return null;
  const t = jam(akses.value.waktu);
  if (akses.value.kanal === 'email' && akses.value.status === 'email_failed')
    return { judul: `Email gagal terkirim · ${t}.`, teks: 'Layanan pengiriman email menolak email ini (biasanya kuota harian habis). Tautan baru sudah dibuat; coba Kirim ulang akses lagi nanti.' };
  if (akses.value.kanal === 'email') return { judul: `Akses baru dikirim lewat email · ${t}.`, teks: 'Tautan lama sudah tidak berlaku. Jawaban yang sudah tersimpan tidak hilang.' };
  if (ditandai.value) return { judul: `Akses baru ditandai terkirim · ${jam(ditandai.value)}.`, teks: 'Tautan lama sudah tidak berlaku. Bila tautan baru belum dibuka, orang ini masuk antrean WhatsApp pada pengingat berikutnya.' };
  return { judul: `Akses baru dibuat · ${t}.`, teks: `${bukaLagi.value ? 'WhatsApp dibuka lagi.' : 'WhatsApp terbuka di tab baru.'} Setelah pesan terkirim, tekan Tandai terkirim.` };
});
const metaKontak = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (ditandai.value) return `Ditandai terkirim · ${kapan(ditandai.value)}`;
  if (akses.value?.kanal === 'whatsapp' || x.antreanWa) return 'Belum dikirim · tautan siap di antrean';
  if (x.dibukaTerakhir) return `Tautan sudah dibuka ${kapan(x.dibukaTerakhir)}`;
  if (x.emailGagalTerakhir) return `Email terakhir gagal terkirim · ${kapan(x.emailGagalTerakhir.waktu)}${x.emailGagalTerakhir.jenis === 'invitation' ? ' · dicoba lagi otomatis' : ''}`;
  if (x.terkirimTerakhir) return `${x.terkirimTerakhir.kanal === 'email' ? 'Email terakhir terkirim' : 'Terakhir ditandai terkirim'} · ${kapan(x.terkirimTerakhir.waktu)}`;
  return 'Belum pernah dikirim';
});

// ---------------- atur ulang kata sandi (akun)
const sandiMode = ref<'idle' | 'auth' | 'baru'>('idle');
const sandiAdmin = ref('');
const sandiErr = ref('');
const sandiBaru = ref<{ username: string; kataSandi: string; berlakuSampai: string; tautanMasuk: string } | null>(null);
const disalin = ref(false);
async function buatSandi() {
  sandiErr.value = '';
  if (!sandiAdmin.value) {
    sandiErr.value = 'Kata sandi Anda belum diisi.';
    return;
  }
  proses.value = true;
  try {
    sandiBaru.value = await post(`/admin/pemantauan/orang/${id.value}/atur-ulang-sandi`, { password: sandiAdmin.value });
    sandiMode.value = 'baru';
    sandiAdmin.value = '';
    disalin.value = false;
    await qc.invalidateQueries({ queryKey: ['pemantauan', 'detail'] });
  } catch (e) {
    sandiErr.value = e instanceof ApiError ? (e.fields.password ?? e.message) : 'Kata sandi baru belum dibuat. Coba lagi.';
  } finally {
    proses.value = false;
  }
}
async function salinSandi() {
  const s = sandiBaru.value;
  if (!s) return;
  disalin.value = await salin(`Username: ${s.username}\nKata sandi awal: ${s.kataSandi}\nMasuk di: ${s.tautanMasuk}\nKata sandi ini berlaku sampai ${tglPanjang(s.berlakuSampai)} pukul ${jam(s.berlakuSampai)} dan wajib diganti saat pertama masuk.`);
}

// ---------------- MVP-C6b: pindah divisi + hapus peserta susulan
const router = useRouter();
const toast = useToast();
const unitQ = useQuery({
  queryKey: ['pemantauan', 'unit-pilihan'],
  queryFn: () => get<{ divisi: Divisi[] }>('/admin/pemantauan/unit-pilihan'),
  enabled: computed(() => !!d.value?.bisaUbahPeserta),
});
const pindah = ref({ open: false, divisiId: '', departemenId: '', err: '', proses: false });
const pindahDept = computed(() => unitQ.data.value?.divisi.find((x) => x.id === pindah.value.divisiId)?.departemen ?? []);
const pindahPesan = ref('');
function bukaPindah() {
  pindah.value = { open: true, divisiId: d.value?.divisiId ?? '', departemenId: d.value?.departemenId ?? '', err: '', proses: false };
}
function gantiDivisi() {
  pindah.value.departemenId = '';
  pindah.value.err = '';
}
async function simpanPindah() {
  const p = pindah.value;
  if (!p.divisiId) {
    p.err = 'Pilih divisi.';
    return;
  }
  const lama = [d.value?.divisi, d.value?.departemen].filter(Boolean).join(' · ');
  p.proses = true;
  try {
    const r = await post<{ divisi: string; departemen: string | null; berubah: boolean }>(`/admin/pemantauan/orang/${id.value}/pindah-unit`, {
      divisiId: p.divisiId,
      departemenId: p.departemenId || null,
    });
    p.open = false;
    pindahPesan.value = r.berubah ? `Dipindahkan dari ${lama} ke ${[r.divisi, r.departemen].filter(Boolean).join(' · ')}. Tercatat di riwayat perubahan.` : 'Unitnya sama, tidak ada yang berubah.';
    await qc.invalidateQueries({ queryKey: ['pemantauan'] });
  } catch (e) {
    p.err = e instanceof ApiError ? (e.fields.divisiId ?? e.fields.departemenId ?? e.message) : 'Belum tersimpan. Coba lagi.';
  } finally {
    p.proses = false;
  }
}

const ALASAN_HAPUS = ['Salah orang atau data ganda', 'Bukan pegawai perusahaan ini', 'Lainnya'];
const hapus = ref({ open: false, alasan: '', lainnya: '', err: '', proses: false });
function bukaHapus() {
  hapus.value = { open: true, alasan: '', lainnya: '', err: '', proses: false };
}
async function simpanHapus() {
  const h = hapus.value;
  const alasan = h.alasan === 'Lainnya' ? h.lainnya.trim() : h.alasan;
  if (!alasan) {
    h.err = h.alasan === 'Lainnya' ? 'Tulis alasannya.' : 'Pilih alasan.';
    return;
  }
  h.proses = true;
  try {
    const r = await api<{ ok: boolean; nama: string }>(`/admin/pemantauan/orang/${id.value}`, { method: 'DELETE', body: { alasan: h.alasan === 'Lainnya' ? `Lainnya: ${alasan}` : alasan } });
    h.open = false;
    toast.show(`${r.nama} dihapus dari pengumpulan.`);
    await qc.invalidateQueries({ queryKey: ['pemantauan'] });
    await router.push('/admin/pemantauan');
  } catch (e) {
    h.err = e instanceof ApiError ? (e.fields.alasan ?? e.message) : 'Belum terhapus. Coba lagi.';
    await qc.invalidateQueries({ queryKey: ['pemantauan', 'detail'] });
  } finally {
    h.proses = false;
  }
}

// ---------------- riwayat
const semuaRiwayat = ref(false);
const riwayat = computed(() => (semuaRiwayat.value ? d.value?.riwayat ?? [] : (d.value?.riwayat ?? []).slice(0, 5)));
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda', to: '/admin' }, { label: 'Pemantauan', to: '/admin/pemantauan' }, { label: 'Detail responden' }]">
    <LoadState v-if="q.isPending.value" loading />
    <div v-else-if="notFoundErr" class="card flex flex-col items-start gap-3">
      <span class="h3">Responden tidak ditemukan</span>
      <span class="b2 muted">Orang ini tidak ada di pengumpulan perusahaan Anda.</span>
      <RouterLink class="btn btn-secondary" to="/admin/pemantauan"><i class="ri-arrow-left-line" aria-hidden="true"></i>Kembali ke Pemantauan</RouterLink>
    </div>
    <LoadState v-else-if="q.isError.value || !d" :error="(q.error.value as Error | null)?.message ?? 'Data belum bisa dimuat.'" @retry="q.refetch()" />
    <article v-else class="card flex flex-col gap-6 w-full" style="max-width: 760px; padding: 0" aria-labelledby="judul-orang">
      <!-- Kepala panel -->
      <div class="flex flex-col gap-3 px-6 pt-5 pb-4" style="border-bottom: 1px solid var(--line-grey)">
        <div class="flex items-center justify-between gap-3">
          <span class="b3s muted">Detail responden</span>
          <RouterLink class="btn btn-ghost btn-icon" to="/admin/pemantauan" aria-label="Tutup detail" style="min-height: 44px; width: 44px"><i class="ri-close-line" aria-hidden="true"></i></RouterLink>
        </div>
        <div class="flex items-center gap-3">
          <span
            class="b2s"
            style="width: 40px; height: 40px; border-radius: 50%; background: var(--action-soft); color: var(--action); display: inline-flex; align-items: center; justify-content: center; flex: none"
            >{{ initials(d.nama) }}</span
          >
          <div class="flex flex-col" style="min-width: 0">
            <h1 id="judul-orang" class="h3">{{ d.nama }}</h1>
            <span class="b3 muted tnum">{{ [d.kode, d.posisi, [d.divisi, d.departemen].filter(Boolean).join(' · '), d.cabang].filter(Boolean).join(' · ') }}</span>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <span class="pill tnum" :class="statusPill">{{ statusLabel }}</span>
          <span class="pill pill-neutral"><i :class="KANAL[d.kanal].ikon" aria-hidden="true"></i>Cara masuk: {{ KANAL[d.kanal].label }}</span>
          <span v-if="d.susulan" class="pill pill-info tnum"><i class="ri-user-add-line" aria-hidden="true"></i>Peserta susulan · {{ tglPendek(d.susulan) }}</span>
        </div>
      </div>

      <div class="flex flex-col gap-6 px-6 pb-6">
        <!-- ============ KONTAK DAN AKSES ============ -->
        <section class="flex flex-col gap-3" aria-labelledby="judul-kontak">
          <h2 id="judul-kontak" class="h3">Kontak dan akses</h2>
          <p v-if="pesanAksi" class="b2" role="status">{{ pesanAksi }}</p>

          <!-- Akun -->
          <template v-if="d.kanal === 'account'">
            <div class="section flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-col gap-1">
                <span class="b3 muted">Username</span>
                <span class="h3">{{ d.username ?? '—' }}</span>
                <span class="b3 muted">{{ d.dibukaTerakhir ? `Terakhir masuk ${kapan(d.dibukaTerakhir)}.` : 'Belum pernah masuk. Masuk lewat tautan masuk perusahaan.' }}</span>
              </div>
              <button v-if="sandiMode === 'idle' && d.status !== 'complete' && d.gelombangBerjalan" class="btn btn-secondary" type="button" @click="(sandiMode = 'auth'), (sandiErr = '')">
                <i class="ri-key-2-line" aria-hidden="true"></i>Atur ulang kata sandi
              </button>
            </div>
            <div v-if="sandiMode === 'auth'" class="section flex flex-col gap-3" role="group" aria-labelledby="judul-reset">
              <span id="judul-reset" class="b2s">Buat kata sandi awal baru untuk {{ first }}?</span>
              <ul class="b2 m-0 p-0 flex flex-col gap-2" style="list-style: none">
                <li class="flex items-start gap-2"><i class="ri-close-circle-line" aria-hidden="true" style="font-size: 20px"></i><span>Kata sandi awal yang lama langsung tidak berlaku. Ini tidak bisa dibatalkan.</span></li>
                <li class="flex items-start gap-2"><i class="ri-time-line" aria-hidden="true" style="font-size: 20px"></i><span>Kata sandi baru berlaku 7 hari dan wajib diganti saat {{ first }} pertama masuk.</span></li>
              </ul>
              <div>
                <label class="label" for="sandi-admin">Masukkan kata sandi Anda</label>
                <input
                  id="sandi-admin"
                  v-model="sandiAdmin"
                  class="field"
                  :class="{ 'field-error': sandiErr }"
                  type="password"
                  autocomplete="current-password"
                  :aria-invalid="!!sandiErr"
                  aria-describedby="bantu-sandi"
                  @keyup.enter="buatSandi"
                />
                <p v-if="sandiErr" class="error-text" role="alert">{{ sandiErr }}</p>
                <p id="bantu-sandi" class="help">Untuk memastikan yang melakukan ini memang Anda.</p>
              </div>
              <div class="flex flex-wrap gap-2">
                <button class="btn btn-danger" type="button" @click="buatSandi"><i class="ri-key-2-line" aria-hidden="true"></i>{{ proses ? 'Membuat…' : 'Buat kata sandi baru' }}</button>
                <button class="btn btn-secondary" type="button" @click="(sandiMode = 'idle'), (sandiAdmin = '')">Batal</button>
              </div>
            </div>
            <div v-if="sandiMode === 'baru' && sandiBaru" class="section flex flex-col gap-3">
              <div class="flex flex-col gap-1">
                <span class="b3 muted">Kata sandi awal baru · hanya tampil sekali</span>
                <span class="h3 tnum">{{ sandiBaru.kataSandi }}</span>
                <span class="b3 muted tnum">Berlaku sampai {{ tglPanjang(sandiBaru.berlakuSampai) }} pukul {{ jam(sandiBaru.berlakuSampai) }}. Wajib diganti saat pertama masuk.</span>
              </div>
              <p class="b2 m-0">Berikan langsung ke {{ first }} bersama tautan masuk perusahaan. Jangan kirim lewat grup.</p>
              <div class="flex flex-wrap items-center gap-3">
                <button class="btn btn-secondary" type="button" @click="salinSandi"><i class="ri-file-copy-line" aria-hidden="true"></i>Salin kata sandi dan tautan masuk</button>
                <span v-if="disalin" class="b3s inline-flex items-center gap-1" role="status"><i class="ri-check-line" aria-hidden="true" style="font-size: 16px"></i>Disalin</span>
              </div>
            </div>
          </template>

          <!-- Email / WhatsApp -->
          <template v-else>
            <div v-if="d.perluDicek && !akses" class="info flex items-start gap-2" role="note" style="background: var(--status-warn-bg)">
              <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
              <span class="b2 tnum"
                ><span class="b2s">Tautan belum pernah dibuka sejak {{ tglPendek(d.pertamaDikirim) }}, walau sudah {{ d.kaliTerkirim }} kali ditandai terkirim.</span> Nomornya mungkin salah atau sudah
                berganti.<template v-if="d.kepalaDivisi"> Tanyakan ke kepala divisinya, {{ d.kepalaDivisi }}.</template></span
              >
            </div>
            <div v-if="sukses" class="info flex items-start gap-2" role="status" style="background: var(--status-good-bg)">
              <i class="ri-checkbox-circle-line" aria-hidden="true" style="font-size: 20px; color: var(--status-good-text)"></i>
              <span class="b2 tnum"><span class="b2s">{{ sukses.judul }}</span> {{ sukses.teks }}</span>
            </div>

            <div v-if="mode === 'view'" class="section flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-col gap-1" style="min-width: 0">
                <span class="b3 muted">{{ labelKontak }}</span>
                <span class="h3 tnum" style="word-break: break-all">{{ kontakSekarang || '(belum ada)' }}</span>
                <span class="b3 muted tnum">{{ metaKontak }}</span>
              </div>
              <div class="flex flex-wrap gap-2">
                <template v-if="d.kanal === 'whatsapp' && waUrlSekarang && !ditandai && d.status !== 'complete'">
                  <a class="btn btn-secondary" :href="waUrlSekarang" target="_blank" rel="noopener noreferrer" @click="bukaLagi = true"
                    ><i class="ri-whatsapp-line" aria-hidden="true"></i>{{ akses ? 'Buka WhatsApp lagi' : 'Kirim lewat WhatsApp' }}</a
                  >
                  <button class="btn btn-primary" type="button" @click="tandai"><i class="ri-check-line" aria-hidden="true"></i>{{ proses ? 'Menyimpan…' : 'Tandai terkirim' }}</button>
                </template>
                <button
                  class="btn"
                  :class="d.status === 'complete' || !d.gelombangBerjalan || akses || (d.kanal === 'whatsapp' && waUrlSekarang && !ditandai) ? 'btn-secondary' : 'btn-primary'"
                  type="button"
                  @click="mulaiUbah"
                >
                  <i class="ri-edit-line" aria-hidden="true"></i>{{ d.kanal === 'email' ? 'Ubah email' : 'Ubah nomor' }}
                </button>
              </div>
            </div>
            <button v-if="mode === 'view' && bisaKirimUlang && !akses" class="btn btn-ghost btn-sm self-start" type="button" style="min-height: 44px; padding-left: 0" @click="konfirmUlang = true">
              <i class="ri-refresh-line" aria-hidden="true"></i>Kirim ulang akses tanpa mengubah kontak
            </button>

            <div v-if="mode === 'edit'" class="section flex flex-col gap-3">
              <div>
                <label class="label" :for="`f-${fieldKontak}`">{{ d.kanal === 'email' ? 'Email baru' : 'Nomor WhatsApp baru' }}</label>
                <input
                  :id="`f-${fieldKontak}`"
                  v-model="nilai"
                  class="field tnum"
                  :class="{ 'field-error': err }"
                  :type="d.kanal === 'email' ? 'email' : 'tel'"
                  :inputmode="d.kanal === 'email' ? 'email' : 'tel'"
                  autocomplete="off"
                  :aria-invalid="!!err"
                  aria-describedby="bantu-kontak"
                  @input="(err = ''), (nomorSama = null)"
                />
                <p v-if="err" class="error-text" role="alert">{{ err }}</p>
                <p id="bantu-kontak" class="help tnum">
                  {{ d.kanal === 'email' ? `Email lama: ${d.email ?? '(belum ada)'}.` : `Nomor lama: ${d.whatsapp ?? '(belum ada)'}. Isi 10–13 angka, diawali 08 atau +62.` }}
                </p>
              </div>
              <div v-if="nomorSama" class="info flex flex-col gap-2" role="alert" style="background: var(--status-warn-bg)">
                <span class="b2 flex items-start gap-2"
                  ><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i
                  ><span><span class="b2s">{{ nomorSama.pesan }}</span> Pastikan nomor ini memang milik {{ first }}. Pesan WhatsApp berisi tautan pribadi.</span></span
                >
                <div class="flex flex-wrap gap-2">
                  <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="simpan(nomorSama.kirimUlang, true)">
                    {{ proses ? 'Menyimpan…' : 'Tetap simpan nomor ini' }}
                  </button>
                  <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="nomorSama = null">Periksa nomor lagi</button>
                </div>
              </div>
              <div v-if="bisaKirimUlang" class="flex flex-col gap-2">
                <span class="b2s">Saat Anda menekan tombol di bawah:</span>
                <ul class="b2 m-0 p-0 flex flex-col gap-2" style="list-style: none">
                  <li class="flex items-start gap-2"><i class="ri-link-unlink" aria-hidden="true" style="font-size: 20px"></i><span>Tautan lama langsung tidak berlaku.</span></li>
                  <li class="flex items-start gap-2">
                    <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i
                    ><span>Jawaban yang sudah tersimpan tidak hilang. Lewat tautan baru, ringkasannya hanya menampilkan jumlah pilihan per pertanyaan, tanpa nama rekan.</span>
                  </li>
                  <li class="flex items-start gap-2">
                    <i :class="d.kanal === 'email' ? 'ri-mail-line' : 'ri-whatsapp-line'" aria-hidden="true" style="font-size: 20px"></i
                    ><span>{{ d.kanal === 'email' ? `Email berisi tautan baru langsung terkirim ke ${first}.` : `WhatsApp Anda terbuka dengan pesan dan tautan baru untuk ${first}.` }}</span>
                  </li>
                </ul>
              </div>
              <div class="flex flex-wrap gap-2">
                <button v-if="bisaKirimUlang" class="btn btn-primary" type="button" @click="simpan(true)">
                  <i class="ri-send-plane-line" aria-hidden="true"></i>{{ proses ? 'Menyimpan…' : 'Simpan dan kirim ulang akses' }}
                </button>
                <button class="btn" :class="bisaKirimUlang ? 'btn-ghost' : 'btn-primary'" type="button" @click="simpan(false)">{{ proses && !bisaKirimUlang ? 'Menyimpan…' : 'Simpan saja' }}</button>
                <button class="btn btn-secondary" type="button" @click="(mode = 'view'), (err = '')">Batal</button>
              </div>
            </div>
          </template>
          <p v-if="d.status === 'complete'" class="b2 muted m-0">{{ first }} sudah selesai, jadi tidak perlu pengingat atau akses baru.</p>
        </section>

        <!-- ============ UNIT (MVP-C6b) ============ -->
        <section class="flex flex-col gap-3" aria-labelledby="judul-unit">
          <h2 id="judul-unit" class="h3">Unit</h2>
          <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr))">
            <div class="flex flex-col gap-1"><span class="b3 muted">Divisi</span><span class="b2s">{{ d.divisi }}</span></div>
            <div class="flex flex-col gap-1"><span class="b3 muted">Departemen</span><span class="b2s">{{ d.departemen ?? 'Tanpa departemen' }}</span></div>
          </div>
          <div v-if="pindahPesan" class="info flex items-start gap-2" role="status" style="background: var(--status-good-bg)">
            <i class="ri-checkbox-circle-line" aria-hidden="true" style="font-size: 20px; color: var(--status-good-text)"></i>
            <span class="b2">{{ pindahPesan }}</span>
          </div>
          <template v-if="d.bisaUbahPeserta">
            <div class="flex flex-wrap gap-2">
              <button class="btn btn-secondary" type="button" @click="bukaPindah"><i class="ri-arrow-left-right-line" aria-hidden="true"></i>Pindahkan divisi</button>
              <button v-if="d.susulan" class="btn btn-ghost" type="button" style="color: var(--status-alert-text)" @click="bukaHapus">
                <i class="ri-delete-bin-line" aria-hidden="true"></i>Hapus dari pengumpulan
              </button>
            </div>
            <p v-if="d.susulan" class="b3 muted m-0">Hapus hanya untuk peserta susulan yang tautannya belum pernah dibuka.</p>
          </template>
        </section>

        <!-- ============ STATUS PENGISIAN ============ -->
        <section class="flex flex-col gap-3" aria-labelledby="judul-status">
          <h2 id="judul-status" class="h3">Status pengisian</h2>
          <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr))">
            <div class="flex flex-col gap-1"><span class="b3 muted">Status</span><span class="b2s tnum">{{ statusLabel }}</span></div>
            <div class="flex flex-col gap-1">
              <span class="b3 muted">{{ d.kanal === 'account' ? 'Terakhir masuk' : 'Tautan dibuka' }}</span><span class="b2s tnum">{{ dibukaLabel }}</span>
            </div>
            <div class="flex flex-col gap-1"><span class="b3 muted">Pengingat</span><span class="b2s tnum">{{ pengingatLabel }}</span></div>
          </div>
          <p class="b3 muted m-0 flex items-center gap-1"><i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>Admin hanya melihat status. Isi dan pilihan jawaban tidak ditampilkan.</p>
        </section>

        <!-- ============ RIWAYAT ============ -->
        <section class="flex flex-col gap-3" aria-labelledby="judul-riwayat">
          <div class="flex flex-col gap-1">
            <h2 id="judul-riwayat" class="h3">Riwayat perubahan</h2>
            <p class="b3 muted m-0">Perubahan kontak dan pengiriman ulang akses juga tercatat untuk tim analis.</p>
          </div>
          <div v-if="d.riwayat.length" class="table-scroll" role="region" aria-labelledby="judul-riwayat" tabindex="0">
            <table class="t" style="min-width: 600px">
              <thead>
                <tr><th scope="col">Waktu</th><th scope="col">Kejadian</th><th scope="col">Oleh</th><th scope="col">Nilai lama → baru</th></tr>
              </thead>
              <tbody>
                <tr v-for="(h, i) in riwayat" :key="i">
                  <td class="tnum" style="white-space: nowrap">{{ tglPendek(h.waktu) }} {{ jam(h.waktu) }}</td>
                  <td>{{ h.kejadian }}</td>
                  <td style="white-space: nowrap">{{ h.oleh }}</td>
                  <td class="tnum">{{ h.nilai ?? '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="b2 muted m-0">Belum ada riwayat.</p>
          <button v-if="!semuaRiwayat && d.riwayat.length > 5" class="btn btn-ghost btn-sm self-start" type="button" style="min-height: 44px" @click="semuaRiwayat = true">
            <i class="ri-arrow-down-s-line" aria-hidden="true"></i>Tampilkan {{ d.riwayat.length - 5 }} lagi
          </button>
        </section>
      </div>
    </article>

    <!-- MVP-C6b: pindah divisi -->
    <ModalDialog :open="pindah.open" :title="`Pindahkan ${d?.nama ?? ''}`" :width="560" @close="pindah.open = false">
      <p class="b2 muted m-0">Sekarang: {{ [d?.divisi, d?.departemen].filter(Boolean).join(' · ') }}</p>
      <LoadState v-if="unitQ.isPending.value" loading />
      <template v-else>
        <div>
          <label class="label" for="f-pindah-divisi">Divisi baru</label>
          <select id="f-pindah-divisi" v-model="pindah.divisiId" class="field" :class="{ 'field-error': pindah.err }" :aria-invalid="!!pindah.err" @change="gantiDivisi">
            <option value="">Pilih divisi</option>
            <option v-for="x in unitQ.data.value?.divisi ?? []" :key="x.id" :value="x.id">{{ x.nama }}</option>
          </select>
          <p v-if="pindah.err" class="error-text" role="alert">{{ pindah.err }}</p>
          <p class="help">Hanya divisi yang sudah ada.</p>
        </div>
        <div>
          <label class="label" for="f-pindah-dept">Departemen baru <span class="b3 muted">(opsional)</span></label>
          <select id="f-pindah-dept" v-model="pindah.departemenId" class="field" :disabled="!pindahDept.length">
            <option value="">{{ pindahDept.length ? 'Tanpa departemen' : 'Divisi ini tidak punya departemen' }}</option>
            <option v-for="x in pindahDept" :key="x.id" :value="x.id">{{ x.nama }}</option>
          </select>
        </div>
        <ul class="b2 m-0 p-0 flex flex-col gap-2" style="list-style: none">
          <li class="flex items-start gap-2"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i><span>Jawaban yang sudah ada tidak berubah. Di hasil, orang ini dihitung di divisi barunya.</span></li>
          <li class="flex items-start gap-2"><i class="ri-eye-line" aria-hidden="true" style="font-size: 20px"></i><span>Kepala divisi lama tidak lagi melihat progres orang ini; kepala divisi baru melihatnya.</span></li>
          <li class="flex items-start gap-2"><i class="ri-search-line" aria-hidden="true" style="font-size: 20px"></i><span>Rekan kerja melihat divisi barunya saat mencari nama.</span></li>
        </ul>
      </template>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="pindah.open = false">Batal</button>
        <button class="btn btn-primary" type="button" :disabled="pindah.proses || unitQ.isPending.value" @click="simpanPindah">
          <i class="ri-arrow-left-right-line" aria-hidden="true"></i>{{ pindah.proses ? 'Memindahkan…' : 'Pindahkan' }}
        </button>
      </template>
    </ModalDialog>

    <!-- MVP-C6b: hapus peserta susulan -->
    <ModalDialog :open="hapus.open" :title="d?.alasanTidakBisaHapus ? `${d?.nama} tidak bisa dihapus` : `Hapus ${d?.nama} dari pengumpulan?`" :width="560" @close="hapus.open = false">
      <div v-if="d?.alasanTidakBisaHapus" class="info flex items-start gap-2" role="note" style="background: var(--status-warn-bg)">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
        <span class="b2">{{ d.alasanTidakBisaHapus }} Bila memang bukan peserta, hubungi tim HCC.</span>
      </div>
      <template v-else>
        <ul class="b2 m-0 p-0 flex flex-col gap-2" style="list-style: none">
          <li class="flex items-start gap-2"><i class="ri-link-unlink" aria-hidden="true" style="font-size: 20px"></i><span>Tautan pribadi yang sudah terkirim langsung tidak berlaku.</span></li>
          <li class="flex items-start gap-2"><i class="ri-user-unfollow-line" aria-hidden="true" style="font-size: 20px"></i><span>{{ d?.nama }} hilang dari daftar rekan kerja dan dari data pegawai.</span></li>
          <li class="flex items-start gap-2"><i class="ri-history-line" aria-hidden="true" style="font-size: 20px"></i><span>Tercatat di riwayat perubahan, termasuk alasannya.</span></li>
        </ul>
        <fieldset class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
          <legend class="label">Alasan</legend>
          <label v-for="a in ALASAN_HAPUS" :key="a" class="b2 flex items-center gap-2" style="min-height: 44px; cursor: pointer">
            <input v-model="hapus.alasan" type="radio" name="alasan-hapus" :value="a" @change="hapus.err = ''" />{{ a }}
          </label>
          <input v-if="hapus.alasan === 'Lainnya'" id="f-alasan-lain" v-model="hapus.lainnya" class="field" maxlength="180" aria-label="Tulis alasan lainnya" placeholder="Tulis alasannya" />
          <p v-if="hapus.err" class="error-text" role="alert">{{ hapus.err }}</p>
        </fieldset>
      </template>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="hapus.open = false">{{ d?.alasanTidakBisaHapus ? 'Tutup' : 'Batal' }}</button>
        <button v-if="!d?.alasanTidakBisaHapus" class="btn btn-danger" type="button" :disabled="hapus.proses" @click="simpanHapus">
          <i class="ri-delete-bin-line" aria-hidden="true"></i>{{ hapus.proses ? 'Menghapus…' : 'Hapus dari pengumpulan' }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog :open="konfirmUlang" title="Kirim ulang akses?" @close="konfirmUlang = false">
      <ul class="b2 m-0 p-0 flex flex-col gap-2" style="list-style: none">
        <li class="flex items-start gap-2"><i class="ri-link-unlink" aria-hidden="true" style="font-size: 20px"></i><span>Tautan lama langsung tidak berlaku. Ini tidak bisa dibatalkan.</span></li>
        <li class="flex items-start gap-2"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i><span>Jawaban yang sudah tersimpan tidak hilang.</span></li>
        <li class="flex items-start gap-2">
          <i :class="d?.kanal === 'email' ? 'ri-mail-line' : 'ri-whatsapp-line'" aria-hidden="true" style="font-size: 20px"></i
          ><span>{{ d?.kanal === 'email' ? `Email berisi tautan baru langsung terkirim ke ${first}.` : `WhatsApp Anda terbuka dengan pesan dan tautan baru untuk ${first}.` }}</span>
        </li>
      </ul>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="konfirmUlang = false">Batal</button>
        <button class="btn btn-danger" type="button" @click="kirimUlangSaja"><i class="ri-send-plane-line" aria-hidden="true"></i>{{ proses ? 'Mengirim…' : 'Ya, kirim ulang akses' }}</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
