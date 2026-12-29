<script setup lang="ts">
/**
 * Isi survei (B1 sambutan / selamat datang kembali / belum dibuka / ditutup / ganti sandi akun,
 * B2 persetujuan, B3/B5 pertanyaan, B4e sifat kerja divisi (khusus kepala divisi, sebelum periksa), B4 periksa & kirim, B4d terima kasih, keluar).
 * Langkah di URL: /isi · /isi/persetujuan · /isi/pertanyaan/:n · /isi/periksa · /isi/selesai
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { get, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import LoadState from '@/components/ui/LoadState.vue';
import RespFrame from './_komponen/RespFrame.vue';
import InfoLayar from './_komponen/InfoLayar.vue';
import Persetujuan from './_komponen/Persetujuan.vue';
import Pertanyaan from './_komponen/Pertanyaan.vue';
import Periksa from './_komponen/Periksa.vue';
import PertanyaanLain from './_komponen/PertanyaanLain.vue';
import KonfirmasiBukanSaya from './_komponen/KonfirmasiBukanSaya.vue';
import SifatKerjaB4e, { type SifatB4e } from './_komponen/SifatKerjaB4e.vue';
import { tanggalPanjang } from './_komponen/fmt';
import { answeredCount, berikut, firstUnanswered, posisi, ringkasBeban, terlihat, totalWajib, useSaya, type Saya } from './_komponen/saya';

const route = useRoute();
const router = useRouter();
const { saya, error, noSession, load } = useSaya();
const keluarState = ref<null | 'dulu' | 'perangkat' | 'bukan'>(null);
const keluarNo = ref(1);
/** MVP-B1d: layar konfirmasi "Saya bukan …" terbuka; nama & perusahaan disimpan untuk layar terima kasih (data responden dikosongkan). */
const konfirmasiBukan = ref(false);
const bukanErr = ref('');
const bukanInfo = ref<{ nama: string; perusahaan: string } | null>(null);
/** Sesi lewat akun (username + kata sandi), bukan tautan pribadi. Disimpan saat keluar karena data responden dikosongkan. */
const keluarAkun = ref(false);
const akun = computed(() => saya.value?.channel === 'account' || !!saya.value?.account);

const parts = computed(() => {
  const l = route.params.langkah;
  return (Array.isArray(l) ? l : l ? [l] : []).filter(Boolean) as string[];
});
const step = computed(() => parts.value[0] ?? '');
const qNo = computed(() => {
  const n = Number(parts.value[1]);
  const max = saya.value?.items.length ?? 6;
  return Number.isInteger(n) && n >= 1 && n <= max ? n : 0;
});

type View = 'memuat' | 'gagal' | 'tanpa-sesi' | 'keluar' | 'bukan-konfirmasi' | 'jadwal' | 'ganti-sandi' | 'menolak' | 'sambutan' | 'lanjut' | 'persetujuan' | 'pertanyaan' | 'sifat-kerja' | 'periksa' | 'selesai';
const view = computed<View>(() => {
  if (keluarState.value) return 'keluar';
  const s = saya.value;
  if (s && konfirmasiBukan.value) return 'bukan-konfirmasi';
  if (!s) return noSession.value ? 'tanpa-sesi' : error.value ? 'gagal' : 'memuat';
  if (s.wave.status !== 'running') return 'jadwal';
  if (s.account?.mustChangePassword) return 'ganti-sandi';
  if (s.consent === 'declined' || s.consent === 'withdrawn') return step.value === 'persetujuan' ? 'persetujuan' : 'menolak';
  if (s.consent === 'none') return step.value === 'persetujuan' ? 'persetujuan' : 'sambutan';
  if (step.value === 'pertanyaan' && qNo.value) return 'pertanyaan';
  if (step.value === 'periksa') return b4e.value === 'memuat' ? 'memuat' : b4e.value === 'tampil' ? 'sifat-kerja' : 'periksa';
  if (step.value === 'selesai') return s.status === 'complete' ? 'selesai' : 'periksa';
  return 'lanjut';
});

// A3b: pertanyaan lanjutan yang tidak berlaku (jawaban pintunya tidak sesuai) dilewati.
const tampilNo = computed(() => (saya.value ? terlihat(saya.value).some((i) => i.no === qNo.value) : true));
const jenisNow = computed(() => saya.value?.items[qNo.value - 1]?.kind ?? 'rekan');
watch(
  [view, qNo, tampilNo],
  () => {
    const s = saya.value;
    if (!s || view.value !== 'pertanyaan' || tampilNo.value) return;
    const n = berikut(s, qNo.value);
    void router.replace(n ? `/isi/pertanyaan/${n.no}` : '/isi/periksa');
  },
  { immediate: true },
);

