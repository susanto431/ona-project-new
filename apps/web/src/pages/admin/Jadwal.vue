<script setup lang="ts">
/** A4 · Jadwal & akses responden (desain MVP-A4): nilai bawaan + Ubah, dampak dari data nyata, simpan lalu tinjau. */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRouter, type RouteLocationRaw } from 'vue-router';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { get, put } from '@/lib/api';
import { fmtDateTime, fmtNum } from '@/lib/format';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import Dikeluarkan from './_komponen/Dikeluarkan.vue';
import KalimatPengantar from './_komponen/KalimatPengantar.vue';
import UbahJadwalDialog from '@/components/jadwal/UbahJadwalDialog.vue';
import HapusJadwalDialog from '@/components/jadwal/HapusJadwalDialog.vue';
import { pesanHapus, pesanUbah, type HasilHapus, type HasilUbah, type KondisiJadwal } from '@/components/jadwal/jadwal';
import { daysLabel, errFields, errMsg, fmtYmd, hm, useLoad } from './_komponen/useLoad';

type J = {
  companyName: string; status: string; editable: boolean; saved: boolean; savedAt: string | null; savedBy: string | null; today: string;
  startDate: string; startTime: string; endDate: string; endTime: string; remindersEnabled: boolean; reminderTime: string; reminderDays: number[];
  thresholdTotal: number; thresholdUnit: number; thresholdDefaults: { total: number; unit: number }; networkLimit: number; networksUsed: number;
  totalEmployees: number; invited: number; excludedCount: number; channels: { email: number; whatsapp: number; account: number };
};
type Emp = { id: string; code: string; name: string; division: string };

const { data, loading, error, load } = useLoad(() => get<J>('/admin/jadwal'));
const emps = ref<Emp[]>([]);
get<{ employees: Emp[] }>('/admin/pegawai')
  .then((r) => (emps.value = r.employees.map((e) => ({ id: e.id, code: e.code, name: e.name, division: e.division }))))
  .catch(() => {});

const f = reactive({ startDate: '', startTime: '08:00', endDate: '', endTime: '17:00', remindersEnabled: true, reminderTime: '09:00', thresholdTotal: '80', thresholdUnit: '70' });
const ed = reactive({ jadwal: false, cara: false, ingat: false, amb: false });
const submitted = ref(false);
const justSaved = ref(false);
const saving = ref(false);
const serverFields = ref<Record<string, string>>({});
const serverMsg = ref('');
const ambInfo = ref(false);

watch(
  data,
  (d) => {
    if (!d) return;
    Object.assign(f, {
      startDate: d.startDate, startTime: d.startTime, endDate: d.endDate, endTime: d.endTime, remindersEnabled: d.remindersEnabled,
      reminderTime: d.reminderTime, thresholdTotal: String(d.thresholdTotal), thresholdUnit: String(d.thresholdUnit),
    });
  },
  { immediate: true },
);
watch(f, () => {
  justSaved.value = false;
  serverFields.value = {};
});

