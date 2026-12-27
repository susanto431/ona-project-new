<script setup lang="ts">
/** A5 · Tinjau & jadwalkan (desain MVP-A5): daftar periksa, yang akan terjadi, jadwalkan, akses akun, batalkan. */
import { computed, ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get, post } from '@/lib/api';
import { fmtDateTime, fmtNum } from '@/lib/format';
import { useToast } from '@/stores/toast';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import { errMsg, fmtYmd, hm, useLoad } from './_komponen/useLoad';

type Check = { key: string; title: string; ok: boolean; href: string; link: string; detail: string };
type T = {
  companyName: string; status: 'draft' | 'scheduled' | 'running' | 'closed'; ready: boolean; readyCount: number; checks: Check[];
  schedule: { startDate: string; startTime: string; endDate: string; endTime: string; days: number } | null;
  remindersEnabled: boolean; reminderTime: string; reminderLabel: string; invitationsSent: { email: number; whatsapp: number; at: string | null }; channels: { email: number; whatsapp: number; account: number }; invited: number;
  canCancel: boolean; scheduledAt: string | null; accountLink: string; lastDownload: { at: string; by: string | null } | null;
  accounts: { respondentId: string; name: string; code: string; division: string; branch: string | null; username: string; status: string }[];
};

const toast = useToast();
const { data, loading, error, load } = useLoad(() => get<T>('/admin/tinjau'));
const notice = ref<{ kind: 'good' | 'info'; text: string } | null>(null);
const scheduled = computed(() => !!data.value && data.value.status !== 'draft');
const s = computed(() => data.value?.schedule);
const startLabel = computed(() => (s.value ? `${fmtYmd(s.value.startDate)}, ${hm(s.value.startTime)} WIB` : '—'));
const endLabel = computed(() => (s.value ? `${fmtYmd(s.value.endDate)}, ${hm(s.value.endTime)} WIB` : '—'));
const startsNow = computed(() => !!s.value && new Date(`${s.value.startDate}T${s.value.startTime}:00+07:00`).getTime() <= Date.now());

const pill = computed(() => {
  switch (data.value?.status) {
    case 'scheduled':
      return { text: 'Terjadwal', cls: 'pill-good', icon: 'ri-calendar-line' };
    case 'running':
      return { text: 'Berjalan', cls: 'pill-info', icon: 'ri-play-circle-line' };
    case 'closed':
      return { text: 'Ditutup', cls: 'pill-neutral', icon: 'ri-lock-line' };
    default:
      return { text: 'Belum dijadwalkan', cls: 'pill-warn', icon: 'ri-time-line' };
  }
});
const heroStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  const acc = d.channels.account;
  if (d.status === 'scheduled') return `Survei dibuka ${startLabel.value}.${acc ? ` Bagikan akses untuk ${acc} pemegang akun sebelum tanggal itu.` : ''}`;
  if (d.status === 'running') return `Survei sedang berjalan sampai ${endLabel.value}.${acc ? ` Pastikan ${acc} pemegang akun sudah menerima tautan masuk dan kata sandi awal.` : ''}`;
  if (d.status === 'closed') return 'Pengumpulan sudah ditutup.';
  if (d.ready) return `Semua siap (${d.readyCount} dari ${d.checks.length}). Setelah dijadwalkan, survei dibuka otomatis ${startLabel.value}.`;
  const left = d.checks.length - d.readyCount;
  return `Tinggal ${left} langkah: ${d.checks.filter((c) => !c.ok).map((c) => c.title.toLowerCase()).join(', ')}. Penjadwalan terbuka setelah semuanya siap.`;
});
const firstBad = computed(() => data.value?.checks.find((c) => !c.ok));

// ---------- Modal ----------
const modal = ref<'sched' | 'cancel' | 'dl' | null>(null);
const busy = ref(false);
const modalErr = ref('');
const pw = ref('');
const pwErr = ref('');
function open(m: 'sched' | 'cancel' | 'dl') {
  modal.value = m;
  modalErr.value = '';
  pw.value = '';
  pwErr.value = '';
}
// Status undangan: bentuk "akan" sampai benar-benar terkirim (dispatch tercatat), baru "terkirim".
const sentAny = computed(() => !!data.value && data.value.invitationsSent.email + data.value.invitationsSent.whatsapp > 0);
const openAt = computed(() => `${fmtYmd(s.value?.startDate, false)}, ${hm(s.value?.startTime)}`);
const emailStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  if (d.invitationsSent.email > 0) return `Terkirim otomatis ${fmtDateTime(d.invitationsSent.at)}`;
  if (!d.channels.email) return 'Tidak ada';
  return `Akan terkirim otomatis saat survei dibuka, ${openAt.value}`;
});
const waStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  if (d.invitationsSent.whatsapp > 0) return `Masuk antrean ${fmtDateTime(d.invitationsSent.at)}`;
  if (!d.channels.whatsapp) return 'Tidak ada';
  return `Akan masuk antrean saat survei dibuka, ${openAt.value}`;
});