// Langkah yang tidak cocok dengan keadaan → arahkan ke tempat yang benar.
watch(
  [view, step, qNo],
  () => {
    const s = saya.value;
    if (!s || view.value !== 'lanjut') return;
    if (step.value === 'persetujuan') void router.replace(`/isi/pertanyaan/${firstUnanswered(s) || 1}`);
    else if (step.value && step.value !== '') void router.replace('/isi');
  },
  { immediate: true },
);

onMounted(async () => {
  if (!saya.value) await load();
});

// ---- B4e: sifat kerja divisi, khusus kepala divisi, setelah pertanyaan terakhir dan sebelum Periksa jawaban.
// Tidak menahan survei: gagal dimuat = tidak ditampilkan; "Lewati" diingat di tab ini (bisa diisi dari halaman Sifat kerja divisi).
const sifat = ref<SifatB4e | null>(null);
const sifatMemuat = ref(false);
const sifatSelesai = ref(false);
const kunciLewati = computed(() => (saya.value ? `ona_b4e_lewati_${saya.value.code ?? saya.value.fullName}` : ''));
watch(
  () => [saya.value?.wave.status, saya.value?.consent] as const,
  async ([status, consent]) => {
    if (status !== 'running' || consent !== 'agreed' || sifat.value || sifatMemuat.value) return;
    try {
      if (kunciLewati.value && sessionStorage.getItem(kunciLewati.value)) sifatSelesai.value = true;
    } catch {
      /* sessionStorage tidak tersedia */
    }
    sifatMemuat.value = true;
    try {
      sifat.value = await get<SifatB4e>('/r/sifat-kerja');
    } catch {
      sifat.value = { tampil: false };
    } finally {
      sifatMemuat.value = false;
    }
  },
  { immediate: true },
);
const b4e = computed<'memuat' | 'tampil' | 'tidak'>(() => {
  if (sifatSelesai.value) return 'tidak';
  if (sifatMemuat.value && !sifat.value) return 'memuat';
  return sifat.value?.tampil ? 'tampil' : 'tidak';
});
function lewatiB4e() {
  try {
    if (kunciLewati.value) sessionStorage.setItem(kunciLewati.value, '1');
  } catch {
    /* abaikan */
  }
  sifatSelesai.value = true;
}
function lanjutB4e() {
  sifatSelesai.value = true;
  if (sifat.value) sifat.value = { ...sifat.value, tampil: false };
}

const s = computed(() => saya.value as Saya);
const sudah = computed(() => (saya.value ? answeredCount(saya.value) : 0));
const jumlah = computed(() => (saya.value ? totalWajib(saya.value) : 0));
/** Nomor tampil (lanjutan yang tidak berlaku tidak dihitung). */
const ke = (no: number) => (saya.value ? posisi(saya.value, no).ke : no);
const lanjutNo = computed(() => (saya.value ? firstUnanswered(saya.value) : 0));

function onConsent(next: Saya) {
  saya.value = next;
  if (next.consent === 'agreed') void router.push(`/isi/pertanyaan/${firstUnanswered(next) || 1}`);
  else void router.push('/isi');
}
function onSent() {
  void router.push('/isi/selesai');
}

// ---- keluar
const keluarBusy = ref(false);
async function keluar(kind: 'dulu' | 'perangkat') {
  if (saya.value) keluarAkun.value = akun.value;
  keluarNo.value = qNo.value || lanjutNo.value || 1;
  if (kind === 'perangkat') {
    if (keluarBusy.value) return;
    keluarBusy.value = true;
    try {
      await post('/r/keluar');
    } catch {
      /* sesi mungkin sudah berakhir; tetap anggap keluar */
    } finally {
      keluarBusy.value = false;
    }
    saya.value = null;
  }
  keluarState.value = kind;
}
function bukaKonfirmasiBukan() {
  bukanErr.value = '';
  konfirmasiBukan.value = true;
}
async function bukanSaya() {
  if (keluarBusy.value || !saya.value) return;
  keluarBusy.value = true;
  bukanErr.value = '';
  try {
    const info = { nama: saya.value.fullName, perusahaan: saya.value.companyName };
    await post('/r/bukan-saya', { yakin: true });
    bukanInfo.value = info;
    saya.value = null;
    konfirmasiBukan.value = false;
    keluarState.value = 'bukan';
  } catch (e) {
    bukanErr.value = (e as Error).message;
  } finally {
    keluarBusy.value = false;
  }
}
/** MVP-B1d: menekan Mulai / Lanjutkan inilah yang dihitung "tautan dibuka" di Pemantauan (pemindai email hanya memuat halaman). */
function tandaiMulai() {
  void post('/r/mulai').catch(() => undefined);
}
function mulai() {
  tandaiMulai();
  void router.push('/isi/persetujuan');
}
function lanjutMengisi() {
  keluarState.value = null;
}