const DAY = 86400000;
const parse = (v: string) => {
  const p = (v || '').split('-').map(Number);
  return p.length === 3 && p[0] ? Date.UTC(p[0], p[1] - 1, p[2]) : NaN;
};
/** Instan (ms) dari tanggal + jam WIB. */
const wib = (d: string, t: string) => {
  const base = parse(d);
  const [h, m] = (t || '00:00').split(':').map(Number);
  return base + (h * 60 + m) * 60000 - 7 * 3600000;
};
const v = computed(() => {
  const errs: Record<string, string> = {};
  const t0 = wib(f.startDate, f.startTime);
  const t1 = wib(f.endDate, f.endTime);
  if (isNaN(t0)) errs.startDate = 'Isi tanggal dibuka.';
  else if (data.value?.editable && t0 < Date.now() - 15 * 60000) errs.startDate = `Waktu dibuka tidak boleh sebelum sekarang (${fmtYmd(data.value.today, false)}).`;
  if (isNaN(t1)) errs.endDate = 'Isi tanggal ditutup.';
  else if (!isNaN(t0) && t1 <= t0) errs.endDate = 'Tanggal tutup harus sesudah tanggal dibuka.';
  else if (!isNaN(t0) && Math.round((parse(f.endDate) - parse(f.startDate)) / DAY) + 1 > 60) errs.endDate = 'Rentang pengumpulan paling lama 60 hari.';
  const num = (s: string) => (/^\d+$/.test(String(s).trim()) ? Number(s) : NaN);
  const aT = num(f.thresholdTotal);
  const aU = num(f.thresholdUnit);
  if (isNaN(aT) || aT < 50 || aT > 100) errs.thresholdTotal = 'Isi angka 50 sampai 100.';
  if (isNaN(aU) || aU < 50 || aU > 100) errs.thresholdUnit = 'Isi angka 50 sampai 100.';
  return { errs: { ...errs, ...serverFields.value }, aT, aU };
});
const errList = computed(() => {
  const e = v.value.errs;
  const out: { href: string; text: string }[] = [];
  if (e.startDate) out.push({ href: '#jadwal', text: `Jadwal: ${e.startDate}` });
  if (e.endDate) out.push({ href: '#jadwal', text: `Jadwal: ${e.endDate}` });
  if (e.thresholdTotal) out.push({ href: '#ambang', text: `Batas total: ${e.thresholdTotal}` });
  if (e.thresholdUnit) out.push({ href: '#ambang', text: `Batas per divisi: ${e.thresholdUnit}` });
  return out;
});
const okDates = computed(() => !v.value.errs.startDate && !v.value.errs.endDate);
const durasi = computed(() => {
  if (!okDates.value) return null;
  const a = parse(f.startDate);
  const b = parse(f.endDate);
  let work = 0;
  for (let t = a; t <= b; t += DAY) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) work++;
  }
  return { days: Math.round((b - a) / DAY) + 1, work };
});
const rentang = computed(() => (okDates.value ? `${fmtYmd(f.startDate)}, ${hm(f.startTime)} – ${fmtYmd(f.endDate)}, ${hm(f.endTime)} WIB` : 'Perbaiki tanggal'));
const target = computed(() => (data.value && !isNaN(v.value.aT) ? Math.ceil((data.value.invited * v.value.aT) / 100) : 0));
const changes = computed(() => {
  const d = data.value;
  if (!d) return [];
  const out: string[] = [];
  if (!v.value.errs.thresholdTotal && v.value.aT !== d.thresholdDefaults.total) out.push(`total ${d.thresholdDefaults.total}% → ${v.value.aT}%`);
  if (!v.value.errs.thresholdUnit && v.value.aU !== d.thresholdDefaults.unit) out.push(`per divisi ${d.thresholdDefaults.unit}% → ${v.value.aU}%`);
  return out;
});
const dirty = computed(() => {
  const d = data.value;
  if (!d) return false;
  return (
    f.startDate !== d.startDate || f.startTime !== d.startTime || f.endDate !== d.endDate || f.endTime !== d.endTime || f.remindersEnabled !== d.remindersEnabled ||
    f.reminderTime !== d.reminderTime || String(f.thresholdTotal) !== String(d.thresholdTotal) || String(f.thresholdUnit) !== String(d.thresholdUnit)
  );
});
const nav = computed(() => [
  { href: '#jadwal', label: '1 · Jadwal', err: !okDates.value },
  { href: '#cara-masuk', label: '2 · Cara masuk', err: false },
  { href: '#pengingat', label: '3 · Undangan & pengingat', err: false },
  { href: '#ambang', label: '4 · Batas minimal pengisian', err: !!(v.value.errs.thresholdTotal || v.value.errs.thresholdUnit) },
  { href: '#peserta', label: `5 · Peserta (${data.value?.excludedCount ?? 0} dikeluarkan)`, err: false },
]);