async function confirm() {
  if (!data.value) return;
  modalErr.value = '';
  if (modal.value === 'dl') return download();
  busy.value = true;
  try {
    if (modal.value === 'sched') {
      const r = await post<{ counts: { email: number; whatsapp: number; account: number }; sentNow: { email: number; whatsapp: number } }>('/admin/tinjau/jadwalkan');
      const sent = r.sentNow.email || r.sentNow.whatsapp ? ` Survei sudah dibuka: ${r.sentNow.email} email undangan terkirim, ${r.sentNow.whatsapp} pesan WhatsApp masuk antrean.` : '';
      notice.value = { kind: 'good', text: `Pengumpulan terjadwal.${r.counts.account ? ` ${r.counts.account} akun dan tautan masuk sudah dibuat.` : ''}${sent}` };
    } else {
      await post('/admin/tinjau/batalkan');
      notice.value = { kind: 'info', text: 'Jadwal dibatalkan. Akun dan tautan dicabut; tidak ada undangan yang terkirim. Jadwalkan ulang setelah memeriksa jadwal.' };
    }
    modal.value = null;
    await load(true);
  } catch (e) {
    modalErr.value = errMsg(e);
  } finally {
    busy.value = false;
  }
}
async function download() {
  if (!pw.value) {
    pwErr.value = 'Masukkan kata sandi akun Anda untuk melanjutkan.';
    return;
  }
  busy.value = true;
  try {
    const res = await fetch('/api/admin/akun/unduh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw.value }),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { message?: string; fields?: Record<string, string>; code?: string };
      throw new ApiError(res.status, String(j.code ?? res.status), j.message ?? 'Daftar akun gagal dibuat. Coba lagi.', j.fields ?? {});
    }
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'akun-responden.xlsx';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    modal.value = null;
    pw.value = '';
    toast.show('Daftar akun diunduh. Kata sandi lama tidak berlaku lagi.');
    await load(true);
  } catch (e) {
    if (e instanceof ApiError && e.fields.password) pwErr.value = e.fields.password;
    else modalErr.value = errMsg(e);
  } finally {
    busy.value = false;
  }
}
const copied = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(data.value!.accountLink);
    copied.value = true;
  } catch {
    toast.show('Tautan belum bisa disalin otomatis. Pilih teksnya lalu salin.');
  }
}
const ACC_PILL: Record<string, string> = { 'Belum dibuat kata sandi': 'pill-warn', 'Belum masuk': 'pill-neutral', 'Sudah masuk': 'pill-good' };
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda', to: '/admin' }, { label: 'Jadwal & akses', to: '/admin/jadwal' }, { label: 'Tinjau & jadwalkan' }]">
    <LoadState :loading="loading" :error="error" @retry="load()">
      <template v-if="data">
        <PageHero id="a5-h" eyebrow="Persiapan langkah 3 dari 5" title="Tinjau & jadwalkan pengumpulan" :status="heroStatus">
          <template #pill><span class="pill" :class="pill.cls"><i :class="pill.icon" aria-hidden="true"></i>{{ pill.text }}</span></template>
          <template #actions>
            <button v-if="!scheduled && data.ready" class="btn btn-primary" type="button" @click="open('sched')"><i class="ri-calendar-line" aria-hidden="true"></i>Jadwalkan pengumpulan</button>
            <RouterLink v-else-if="!scheduled && firstBad" class="btn btn-secondary" :to="firstBad.href">{{ firstBad.key === 'kuesioner' ? 'Lihat kuesioner' : `Buka ${firstBad.title.toLowerCase()}` }}</RouterLink>
            <RouterLink v-else-if="data.status === 'running' || data.status === 'closed'" class="btn btn-primary" to="/admin/pemantauan"><i class="ri-bar-chart-box-line" aria-hidden="true"></i>Buka pemantauan</RouterLink>
          </template>
        </PageHero>

        <Notice v-if="notice" :kind="notice.kind"><span>{{ notice.text }}</span></Notice>

        <section v-if="scheduled" id="akses" class="card flex flex-col gap-4" aria-labelledby="a5-akses">
          <div>
            <h2 id="a5-akses" class="h2">Akses responden</h2>
            <p class="b2 muted m-0">Email dikirim otomatis saat survei dibuka. WhatsApp dan akun Anda yang membagikan.</p>
          </div>
          <div class="table-scroll relative">
            <table class="t">
              <thead>
                <tr><th scope="col">Kanal</th><th scope="col" class="num">Orang</th><th scope="col">Status</th><th scope="col">Yang perlu Anda lakukan</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td class="b2s">Email</td>
                  <td class="num">{{ fmtNum(data.channels.email) }}</td>
                  <td><span class="pill" :class="sentAny ? 'pill-good' : 'pill-info'">{{ emailStatus }}</span></td>
                  <td class="b2 muted">Tidak ada</td>
                </tr>
                <tr>
                  <td class="b2s">WhatsApp</td>
                  <td class="num">{{ fmtNum(data.channels.whatsapp) }}</td>
                  <td><span class="pill pill-neutral">{{ waStatus }}</span></td>
                  <td class="b2">Kirim per orang dari antrean di Pemantauan</td>
                </tr>
                <tr>
                  <td class="b2s">Akun</td>
                  <td class="num">{{ fmtNum(data.channels.account) }}</td>
                  <td><span class="pill" :class="data.lastDownload ? 'pill-good' : 'pill-warn'">{{ data.lastDownload ? 'Daftar sudah diunduh' : 'Belum dibagikan' }}</span></td>
                  <td class="b2">{{ data.channels.account ? 'Bagikan tautan masuk dan kata sandi awal langsung ke orangnya' : 'Tidak ada' }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="data.channels.account" class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr))">
            <div class="section flex flex-col gap-3">
              <span class="h3">Tautan masuk untuk akun</span>
              <div>
                <label class="label" for="a5-link">Satu tautan untuk {{ data.channels.account }} pemegang akun</label>
                <div class="flex gap-2">
                  <input id="a5-link" class="field" type="text" readonly :value="data.accountLink" @focus="($event.target as HTMLInputElement).select()" />
                  <button class="btn btn-secondary" type="button" @click="copy"><i :class="copied ? 'ri-check-line' : 'ri-file-copy-line'" aria-hidden="true"></i>{{ copied ? 'Tersalin' : 'Salin tautan' }}</button>
                </div>
                <div class="help" role="status">{{ copied ? 'Tautan tersalin.' : s ? `Berlaku ${fmtYmd(s.startDate, false)} – ${fmtYmd(s.endDate, false)}.` : '' }}</div>
              </div>
            </div>
            <div class="section flex flex-col gap-3">
              <span class="h3">Daftar akun dan kata sandi awal</span>
              <span class="b2">Setiap unduhan membuat kata sandi awal baru; yang lama tidak berlaku. Berlaku 7 hari, wajib diganti saat pertama masuk.</span>
              <div><button class="btn btn-secondary" type="button" @click="open('dl')"><i class="ri-download-2-line" aria-hidden="true"></i>Unduh daftar akun</button></div>
              <span v-if="data.lastDownload" class="help" role="status">Diunduh {{ fmtDateTime(data.lastDownload.at) }} WIB oleh {{ data.lastDownload.by ?? '—' }} · tercatat di riwayat perubahan.</span>
            </div>
          </div>

          <div v-if="data.accounts.length" class="flex flex-col gap-2">
            <span class="h3">{{ data.accounts.length }} pemegang akun</span>
            <div class="table-scroll relative">
              <table class="t">
                <thead>
                  <tr><th scope="col">Nama</th><th scope="col">Divisi · cabang</th><th scope="col">Username</th><th scope="col">Status</th></tr>
                </thead>
                <tbody>
                  <tr v-for="a in data.accounts" :key="a.respondentId">
                    <td class="b2s">{{ a.name }}</td>
                    <td>{{ a.division }}{{ a.branch ? ` · ${a.branch}` : '' }}</td>
                    <td class="b3">{{ a.username }}</td>
                    <td><span class="pill" :class="ACC_PILL[a.status] ?? 'pill-neutral'">{{ a.status }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <span class="b3 muted">Kata sandi tidak pernah ditampilkan di layar.</span>
          </div>

          <div v-if="data.canCancel" class="flex flex-wrap items-center justify-between gap-3" style="padding-top: 16px; border-top: 1px solid var(--line-grey)">
            <span class="b2 muted">Perlu mengubah jadwal sebelum survei dibuka? Batalkan dulu, lalu jadwalkan ulang.</span>
            <button class="btn btn-secondary" type="button" @click="open('cancel')"><i class="ri-close-circle-line" aria-hidden="true"></i>Batalkan jadwal</button>
          </div>
        </section>

        <div class="grid gap-6 items-start" style="grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr))">
          <section class="card flex flex-col gap-4" aria-labelledby="a5-cek">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 id="a5-cek" class="h2">Daftar periksa</h2>
              <span class="pill tnum" :class="data.ready ? 'pill-good' : 'pill-warn'">{{ data.readyCount }} dari {{ data.checks.length }} siap</span>
            </div>
            <div class="flex flex-col">
              <div v-for="c in data.checks" :key="c.key" class="flex items-start gap-3" style="padding: 12px 0; border-bottom: 1px solid var(--line-grey)">
                <span
                  class="flex items-center justify-center"
                  :style="{ width: '32px', height: '32px', borderRadius: '50%', flex: 'none', background: c.ok ? 'var(--status-good-bg)' : 'var(--status-warn-bg)', color: c.ok ? 'var(--status-good-text)' : 'var(--status-warn-text)' }"
                >
                  <i :class="c.ok ? 'ri-check-line' : 'ri-time-line'" style="font-size: 20px" aria-hidden="true"></i>
                </span>
                <div style="flex: 1; min-width: 0">
                  <div class="b2s">{{ c.title }}</div>
                  <div class="b2 muted tnum">{{ c.detail }}</div>
                </div>
                <RouterLink v-if="!scheduled || c.link === 'Lihat'" class="btn btn-ghost btn-sm" :to="c.href">{{ scheduled ? 'Lihat' : c.link }}</RouterLink>
              </div>
            </div>
          </section>

          <section class="card flex flex-col gap-4" aria-labelledby="a5-terjadi">
            <h2 id="a5-terjadi" class="h2">{{ scheduled ? 'Yang terjadi' : 'Yang akan terjadi' }}</h2>
            <ol class="flex flex-col gap-4 m-0 p-0" style="list-style: none">
              <li v-if="data.channels.account" class="flex items-start gap-3">
                <span class="flex items-center justify-center" style="width: 32px; height: 32px; border-radius: 50%; flex: none; background: var(--bg-light-secondary)"><i class="ri-key-2-line" style="font-size: 16px" aria-hidden="true"></i></span>
                <div><div class="b3s muted">Saat dijadwalkan</div><div class="b2">{{ data.channels.account }} akun dan satu tautan masuk dibuat untuk Anda bagikan.</div></div>
              </li>
              <li class="flex items-start gap-3">
                <span class="flex items-center justify-center" style="width: 32px; height: 32px; border-radius: 50%; flex: none; background: var(--bg-light-secondary)"><i class="ri-send-plane-line" style="font-size: 16px" aria-hidden="true"></i></span>
                <div>
                  <div class="b3s muted tnum">{{ startLabel }}{{ !scheduled && startsNow ? ' · langsung saat dijadwalkan' : '' }}</div>
                  <div class="b2 tnum">Survei dibuka. {{ fmtNum(data.channels.email) }} email dikirim otomatis. {{ fmtNum(data.channels.whatsapp) }} pesan WhatsApp masuk antrean untuk Anda kirim.</div>
                </div>
              </li>
              <li class="flex items-start gap-3">
                <span class="flex items-center justify-center" style="width: 32px; height: 32px; border-radius: 50%; flex: none; background: var(--bg-light-secondary)"><i class="ri-alarm-line" style="font-size: 16px" aria-hidden="true"></i></span>
                <div>
                  <div class="b3s muted">{{ data.remindersEnabled ? `${data.reminderLabel} · ${hm(data.reminderTime)} WIB` : 'Pengingat otomatis mati' }}</div>
                  <div class="b2">{{ data.remindersEnabled ? 'Pengingat email otomatis ke yang belum selesai; antrean WhatsApp diperbarui.' : 'Kirim pengingat manual dari Pemantauan.' }}</div>
                </div>
              </li>
              <li class="flex items-start gap-3">
                <span class="flex items-center justify-center" style="width: 32px; height: 32px; border-radius: 50%; flex: none; background: var(--bg-light-secondary)"><i class="ri-lock-line" style="font-size: 16px" aria-hidden="true"></i></span>
                <div><div class="b3s muted tnum">{{ endLabel }}</div><div class="b2">Survei ditutup otomatis. Jawaban dikunci untuk tim analis.</div></div>
              </li>
            </ol>
          </section>
        </div>
      </template>
    </LoadState>

    <ModalDialog
      :open="!!modal"
      :title="modal === 'sched' ? 'Jadwalkan pengumpulan?' : modal === 'cancel' ? 'Batalkan jadwal?' : 'Buat kata sandi baru dan unduh?'"
      @close="modal = null"
    >
      <template v-if="modal === 'sched' && data">
        <ul class="b2 tnum flex flex-col gap-1 m-0 pl-5" style="list-style: disc">
          <li>Dibuka <span class="b2s">{{ startLabel }}</span>, ditutup <span class="b2s">{{ endLabel }}</span>.</li>
          <li v-if="startsNow"><span class="b2s">Waktu dibuka sudah tiba:</span> undangan dikirim sekarang juga.</li>
          <li>Saat survei dibuka, {{ fmtNum(data.channels.email) }} email dikirim otomatis dan {{ fmtNum(data.channels.whatsapp) }} pesan WhatsApp masuk antrean Anda.</li>
          <li v-if="data.channels.account">{{ data.channels.account }} akun dan satu tautan masuk dibuat sekarang.</li>
          <li>Bisa dibatalkan sampai survei dibuka.</li>
        </ul>
        <div v-if="modalErr" class="error-summary b2" role="alert"><span class="b2s">Jadwal gagal disimpan.</span> {{ modalErr }}</div>
      </template>
      <template v-else-if="modal === 'cancel' && data">
        <ul class="b2 flex flex-col gap-1 m-0 pl-5" style="list-style: disc">
          <li>Undangan {{ fmtYmd(s?.startDate, false) }} tidak dikirim.</li>
          <li v-if="data.channels.account">{{ data.channels.account }} akun dan tautan masuk ikut dicabut. Kata sandi yang sudah dibagikan tidak berlaku.</li>
          <li>Tautan pribadi semua responden dicabut. Anda perlu menjadwalkan ulang.</li>
        </ul>
        <div v-if="modalErr" class="error-summary b2" role="alert">{{ modalErr }}</div>
      </template>
      <template v-else-if="modal === 'dl' && data">
        <p class="b2 m-0">
          Kata sandi awal baru dibuat untuk {{ data.channels.account }} akun. <span class="b2s">Kata sandi lama langsung tidak berlaku</span>, termasuk yang sudah Anda bagikan.
        </p>
        <div class="section b3 tnum">Isi berkas (.xlsx): nama · ID · username · kata sandi awal (mis. k7Rm-q2Vx-9pT) · berlaku 7 hari · tautan masuk</div>
        <div>
          <label class="label" for="a5-pw">Kata sandi Anda</label>
          <input id="a5-pw" v-model="pw" class="field" :class="{ 'field-error': pwErr }" type="password" autocomplete="current-password" @input="pwErr = ''" @keyup.enter="confirm" />
          <div v-if="pwErr" class="error-text">{{ pwErr }}</div>
          <div class="help">Berkas ini rahasia. Berikan langsung ke orangnya; jangan kirim lewat grup.</div>
        </div>
        <div v-if="modalErr" class="error-summary b2" role="alert">{{ modalErr }}</div>
      </template>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="modal = null">{{ modal === 'cancel' ? 'Kembali' : 'Batal' }}</button>
        <button class="btn" :class="modal === 'sched' ? 'btn-primary' : 'btn-danger'" type="button" @click="confirm">
          <i :class="modal === 'sched' ? (modalErr ? 'ri-refresh-line' : 'ri-calendar-line') : modal === 'cancel' ? 'ri-close-circle-line' : 'ri-download-2-line'" aria-hidden="true"></i>
          {{ busy ? 'Memproses…' : modal === 'sched' ? (modalErr ? 'Coba lagi' : 'Jadwalkan pengumpulan') : modal === 'cancel' ? 'Ya, batalkan jadwal' : 'Buat kata sandi baru dan unduh' }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