// ---- ganti sandi (akun, masuk pertama)
const baru = ref('');
const lihat = ref(false);
const cekB = ref(false);
const gsBusy = ref(false);
const gsErr = ref('');
const pjg = computed(() => baru.value.length >= 10);
const campur = computed(() => /[A-Za-z]/.test(baru.value) && /\d/.test(baru.value));
async function simpanSandi() {
  cekB.value = true;
  gsErr.value = '';
  if (!pjg.value || !campur.value || gsBusy.value) return;
  gsBusy.value = true;
  try {
    await post('/r/ganti-sandi', { password: baru.value });
    baru.value = '';
    await load();
    useToast().show('Kata sandi tersimpan');
  } catch (e) {
    gsErr.value = (e as Error).message;
  } finally {
    gsBusy.value = false;
  }
}

// ---- menolak → berubah pikiran
const ubahPikiran = () => router.push('/isi/persetujuan');
const pLogin = typeof localStorage !== 'undefined' ? localStorage.getItem('ona_p') : null;
const masukLagi = computed(() => (pLogin ? `/isi/masuk?p=${encodeURIComponent(pLogin)}` : '/isi/masuk'));
/** Tanggal pengisian ditutup: closedAt (ditutup manual/tercatat), endsAt bila tutup sesuai jadwal. */
const tglTutup = computed(() => saya.value?.wave.closedAt ?? saya.value?.wave.endsAt ?? null);
const layarKecil = typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : true;
</script>