async function save() {
  submitted.value = true;
  hasil.value = null;
  serverMsg.value = '';
  if (errList.value.length) {
    if (!okDates.value) ed.jadwal = true;
    if (v.value.errs.thresholdTotal || v.value.errs.thresholdUnit) ed.amb = true;
    return;
  }
  saving.value = true;
  try {
    data.value = await put<J>('/admin/jadwal', {
      startDate: f.startDate, startTime: f.startTime, endDate: f.endDate, endTime: f.endTime, remindersEnabled: f.remindersEnabled,
      reminderTime: f.reminderTime, thresholdTotal: v.value.aT, thresholdUnit: v.value.aU,
    });
    Object.assign(ed, { jadwal: false, cara: false, ingat: false, amb: false });
    submitted.value = false;
    justSaved.value = true;
  } catch (e) {
    serverFields.value = errFields(e);
    serverMsg.value = errMsg(e);
    if (serverFields.value.startDate || serverFields.value.endDate) ed.jadwal = true;
  } finally {
    saving.value = false;
  }
}

/** Daftar dikeluarkan berubah: segarkan angka saja; isian formulir yang belum disimpan tidak disentuh. */
async function refreshCounts() {
  try {
    const r = await get<J>('/admin/jadwal');
    if (data.value) Object.assign(data.value, { invited: r.invited, excludedCount: r.excludedCount, channels: r.channels, totalEmployees: r.totalEmployees });
  } catch {
    /* angka lama tetap tampil; dimuat ulang saat halaman dibuka lagi */
  }
}

// Peringatan ubahan belum disimpan (pindah halaman di aplikasi dan menutup/memuat ulang tab).
const router = useRouter();
const leaveTo = ref<RouteLocationRaw | null>(null);
let leaving = false;
onBeforeRouteLeave((to) => {
  if (leaving || !dirty.value || locked.value) return true;
  leaveTo.value = to.fullPath;
  return false;
});
function leaveAnyway() {
  const to = leaveTo.value;
  leaveTo.value = null;
  if (!to) return;
  leaving = true;
  router.push(to);
}
const onUnload = (e: BeforeUnloadEvent) => {
  if (dirty.value && !locked.value) {
    e.preventDefault();
    e.returnValue = '';
  }
};
onMounted(() => window.addEventListener('beforeunload', onUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload));

const locked = computed(() => !!data.value && !data.value.editable);
const lockedText = computed(() =>
  data.value?.status === 'scheduled'
    ? 'Survei sudah dijadwalkan. Jadwal bisa diubah atau dihapus sampai survei dibuka. Bagian lain terkunci.'
    : data.value?.status === 'running'
      ? 'Survei sudah berjalan. Hanya tanggal tutup yang bisa diubah. Jadwal bisa dihapus selama belum ada peserta yang mulai mengisi.'
      : kondisi.value?.bukaKembali?.boleh
        ? kondisi.value.bukaKembali.perluAlasan
          ? 'Pengumpulan sudah ditutup lebih dari 14 hari. Tanggal tutup masih bisa diubah dengan menuliskan alasan, untuk membuka kembali pengumpulan. Bagian lain terkunci.'
          : 'Pengumpulan sudah ditutup. Tanggal tutup masih bisa diubah untuk membuka kembali pengumpulan. Bagian lain terkunci.'
        : kondisi.value?.bukaKembali?.alasan === 'sudah_terbit'
          ? 'Pengumpulan sudah ditutup dan hasilnya sudah diterbitkan. Jadwal tidak bisa diubah.'
          : 'Pengumpulan sudah ditutup. Jadwal tidak bisa diubah.',
);