<template>
  <!-- Memuat / gagal -->
  <RespFrame v-if="view === 'memuat' || view === 'gagal'">
    <LoadState :loading="view === 'memuat'" :error="error" @retry="load" />
  </RespFrame>

  <!-- Tanpa sesi -->
  <RespFrame v-else-if="view === 'tanpa-sesi'" center>
    <InfoLayar icon="ri-link-unlink" tone="warn" title="Buka tautan pribadi Anda" :text="noSession ?? ''" />
    <p class="b2 muted">Tautan pribadi ada di email atau WhatsApp dari admin perusahaan. Tautan hilang? Minta tautan baru ke admin perusahaan.</p>
    <RouterLink v-if="pLogin" :to="`/isi/masuk?p=${encodeURIComponent(pLogin)}`" class="link b2 r-tap flex items-center">Masuk dengan username dan kata sandi</RouterLink>
  </RespFrame>

  <!-- Keluar dulu / keluar dari perangkat -->
  <RespFrame v-else-if="view === 'keluar'" center>
    <InfoLayar
      v-if="keluarState === 'dulu'"
      icon="ri-checkbox-circle-line"
      tone="good"
      title="Jawaban Anda aman"
      :text="`Anda berhenti di pertanyaan ${ke(keluarNo)} dari ${terlihat(s).length}. ${keluarAkun ? 'Masuk lagi dengan username dan kata sandi Anda' : 'Buka lagi tautan pribadi Anda'} kapan saja${s.wave.endsAt ? ` sampai ${tanggalPanjang(s.wave.endsAt)}` : ''}.`"
    />
    <InfoLayar
      v-else-if="keluarState === 'bukan'"
      icon="ri-checkbox-circle-line"
      tone="good"
      title="Terima kasih"
      :text="bukanInfo ? `Admin ${bukanInfo.perusahaan} akan memeriksa kontak ${bukanInfo.nama}. Mohon jangan isi survei ini. Anda boleh menutup halaman ini.` : 'Admin perusahaan akan memeriksa kontak pemilik tautan ini. Mohon jangan isi survei ini. Anda boleh menutup halaman ini.'"
    />
    <InfoLayar
      v-else
      icon="ri-logout-box-r-line"
      title="Anda sudah keluar dari perangkat ini"
      :text="
        keluarAkun
          ? 'Jawaban tetap tersimpan. Untuk melanjutkan atau mengubahnya, masuk lagi dengan username dan kata sandi Anda di perangkat mana pun. Anda boleh menutup halaman ini.'
          : 'Jawaban tetap tersimpan. Untuk melanjutkan atau mengubahnya, buka lagi tautan pribadi Anda di perangkat mana pun. Anda boleh menutup halaman ini.'
      "
    />
    <p v-if="keluarState !== 'bukan' && !keluarAkun" class="b2 muted">Tautan hilang? Minta tautan baru ke admin perusahaan.</p>
    <RouterLink v-if="keluarState === 'perangkat' && keluarAkun" :to="masukLagi" class="btn btn-primary r-big r-full" @click="keluarState = null">Masuk lagi dengan username</RouterLink>
    <template v-if="keluarState === 'dulu'" #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="lanjutMengisi">Lanjut mengisi sekarang</button>
      <button type="button" class="btn btn-ghost r-tap" @click="keluar('perangkat')">{{ keluarBusy ? 'Memproses…' : 'Keluar dari perangkat ini' }}</button>
    </template>
  </RespFrame>

  <!-- Belum dibuka / sudah ditutup -->
  <RespFrame v-else-if="view === 'jadwal'" :company="s.companyName" center>
    <InfoLayar
      :icon="s.wave.status === 'scheduled' || s.wave.status === 'draft' ? 'ri-time-line' : 'ri-lock-line'"
      :title="s.wave.status === 'scheduled' || s.wave.status === 'draft' ? 'Survei belum dibuka' : 'Pengisian sudah ditutup'"
      :text="
        s.wave.status === 'scheduled' || s.wave.status === 'draft'
          ? `Pengisian dibuka${s.wave.startsAt ? ` ${tanggalPanjang(s.wave.startsAt)}` : ' sesuai jadwal dari admin'}. Buka lagi tautan ini mulai saat itu.`
          : `Pengisian ditutup${tglTutup ? ` ${tanggalPanjang(tglTutup)}` : ''}. Jawaban tidak bisa diisi atau diubah lagi. Terima kasih atas waktu Anda.`
      "
    />
    <p v-if="s.admin" class="b2 muted">Ada pertanyaan? Hubungi {{ s.admin.name }}, admin perusahaan{{ s.admin.department ? ` (${s.admin.department})` : '' }}.</p>
  </RespFrame>

  <!-- Ganti kata sandi awal (akun) -->
  <RespFrame v-else-if="view === 'ganti-sandi'" :company="s.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Buat kata sandi Anda</h1>
      <p class="r-b1 muted">Kata sandi dari admin hanya untuk masuk pertama. Ganti dengan kata sandi yang hanya Anda ketahui.</p>
    </div>
    <div v-if="gsErr" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ gsErr }}</p></div>
    <form class="flex flex-col gap-4" novalidate @submit.prevent="simpanSandi">
      <div>
        <label class="label" for="b1-baru">Kata sandi baru</label>
        <div class="r-pf">
          <i class="ri-lock-line r-ico" aria-hidden="true"></i>
          <input
            id="b1-baru"
            v-model="baru"
            :class="['field', 'r-eyepad', cekB && !(pjg && campur) ? 'field-error' : '']"
            :type="lihat ? 'text' : 'password'"
            autocomplete="new-password"
            aria-describedby="b1-syarat"
            :aria-invalid="cekB && !(pjg && campur)"
          />
          <button type="button" class="r-eye" :aria-label="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" @click="lihat = !lihat">
            <i :class="lihat ? 'ri-eye-off-line' : 'ri-eye-line'" aria-hidden="true"></i>
          </button>
        </div>
        <p v-if="cekB && !(pjg && campur)" class="error-text">Kata sandi belum memenuhi syarat di bawah.</p>
      </div>
      <ul id="b1-syarat" class="flex flex-col gap-2" style="list-style: none; margin: 0; padding: 0" aria-label="Syarat kata sandi">
        <li v-for="r in [{ ok: pjg, t: 'Minimal 10 karakter' }, { ok: campur, t: 'Ada huruf dan angka' }]" :key="r.t" class="flex gap-2 items-center">
          <i
            :class="r.ok ? 'ri-checkbox-circle-line' : 'ri-checkbox-blank-circle-line'"
            aria-hidden="true"
            :style="{ fontSize: '20px', color: r.ok ? 'var(--status-good-text)' : 'var(--text-black-secondary)' }"
          ></i>
          <span class="b2">{{ r.t }}</span>
        </li>
      </ul>
      <button type="submit" class="sr-only" tabindex="-1">Simpan</button>
    </form>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :aria-busy="gsBusy" @click="simpanSandi">{{ gsBusy ? 'Menyimpan…' : 'Simpan dan lanjut' }}</button>
    </template>
  </RespFrame>

  <!-- Tidak ikut tercatat -->
  <RespFrame v-else-if="view === 'menolak'" :company="s.companyName" center>
    <InfoLayar
      icon="ri-checkbox-circle-line"
      :title="s.consent === 'withdrawn' ? 'Persetujuan Anda sudah ditarik' : 'Pilihan Anda tercatat'"
      :text="
        s.consent === 'withdrawn'
          ? 'Jawaban Anda sudah dihapus dan tidak dipakai dalam analisis. Anda tidak akan menerima pengingat lagi. Anda boleh menutup halaman ini.'
          : 'Anda tidak ikut survei ini dan tidak akan menerima pengingat lagi. Anda boleh menutup halaman ini.'
      "
    />
    <template #kaki>
      <button type="button" class="btn btn-secondary r-big r-full" @click="ubahPikiran">Saya berubah pikiran</button>
      <button type="button" class="btn btn-ghost r-tap" @click="keluar('perangkat')">Keluar dari perangkat ini</button>
    </template>
  </RespFrame>

  <!-- MVP-B1d konfirmasi "Saya bukan …" -->
  <KonfirmasiBukanSaya
    v-else-if="view === 'bukan-konfirmasi'"
    :company="s.companyName"
    :nama="s.fullName"
    :wa="s.channel === 'whatsapp'"
    :busy="keluarBusy"
    :error="bukanErr"
    @laporkan="bukanSaya"
    @kembali="konfirmasiBukan = false"
  />

  <!-- B1 sambutan -->
  <RespFrame v-else-if="view === 'sambutan'" :company="s.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Halo, {{ s.firstName }}</h1>
      <template v-if="s.pengantar?.paragraf.length">
        <p v-for="(par, i) in s.pengantar.paragraf" :key="i" class="r-b1" style="white-space: pre-line">{{ par }}</p>
      </template>
      <p v-else class="r-b1">{{ s.companyName }} mengajak Anda mengisi survei singkat tentang siapa rekan kerja Anda sehari-hari.</p>
      <p v-if="s.pengantar?.nama" class="r-b1">
        <span class="r-b1s">{{ s.pengantar.nama }}</span><br /><span class="b2 muted">{{ s.pengantar.jabatan ? `${s.pengantar.jabatan}, ${s.companyName}` : s.companyName }}</span>
      </p>
    </div>
    <div class="flex flex-col gap-3">
      <div class="r-fakta"><i class="ri-survey-line" aria-hidden="true"></i><span class="r-b1 tnum">{{ ringkasBeban(s) }}</span></div>
      <div v-if="s.wave.endsAt" class="r-fakta"><i class="ri-calendar-line" aria-hidden="true"></i><span class="r-b1">Isi sampai {{ tanggalPanjang(s.wave.endsAt) }}</span></div>
      <div class="r-fakta"><i class="ri-checkbox-circle-line" aria-hidden="true"></i><span class="r-b1">Tersimpan otomatis, bisa dilanjutkan nanti</span></div>
    </div>
    <section class="section flex flex-col gap-2" aria-labelledby="b1-privasi" style="padding: 16px">
      <h2 id="b1-privasi" class="r-b1s flex gap-2 items-center" style="margin: 0">
        <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Siapa yang melihat jawaban Anda
      </h2>
      <p class="b2">{{ s.privacy }}</p>
    </section>
    <p class="b2 muted">Ini bukan penilaian kinerja.{{ akun ? '' : ' Tautan ini khusus untuk Anda.' }}</p>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="mulai">Mulai</button>
      <button v-if="!akun" type="button" class="btn btn-ghost r-tap" @click="bukaKonfirmasiBukan">Saya bukan {{ s.fullName }}</button>
      <button v-else type="button" class="btn btn-ghost r-tap" @click="keluar('perangkat')">Keluar dari perangkat ini</button>
    </template>
  </RespFrame>

  <!-- B1 selamat datang kembali -->
  <RespFrame v-else-if="view === 'lanjut'" :company="s.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Selamat datang kembali, {{ s.firstName }}</h1>
      <p v-if="s.status === 'complete'" class="r-b1">
        Jawaban Anda sudah terkirim{{ s.submittedAt ? ` ${tanggalPanjang(s.submittedAt)}` : '' }}. Anda masih bisa mengubahnya{{ s.wave.endsAt ? ` sampai ${tanggalPanjang(s.wave.endsAt)}` : '' }}.
      </p>
      <p v-else-if="lanjutNo" class="r-b1">
        Anda sudah menjawab {{ sudah }} dari {{ jumlah }} pertanyaan wajib. Lanjutkan dari pertanyaan {{ ke(lanjutNo) }}.
      </p>
      <p v-else class="r-b1">Semua pertanyaan sudah dijawab. Periksa lalu kirim jawaban Anda.</p>
    </div>
    <div class="flex flex-col gap-2">
      <div class="b2 flex justify-between"><span>Kemajuan</span><span class="b2s tnum">{{ sudah }} dari {{ jumlah }}</span></div>
      <div class="bar" role="progressbar" aria-label="Kemajuan pengisian" aria-valuemin="0" :aria-valuemax="jumlah" :aria-valuenow="sudah">
        <span :style="{ width: `${Math.round((sudah / Math.max(1, jumlah)) * 100)}%` }"></span>
      </div>
    </div>
    <div v-if="s.wave.endsAt" class="r-fakta"><i class="ri-calendar-line" aria-hidden="true"></i><span class="r-b1">Isi sampai {{ tanggalPanjang(s.wave.endsAt) }}</span></div>
    <template #kaki>
      <RouterLink v-if="s.status === 'complete' || !lanjutNo" to="/isi/periksa" class="btn btn-primary r-big r-full" @click="tandaiMulai">{{ s.status === 'complete' ? 'Periksa atau ubah jawaban' : 'Periksa dan kirim' }}</RouterLink>
      <RouterLink v-else :to="`/isi/pertanyaan/${lanjutNo}`" class="btn btn-primary r-big r-full" @click="tandaiMulai">Lanjutkan pertanyaan {{ ke(lanjutNo) }}</RouterLink>
      <RouterLink to="/isi/data-saya" class="btn btn-ghost r-tap">Data saya dan persetujuan</RouterLink>
    </template>
  </RespFrame>

  <Persetujuan v-else-if="view === 'persetujuan'" :saya="s" @done="onConsent" />
  <template v-else-if="view === 'pertanyaan'">
    <template v-if="tampilNo">
      <PertanyaanLain v-if="jenisNow !== 'rekan'" :key="`l-${qNo}`" :saya="s" :no="qNo" @keluar="keluar" />
      <Pertanyaan v-else :key="qNo" :saya="s" :no="qNo" @keluar="keluar" />
    </template>
  </template>
  <SifatKerjaB4e v-else-if="view === 'sifat-kerja' && sifat" :data="sifat" :company="s.companyName" @lewati="lewatiB4e" @lanjut="lanjutB4e" />
  <Periksa v-else-if="view === 'periksa'" :saya="s" @sent="onSent" />

  <!-- B4d terima kasih -->
  <RespFrame v-else-if="view === 'selesai'" :company="s.companyName">
    <div class="r-round r-round-good" style="margin-top: 8px"><i class="ri-checkbox-circle-line" aria-hidden="true"></i></div>
    <div class="flex flex-col gap-2">
      <h1 class="h1">Terima kasih, {{ s.firstName }}</h1>
      <p v-if="s.submittedAt" class="r-b1">Jawaban Anda terkirim {{ tanggalPanjang(s.submittedAt) }}.</p>
    </div>
    <div class="section flex flex-col gap-3" style="padding: 16px">
      <p class="b2 flex gap-3 items-start">
        <i class="ri-edit-line" aria-hidden="true" style="font-size: 20px; color: var(--action); flex: none"></i>
        Ingin mengubah? {{ akun ? 'Masuk lagi dengan username Anda' : 'Buka lagi tautan yang sama' }}{{ s.wave.endsAt ? ` sampai ${tanggalPanjang(s.wave.endsAt)}` : '' }}.
      </p>
      <p class="b2 flex gap-3 items-start">
        <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px; color: var(--action); flex: none"></i>{{ s.privacy }}
      </p>
    </div>
    <p v-if="layarKecil" class="b2 muted">Memakai ponsel bersama? Keluar dari perangkat ini.</p>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :aria-busy="keluarBusy" @click="keluar('perangkat')">
        <i class="ri-logout-box-r-line" aria-hidden="true"></i>{{ keluarBusy ? 'Memproses…' : 'Keluar dari perangkat ini' }}
      </button>
      <RouterLink to="/isi/periksa" class="btn btn-ghost r-tap">Ubah jawaban</RouterLink>
    </template>
  </RespFrame>
</template>