// MVP-A4c · US-72 ubah jadwal, US-73 hapus jadwal (survei terjadwal atau berjalan). MVP-A4e · US-75 ubah setelah ditutup.
const kondisi = ref<KondisiJadwal | null>(null);
const dlg = reactive({ ubah: false, hapus: false });
const hasil = ref<{ judul: string; teks: string } | null>(null);
async function muatKondisi() {
  kondisi.value = null;
  if (!data.value || !['scheduled', 'running', 'closed'].includes(data.value.status)) return;
  try {
    kondisi.value = await get<KondisiJadwal>('/admin/jadwal/kondisi');
  } catch {
    /* tombol Ubah dan Hapus tidak tampil; muat ulang halaman untuk mencoba lagi */
  }
}
watch(() => data.value?.status, muatKondisi, { immediate: true });
async function sesudahUbah(r: HasilUbah) {
  hasil.value = {
    judul: r.dibukaKembali ? 'Jadwal baru tersimpan, pengumpulan dibuka kembali.' : 'Jadwal baru tersimpan.',
    teks: `${pesanUbah(r)}${r.dibukaKembali ? ' Tim analis diberi tahu.' : ''} Tercatat di riwayat perubahan.`,
  };
  await load(true);
  await muatKondisi();
}
async function sesudahHapus(r: HasilHapus) {
  hasil.value = { judul: 'Jadwal dihapus.', teks: pesanHapus(r) };
  await load(true);
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda', to: '/admin' }, { label: 'Jadwal & akses responden' }]">
    <LoadState :loading="loading" :error="error ? `Pengaturan gagal dimuat. Isian yang tersimpan tidak hilang. (${error})` : null" @retry="load()">
      <template v-if="data">
        <PageHero
          id="a4-h"
          eyebrow="Persiapan langkah 3 dari 5"
          title="Jadwal & akses responden"
          :status="locked ? `${rentang}.` : 'Semua bagian sudah terisi nilai yang disarankan. Periksa dampaknya, ubah bila perlu, lalu simpan dan tinjau.'"
        />

        <Notice v-if="hasil" kind="good"><span><span class="b2s">{{ hasil.judul }}</span> {{ hasil.teks }}</span></Notice>
        <Notice v-if="locked" kind="info"><span>{{ lockedText }}</span></Notice>
        <Notice v-if="submitted && errList.length" kind="alert">
          <div class="flex flex-col gap-1">
            <span class="b2s tnum">{{ errList.length }} isian perlu diperbaiki sebelum disimpan.</span>
            <a v-for="e in errList" :key="e.text" class="link b2" :href="e.href">{{ e.text }}</a>
          </div>
        </Notice>
        <Notice v-else-if="serverMsg" kind="alert"><span>{{ serverMsg }}</span></Notice>
        <Notice v-if="justSaved" kind="good"><span><span class="b2s">Tersimpan.</span> Survei belum terjadwal sampai Anda menekan "Jadwalkan pengumpulan" di langkah tinjauan.</span></Notice>

        <div class="flex flex-wrap items-start gap-6">
          <div class="flex flex-col gap-6" style="flex: 999 1 560px; min-width: 0">
            <!-- 1 Jadwal -->
            <section id="jadwal" class="card flex flex-col gap-4" aria-labelledby="a4-h1">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex items-start gap-3">
                  <span class="b3s flex items-center justify-center" style="width: 28px; height: 28px; border-radius: 50%; background: var(--action-soft); color: var(--action); flex: none">1</span>
                  <div>
                    <h2 id="a4-h1" class="h2">Jadwal</h2>
                    <p class="b2s tnum m-0">{{ rentang }}</p>
                    <p class="b3 muted tnum m-0">{{ durasi ? `${durasi.days} hari · ${durasi.work} hari kerja` : 'Durasi belum bisa dihitung' }} · survei dibuka dan ditutup otomatis</p>
                  </div>
                </div>
                <button v-if="!locked" class="btn btn-secondary btn-sm" type="button" :aria-expanded="ed.jadwal" @click="ed.jadwal = !ed.jadwal">{{ ed.jadwal ? 'Selesai' : 'Ubah' }}</button>
                <div v-else-if="kondisi && (kondisi.bisaUbah || kondisi.status === 'closed')" class="flex flex-wrap gap-2">
                  <button class="btn btn-secondary btn-sm" type="button" @click="(hasil = null), (dlg.ubah = true)"><i class="ri-edit-line" aria-hidden="true"></i>Ubah jadwal</button>
                  <button v-if="kondisi.status !== 'closed'" class="btn btn-secondary btn-sm" type="button" style="color: var(--status-alert-text)" @click="(hasil = null), (dlg.hapus = true)">
                    <i class="ri-delete-bin-line" aria-hidden="true"></i>Hapus jadwal
                  </button>
                </div>
              </div>
              <div v-if="ed.jadwal && !locked" class="section flex flex-col gap-4">
                <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
                  <div>
                    <label class="label" for="a4-mulai">Dibuka</label>
                    <div class="flex gap-2">
                      <input id="a4-mulai" v-model="f.startDate" class="field" :class="{ 'field-error': v.errs.startDate }" type="date" />
                      <input v-model="f.startTime" class="field" style="max-width: 130px" type="time" aria-label="Jam dibuka" />
                    </div>
                    <div v-if="v.errs.startDate" class="error-text">{{ v.errs.startDate }}</div>
                  </div>
                  <div>
                    <label class="label" for="a4-tutup">Ditutup</label>
                    <div class="flex gap-2">
                      <input id="a4-tutup" v-model="f.endDate" class="field" :class="{ 'field-error': v.errs.endDate }" type="date" :aria-invalid="!!v.errs.endDate" />
                      <input v-model="f.endTime" class="field" style="max-width: 130px" type="time" aria-label="Jam ditutup" />
                    </div>
                    <div v-if="v.errs.endDate" class="error-text">{{ v.errs.endDate }}</div>
                  </div>
                </div>
                <span class="help m-0">Zona waktu WIB (Jakarta, UTC+7). Jadwal bisa diperpanjang dari Pemantauan selama survei berjalan. Rentang 1–60 hari.</span>
              </div>
            </section>

            <!-- 2 Cara masuk -->
            <section id="cara-masuk" class="card flex flex-col gap-4" aria-labelledby="a4-h2">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex items-start gap-3">
                  <span class="b3s flex items-center justify-center" style="width: 28px; height: 28px; border-radius: 50%; background: var(--action-soft); color: var(--action); flex: none">2</span>
                  <div>
                    <h2 id="a4-h2" class="h2">Cara masuk responden</h2>
                    <p class="b3 muted tnum m-0">Dari {{ fmtNum(data.invited) }} yang diundang. Ditentukan dari kontak di Data pegawai.</p>
                  </div>
                </div>
                <button class="btn btn-secondary btn-sm" type="button" :aria-expanded="ed.cara" @click="ed.cara = !ed.cara">{{ ed.cara ? 'Tutup' : 'Cara kerja' }}</button>
              </div>
              <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
                <div class="section flex flex-col gap-1">
                  <span class="flex items-center gap-2"><i class="ri-mail-line" style="font-size: 20px" aria-hidden="true"></i><span class="h2 tnum">{{ fmtNum(data.channels.email) }}</span><span class="b2">orang · email</span></span>
                  <span class="b3 muted">Undangan dan pengingat dikirim otomatis.</span>
                </div>
                <div class="section flex flex-col gap-1">
                  <span class="flex items-center gap-2"><i class="ri-whatsapp-line" style="font-size: 20px" aria-hidden="true"></i><span class="h2 tnum">{{ fmtNum(data.channels.whatsapp) }}</span><span class="b2">orang · WhatsApp</span></span>
                  <span class="b3 muted">Anda kirim dari antrean WhatsApp, satu klik per orang.</span>
                </div>
                <div class="section flex flex-col gap-1">
                  <span class="flex items-center gap-2"><i class="ri-key-2-line" style="font-size: 20px" aria-hidden="true"></i><span class="h2 tnum">{{ fmtNum(data.channels.account) }}</span><span class="b2">orang · akun</span></span>
                  <span class="b3 muted">Anda bagikan tautan masuk dan kata sandi awal langsung.</span>
                </div>
              </div>
              <p class="b2 m-0 tnum">
                {{ fmtNum(data.channels.email) }} orang menerima email otomatis · {{ fmtNum(data.channels.whatsapp) }} lewat WhatsApp (Anda kirim dari antrean) · {{ fmtNum(data.channels.account) }} akun
              </p>
              <div v-if="ed.cara" class="section flex flex-col gap-2">
                <span class="b2"><span class="b2s">Aturan bawaan:</span> punya email → email; hanya punya nomor WhatsApp → WhatsApp; tanpa email dan WhatsApp → akun.</span>
                <span class="b2"><span class="b2s">WhatsApp belum otomatis.</span> Sistem menyiapkan pesan berisi tautan pribadi; Anda menekan "Kirim lewat WhatsApp" per orang, lalu tandai terkirim.</span>
                <span class="b2"><span class="b2s">Akun:</span> satu tautan masuk untuk semua pemegang akun. Kata sandi awal berlaku 7 hari dan wajib diganti saat pertama masuk.</span>
                <RouterLink class="link b2" to="/admin/pegawai">Ganti kontak per orang di Data pegawai</RouterLink>
              </div>
            </section>

            <!-- 3 Pengingat -->
            <section id="pengingat" class="card flex flex-col gap-4" aria-labelledby="a4-h3">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex items-start gap-3">
                  <span class="b3s flex items-center justify-center" style="width: 28px; height: 28px; border-radius: 50%; background: var(--action-soft); color: var(--action); flex: none">3</span>
                  <div>
                    <h2 id="a4-h3" class="h2">Undangan dan pengingat</h2>
                    <p class="b3 muted m-0">Hanya ke yang belum selesai. Berhenti saat survei ditutup.</p>
                  </div>
                </div>
                <button v-if="!locked" class="btn btn-secondary btn-sm" type="button" :aria-expanded="ed.ingat" @click="ed.ingat = !ed.ingat">{{ ed.ingat ? 'Selesai' : 'Ubah' }}</button>
              </div>
              <div class="table-scroll relative">
                <table class="t">
                  <thead>
                    <tr><th scope="col">Kanal</th><th scope="col">Undangan</th><th scope="col">Pengingat</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td class="b2s">Email</td>
                      <td class="tnum">Otomatis, {{ okDates ? fmtYmd(f.startDate) : '—' }}, {{ hm(f.startTime) }} WIB</td>
                      <td class="tnum">{{ f.remindersEnabled ? `Otomatis ${daysLabel(data?.reminderDays)} ${hm(f.reminderTime)} WIB` : 'Mati · kirim manual dari Pemantauan' }}</td>
                    </tr>
                    <tr>
                      <td class="b2s">WhatsApp</td>
                      <td>Masuk antrean; Anda kirim per orang</td>
                      <td class="tnum">{{ f.remindersEnabled ? `Antrean diperbarui ${daysLabel(data?.reminderDays)} ${hm(f.reminderTime)} WIB` : 'Mati · kirim manual dari Pemantauan' }}</td>
                    </tr>
                    <tr>
                      <td class="b2s">Akun</td>
                      <td>Anda bagikan langsung</td>
                      <td>Tidak bisa diingatkan otomatis</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-if="ed.ingat && !locked" class="section flex flex-col gap-4">
                <div class="flex flex-wrap items-end gap-6">
                  <div class="flex items-center gap-3" style="min-height: 44px">
                    <input id="a4-remind" v-model="f.remindersEnabled" class="toggle" type="checkbox" role="switch" />
                    <label class="b2s" for="a4-remind">Pengingat harian, {{ daysLabel(data?.reminderDays) }}</label>
                  </div>
                  <div>
                    <label class="label" for="a4-jam">Jam kirim</label>
                    <select id="a4-jam" v-model="f.reminderTime" class="field" :disabled="!f.remindersEnabled">
                      <option value="09:00">09.00 WIB</option>
                      <option value="08:00">08.00 WIB</option>
                      <option value="10:00">10.00 WIB</option>
                      <option value="13:00">13.00 WIB</option>
                    </select>
                  </div>
                </div>
              </div>
              <KalimatPengantar />
            </section>

            <!-- 4 Ambang -->
            <section id="ambang" class="card flex flex-col gap-4" aria-labelledby="a4-h4">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex items-start gap-3">
                  <span class="b3s flex items-center justify-center" style="width: 28px; height: 28px; border-radius: 50%; background: var(--action-soft); color: var(--action); flex: none">4</span>
                  <div>
                    <h2 id="a4-h4" class="h2">Batas minimal pengisian</h2>
                    <p class="b2s tnum m-0">
                      {{ v.errs.thresholdTotal ? '—' : `${v.aT}% total (${target} dari ${fmtNum(data.invited)})` }} · {{ v.errs.thresholdUnit ? '—' : `${v.aU}% per divisi` }}
                    </p>
                    <p class="b3 muted m-0">{{ changes.length ? 'Diubah dari bawaan. Setiap perubahan tercatat dan disebut di laporan.' : 'Nilai bawaan, belum pernah diubah. Setiap perubahan tercatat dan disebut di laporan.' }}</p>
                  </div>
                </div>
                <div class="flex gap-2">
                  <button class="btn btn-ghost btn-sm" type="button" :aria-expanded="ambInfo" aria-controls="a4-amb-info" @click="ambInfo = !ambInfo"><i class="ri-information-line" aria-hidden="true"></i>Cara membaca</button>
                  <button v-if="!locked" class="btn btn-secondary btn-sm" type="button" :aria-expanded="ed.amb" @click="ed.amb = !ed.amb">{{ ed.amb ? 'Selesai' : 'Ubah' }}</button>
                </div>
              </div>
              <div v-if="ambInfo" id="a4-amb-info" class="section flex flex-col gap-2">
                <span class="b2">80% total berarti paling sedikit 8 dari 10 yang diundang selesai mengisi. Di bawah itu, peta jaringan bisa bolong. 70% berlaku untuk setiap divisi.</span>
                <span class="b2">Bila belum tercapai, Anda bisa memperpanjang jadwal, atau tim analis memutuskan lanjut dengan catatan di laporan.</span>
              </div>
              <div v-if="ed.amb && !locked" class="section flex flex-col gap-3">
                <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
                  <div>
                    <label class="label" for="a4-amb-total">Total</label>
                    <div class="flex items-center gap-2"><input id="a4-amb-total" v-model="f.thresholdTotal" class="field" :class="{ 'field-error': v.errs.thresholdTotal }" type="number" min="50" max="100" /><span class="b2">%</span></div>
                    <div v-if="v.errs.thresholdTotal" class="error-text">{{ v.errs.thresholdTotal }}</div>
                  </div>
                  <div>
                    <label class="label" for="a4-amb-unit">Per divisi</label>
                    <div class="flex items-center gap-2"><input id="a4-amb-unit" v-model="f.thresholdUnit" class="field" :class="{ 'field-error': v.errs.thresholdUnit }" type="number" min="50" max="100" /><span class="b2">%</span></div>
                    <div v-if="v.errs.thresholdUnit" class="error-text">{{ v.errs.thresholdUnit }}</div>
                  </div>
                </div>
                <div v-if="changes.length" class="flex flex-wrap items-center justify-between gap-3">
                  <span class="b2 tnum"><span class="b2s">Akan dicatat saat disimpan:</span> {{ changes.join(', ') }}. Perubahan ini disebut di laporan.</span>
                  <button class="btn btn-ghost btn-sm" type="button" @click="Object.assign(f, { thresholdTotal: String(data.thresholdDefaults.total), thresholdUnit: String(data.thresholdDefaults.unit) })">Kembalikan ke bawaan</button>
                </div>
              </div>
              <div class="b2 tnum flex items-center gap-2"><i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>Batas jaringan: {{ data.networkLimit }} (diatur tim analis) · kuesioner ini memakai {{ data.networksUsed }}</div>
            </section>

            <!-- 5 Peserta -->
            <section id="peserta" class="card flex flex-col gap-4" aria-labelledby="a4-h5">
              <div class="flex items-start gap-3">
                <span class="b3s flex items-center justify-center" style="width: 28px; height: 28px; border-radius: 50%; background: var(--action-soft); color: var(--action); flex: none">5</span>
                <div>
                  <h2 id="a4-h5" class="h2">Peserta</h2>
                  <p class="b2s tnum m-0">{{ fmtNum(data.invited) }} diundang dari {{ fmtNum(data.totalEmployees) }} · {{ data.excludedCount }} dikeluarkan</p>
                  <p class="b3 muted m-0">Yang dikeluarkan tidak diundang, tetapi tetap bisa dipilih sebagai rekan.</p>
                </div>
              </div>
              <Dikeluarkan :employees="emps" id-prefix="a4" heading-level="h3" @changed="refreshCounts" />
            </section>
          </div>

          <aside class="card flex flex-col gap-4" style="flex: 1 1 260px; position: sticky; top: 24px" aria-label="Ringkasan dan simpan">
            <nav class="b2 flex flex-col gap-1" aria-label="Lompat ke bagian">
              <a v-for="n in nav" :key="n.href" :href="n.href" class="flex items-center gap-2" style="min-height: 36px; color: var(--text-black); text-decoration: none">
                <i :class="n.err ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'" :style="{ fontSize: '16px', color: n.err ? 'var(--status-alert-text)' : 'var(--status-good-text)' }" aria-hidden="true"></i>{{ n.label }}
              </a>
            </nav>
            <template v-if="locked">
              <RouterLink class="btn btn-primary" :to="data.status === 'scheduled' ? '/admin/tinjau' : '/admin/pemantauan'">
                {{ data.status === 'scheduled' ? 'Lihat Tinjau & jadwalkan' : 'Buka pemantauan' }}<i class="ri-arrow-right-s-line" aria-hidden="true"></i>
              </RouterLink>
            </template>
            <RouterLink v-else-if="data.saved && !dirty && !errList.length" class="btn btn-primary" to="/admin/tinjau">
              Lanjut ke Tinjau &amp; jadwalkan<i class="ri-arrow-right-s-line" aria-hidden="true"></i>
            </RouterLink>
            <button v-else class="btn btn-primary" type="button" @click="save"><i class="ri-check-line" aria-hidden="true"></i>{{ saving ? 'Menyimpan…' : 'Simpan dan tinjau' }}</button>
            <span v-if="!locked && dirty && data.saved" class="b3 muted">Ada perubahan yang belum disimpan.</span>
            <span class="b3 muted tnum">{{ data.savedAt ? `Terakhir disimpan ${fmtDateTime(data.savedAt)} WIB${data.savedBy ? ` oleh ${data.savedBy}` : ''}` : 'Belum pernah disimpan' }}</span>
          </aside>
        </div>
      </template>
    </LoadState>
    <UbahJadwalDialog :open="dlg.ubah" :kondisi="kondisi" @close="dlg.ubah = false" @selesai="sesudahUbah" />
    <HapusJadwalDialog :open="dlg.hapus" :kondisi="kondisi" @close="dlg.hapus = false" @selesai="sesudahHapus" />
    <ModalDialog :open="!!leaveTo" title="Tinggalkan tanpa menyimpan?" @close="leaveTo = null">
      <p class="b2 m-0">Ada ubahan jadwal dan akses yang belum disimpan. Bila Anda pindah halaman sekarang, ubahan itu hilang.</p>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="leaveTo = null">Tetap di sini</button>
        <button class="btn btn-danger" type="button" @click="leaveAnyway"><i class="ri-logout-box-r-line" aria-hidden="true"></i>Tinggalkan tanpa menyimpan</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
