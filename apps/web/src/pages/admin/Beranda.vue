<script setup lang="ts">
/** A1 · Beranda gelombang (desain MVP-A1): tahap, ringkasan, satu CTA sesuai tahap. */
import { computed, ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import { get } from '@/lib/api';
import { fmtDateShort, fmtNum, fmtPct } from '@/lib/format';
import { fmtYmd, hm, useLoad } from './_komponen/useLoad';
import { CATATAN_RILIS, IKON_TINGKAT, KPI_TINGKAT, LABEL_TINGKAT, PILL_TINGKAT, tingkatDari } from '@/pages/pemantauan/_komponen/tipe';

type Sched = { startDate: string; startTime: string; endDate: string; endTime: string; days: number; workDays: number };
type Beranda = {
  company: { name: string; unitHeadTitle: string };
  today: string;
  /** Versi hasil yang sudah terbit (tanpa isi). gelombangIni = false: hasil gelombang sebelumnya, gelombang ini ukur ulang. */
  hasil: { versi: string; terbitPada: string | null; gelombangIni: boolean } | null;
  wave: { id: string; name: string; status: 'draft' | 'scheduled' | 'running' | 'closed'; ukurUlang: boolean; thresholdTotal: number; thresholdUnit: number; thresholdDefault: boolean; schedule: Sched | null };
  questionnaire: { locked: boolean; lockedAt: string | null; version: string; questions: number; networks: number; minutes: number } | null;
  checks: { key: string; title: string; done: boolean; detail: string }[];
  summary: { employees: number; invited: number; excluded: number; channels: { email: number; whatsapp: number; account: number } };
  progress: { invited: number; complete: number; percent: number; target: number; need: number; day: number | null; daysLeft: number | null } | null;
};

const { data, loading, error, load } = useLoad(() => get<Beranda>('/admin/beranda'));

const todayLabel = computed(() =>
  data.value ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(data.value.today)) : '',
);
const done = (k: string) => !!data.value?.checks.find((c) => c.key === k)?.done;

/** Tahap 1–5 sesuai desain. */
const view = computed(() => {
  const d = data.value;
  if (!d) return null;
  const st = d.wave.status;
  const s = d.wave.schedule;
  const dataOk = done('data') && done('heads');
  const locked = done('kuesioner');
  const saved = done('jadwal');
  const scheduled = st !== 'draft';
  const year = s ? s.endDate.slice(0, 4) : (/\b(20\d\d)\b/.exec(d.wave.name)?.[1] ?? new Date(d.today).getFullYear());
  type Step = { n: number; title: string; status: string; state: 'done' | 'now' | 'next'; to?: string; link?: string };
  const prepNow = !dataOk ? 1 : !locked ? 2 : 3;
  const st3: Step['state'] = scheduled ? 'done' : prepNow === 3 ? 'now' : 'next';
  const hasilIni = d.hasil?.gelombangIni ? d.hasil : null;
  const steps: Step[] = [
    {
      n: 1, title: 'Data pegawai', state: dataOk ? 'done' : 'now', to: '/admin/pegawai', link: dataOk ? 'Lihat' : 'Buka',
      status: dataOk ? `Selesai · ${fmtNum(d.summary.employees)} pegawai` : d.summary.employees ? d.checks.find((c) => c.key === 'heads')!.detail : 'Belum ada data',
    },
    {
      n: 2, title: 'Kuesioner', state: locked ? 'done' : prepNow === 2 ? 'now' : 'next', to: '/admin/kuesioner', link: 'Lihat',
      status: locked && d.questionnaire?.lockedAt
        ? `Dikunci ${fmtDateShort(d.questionnaire.lockedAt)} · v${d.questionnaire.version}`
        : d.wave.ukurUlang ? 'Salinan gelombang sebelumnya · menunggu dikunci tim analis' : 'Menunggu tim analis',
    },
    {
      n: 3, title: 'Jadwal & akses', state: st3,
      to: scheduled ? '/admin/tinjau' : saved ? '/admin/jadwal' : undefined, link: scheduled ? 'Lihat akses' : saved ? 'Lihat' : undefined,
      // Tanggal ukur ulang disimpan dari E15 sebelum kuesioner dikunci: tampilkan apa adanya, jangan "Belum diatur".
      status: scheduled && s
        ? `Terjadwal ${fmtYmd(s.startDate, false)} – ${fmtYmd(s.endDate, false)}`
        : saved && s
          ? st3 === 'now' ? 'Tersimpan · tinggal dijadwalkan' : `Tanggal tersimpan ${fmtYmd(s.startDate, false)} – ${fmtYmd(s.endDate, false)} · undangan belum dijadwalkan`
          : st3 === 'now' ? 'Anda di sini' : 'Belum diatur',
    },
    {
      n: 4, title: 'Pengumpulan', state: st === 'running' ? 'now' : st === 'closed' ? 'done' : 'next', to: st === 'running' || st === 'closed' ? '/admin/pemantauan' : undefined, link: st === 'running' ? 'Pantau' : st === 'closed' ? 'Lihat' : undefined,
      status:
        st === 'running' && d.progress
          ? `Hari ke-${d.progress.day} dari ${s?.days ?? '—'} · ${fmtPct(d.progress.percent)} selesai`
          : st === 'closed' && d.progress
            ? `Ditutup · ${fmtPct(d.progress.percent)} selesai`
            : s && saved
              ? `Dibuka ${fmtYmd(s.startDate, false)}, ${hm(s.startTime)}`
              : 'Belum dijadwalkan',
    },
    hasilIni
      ? { n: 5, title: 'Analisis & laporan', state: 'done', status: `Hasil terbit · Versi ${hasilIni.versi} · Anda tidak melihat isinya` }
      : st === 'closed'
        ? { n: 5, title: 'Analisis & laporan', state: 'now', status: 'Tim analis menyiapkan hasil' }
        : { n: 5, title: 'Analisis & laporan', state: 'next', status: s ? `Oleh tim analis sesudah ${fmtYmd(s.endDate, false).replace(/ \d{4}$/, '')}` : 'Oleh tim analis sesudah pengumpulan' },
  ];

  let eyebrow = `${todayLabel.value} · Persiapan langkah ${prepNow} dari 5`;
  let title = `Survei jaringan kerja ${year} · Persiapan`;
  let status = '';
  let cta = { label: '', to: '' };
  if (st === 'running' && d.progress) {
    const p = d.progress;
    eyebrow = `${todayLabel.value} · Pengumpulan hari ke-${p.day} dari ${s?.days ?? '—'}`;
    title = `Survei jaringan kerja ${year} · Pengumpulan berjalan`;
    const left = p.daysLeft === 0 ? 'Ditutup hari ini.' : `Ditutup ${p.daysLeft} hari lagi.`;
    status = `${fmtNum(p.complete)} dari ${fmtNum(p.invited)} orang selesai. ${p.need > 0 ? `Perlu ${fmtNum(p.need)} orang lagi untuk batas minimal ${d.wave.thresholdTotal}%.` : `Batas minimal ${d.wave.thresholdTotal}% sudah tercapai.`} ${left}`;
    cta = { label: 'Pantau pengisian', to: '/admin/pemantauan' };
  } else if (st === 'closed') {
    eyebrow = `${todayLabel.value} · Pengumpulan ditutup`;
    title = `Survei jaringan kerja ${year} · Pengumpulan ditutup`;
    const isi = d.progress ? `${fmtNum(d.progress.complete)} dari ${fmtNum(d.progress.invited)} orang selesai.` : 'Pengumpulan sudah ditutup.';
    if (hasilIni) {
      eyebrow = `${todayLabel.value} · Hasil terbit`;
      title = `Survei jaringan kerja ${year} · Hasil terbit`;
      status = `${isi} Hasil Versi ${hasilIni.versi} terbit${hasilIni.terbitPada ? ` ${fmtDateShort(hasilIni.terbitPada)}` : ''} untuk manajemen, kepala divisi, dan HR manager. Anda tidak melihat isinya. Langkah berikutnya: jadwalkan ukur ulang.`;
      cta = { label: 'Jadwalkan ukur ulang', to: '/admin/ukur-ulang' };
    } else {
      status = `${isi} Tim analis menyiapkan hasil.`;
      cta = { label: 'Lihat pemantauan', to: '/admin/pemantauan' };
    }
  } else if (st === 'scheduled') {
    eyebrow = `${todayLabel.value} · Terjadwal`;
    title = `Survei jaringan kerja ${year} · Terjadwal`;
    status = s ? `Survei dibuka otomatis ${fmtYmd(s.startDate)}, ${hm(s.startTime)} WIB. ${d.summary.channels.account ? `Bagikan akses untuk ${d.summary.channels.account} pemegang akun sebelum tanggal itu.` : ''}` : '';
    cta = { label: 'Lihat akses responden', to: '/admin/tinjau' };
  } else if (!d.summary.employees) {
    status = 'Mulai dengan data pegawai. Unggah berkas .xlsx atau .csv; Anda bisa memperbaiki baris yang bermasalah sebelum menyimpan.';
    cta = { label: 'Unggah data pegawai', to: '/admin/pegawai' };
  } else if (!dataOk) {
    status = `Data pegawai sudah ada, tetapi ${d.checks.find((c) => c.key === 'heads')!.detail}.`;
    cta = { label: 'Lanjutkan ke Data pegawai', to: '/admin/pegawai' };
  } else if (!locked && d.wave.ukurUlang) {
    eyebrow = `${todayLabel.value} · Ukur ulang disiapkan`;
    status = `${saved && s ? `Tanggal ukur ulang tersimpan: dibuka ${fmtYmd(s.startDate)}, ${hm(s.startTime)} WIB. ` : ''}Kuesioner salinan menunggu dikunci tim analis. Undangan belum dijadwalkan: periksa cara masuk dan undangan di Jadwal & akses, lalu jadwalkan setelah kuesioner dikunci.`;
    cta = { label: 'Lanjutkan ke Jadwal & akses', to: '/admin/jadwal' };
  } else if (!locked) {
    status = 'Data pegawai sudah siap. Kuesioner sedang disiapkan tim analis; Anda bisa mengatur jadwal sambil menunggu.';
    cta = { label: 'Lanjutkan ke Jadwal & akses', to: '/admin/jadwal' };
  } else if (!saved) {
    status = 'Data pegawai dan kuesioner sudah siap. Tetapkan jadwal dan akses responden agar survei bisa dibuka.';
    cta = { label: 'Lanjutkan ke Jadwal & akses', to: '/admin/jadwal' };
  } else {
    status = s ? `Jadwal tersimpan. Tinjau sekali lagi lalu jadwalkan agar survei dibuka ${fmtYmd(s.startDate)}, ${hm(s.startTime)} WIB.` : 'Jadwal tersimpan. Tinjau lalu jadwalkan.';
    cta = { label: 'Lanjutkan ke Tinjau & jadwalkan', to: '/admin/tinjau' };
  }
  return { steps, eyebrow, title, status, cta };
});

/** US-58/61: tingkat pengisian dengan kategori warna + label teks + panel "Cara membaca". */
/** Diundang dikurangi yang memilih tidak ikut = penyebut persentase pengisian; selisihnya dijelaskan di Ringkasan. */
const tidakIkut = computed(() => (data.value?.progress ? Math.max(0, data.value.summary.invited - data.value.progress.invited) : 0));
const tingkat = computed(() => (data.value?.progress ? tingkatDari(data.value.progress.percent, data.value.wave.thresholdTotal) : null));
const infoOpen = ref(false);

/** Catatan bawah: status rilis hasil (admin tidak pernah melihat isinya). */
const catatanRilis = computed(() => {
  const h = data.value?.hasil;
  if (!h) return CATATAN_RILIS;
  return `Hasil Versi ${h.versi}${h.gelombangIni ? '' : ' gelombang sebelumnya'} sudah terbit${h.terbitPada ? ` ${fmtDateShort(h.terbitPada)}` : ''} untuk manajemen, kepala divisi, dan HR manager. Admin perusahaan tidak melihat isinya.`;
});

const dotStyle = (s: 'done' | 'now' | 'next') =>
  s === 'done'
    ? { background: 'var(--status-good-bg)', color: 'var(--status-good-text)' }
    : s === 'now'
      ? { background: 'var(--action)', color: 'var(--text-light)' }
      : { border: '1px solid var(--field-stroke)', color: 'var(--text-black-secondary)' };
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda' }]">
    <LoadState :loading="loading" :error="error ? `Beranda gagal dimuat. Data Anda aman. (${error})` : null" @retry="load()">
      <template v-if="data && view">
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="a1-h">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
              <span class="b3s muted">{{ view.eyebrow }}</span>
              <h1 id="a1-h" class="h1">{{ view.title }}</h1>
              <p class="b2 m-0 tnum" style="max-width: 720px">{{ view.status }}</p>
            </div>
            <!-- US-61: tingkat pengisian ringkas di samping judul (angka + label warna), tanpa mengulang kalimat status. -->
            <div v-if="data.progress && tingkat" class="kpi a1-kpi flex flex-col gap-1" :class="KPI_TINGKAT[tingkat]" role="group" aria-labelledby="a1-isi">
              <span id="a1-isi" class="b3s">Tingkat pengisian</span>
              <div class="flex flex-wrap items-center gap-2">
                <span class="h2 tnum">{{ fmtPct(data.progress.percent) }}</span>
                <span class="pill" :class="PILL_TINGKAT[tingkat]"><i :class="IKON_TINGKAT[tingkat]" aria-hidden="true"></i>{{ LABEL_TINGKAT[tingkat] }}</span>
              </div>
              <span class="b3 tnum">Batas minimal {{ data.wave.thresholdTotal }}%</span>
              <button class="btn btn-ghost btn-sm self-start" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="infoOpen" aria-controls="a1-cara-membaca" @click="infoOpen = !infoOpen">
                <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
              </button>
            </div>
            <RouterLink class="btn btn-primary" :to="view.cta.to">{{ view.cta.label }}<i class="ri-arrow-right-s-line" aria-hidden="true"></i></RouterLink>
          </div>
          <!-- Gaya panel sama dengan komponen CaraMembaca (US-58). -->
          <div v-if="infoOpen && data.progress" id="a1-cara-membaca" class="section flex flex-col gap-3" role="region" aria-label="Cara membaca: Tingkat pengisian" style="background: var(--bg-light)">
            <div class="flex items-center justify-between gap-3">
              <span class="b2s flex items-center gap-2"><i class="ri-information-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Cara membaca: Tingkat pengisian</span>
              <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Tutup penjelasan" style="min-height: 44px; width: 44px" @click="infoOpen = false"><i class="ri-close-line" aria-hidden="true"></i></button>
            </div>
            <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
              <div class="flex flex-col gap-1"><span class="b2s">Apa yang diukur</span><span class="b2">Persentase orang yang diundang dan sudah menyelesaikan survei. Yang dikeluarkan atau memilih tidak ikut tidak dihitung.</span></div>
              <div class="flex flex-col gap-1">
                <span class="b2s">Batas warna</span>
                <span class="b2 tnum">Baik: {{ data.wave.thresholdTotal }}% atau lebih. Perlu perhatian: {{ data.wave.thresholdTotal - 10 }}–{{ data.wave.thresholdTotal - 1 }}%. Perlu perhatian utama: di bawah {{ data.wave.thresholdTotal - 10 }}%.</span>
              </div>
              <div class="flex flex-col gap-1"><span class="b2s">Bukan ukuran kinerja</span><span class="b2">Angka ini hanya menunjukkan seberapa lengkap data terkumpul, bukan penilaian pegawai atau unit.</span></div>
            </div>
          </div>
        </section>

        <section class="card flex flex-col gap-4" aria-labelledby="a1-tahap">
          <h2 id="a1-tahap" class="h2">Tahap</h2>
          <ol class="grid gap-3 m-0 p-0 a1-tahap" style="list-style: none">
            <li
              v-for="s in view.steps"
              :key="s.n"
              class="flex flex-col gap-2"
              :aria-current="s.state === 'now' ? 'step' : undefined"
              :style="{
                padding: '16px',
                borderRadius: '12px',
                minWidth: 0,
                border: `1px solid ${s.state === 'now' ? 'var(--action)' : 'var(--line-grey)'}`,
                background: s.state === 'now' ? 'var(--action-soft)' : 'var(--bg-light)',
              }"
            >
              <div class="flex items-center gap-2">
                <span class="b2s flex items-center justify-center" :style="{ width: '32px', height: '32px', borderRadius: '50%', flex: 'none', ...dotStyle(s.state) }">
                  <i v-if="s.state === 'done'" class="ri-check-line" style="font-size: 20px" aria-hidden="true"></i>
                  <template v-else>{{ s.n }}</template>
                </span>
                <span class="b2s">{{ s.title }}</span>
              </div>
              <span class="b3 muted tnum">{{ s.status }}</span>
              <RouterLink v-if="s.to && s.link" class="link b3s a1-lihat" :to="s.to">{{ s.link }}</RouterLink>
            </li>
          </ol>
        </section>

        <section class="card flex flex-col gap-4" aria-labelledby="a1-ringkas">
          <h2 id="a1-ringkas" class="h2">Ringkasan</h2>
          <dl class="m-0 grid gap-x-6 gap-y-4" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
            <div>
              <dt class="b3 muted">Diundang</dt>
              <dd class="b2s tnum" style="margin: 4px 0 0">{{ fmtNum(data.summary.invited) }} dari {{ fmtNum(data.summary.employees) }} pegawai</dd>
              <dd class="b3 muted m-0">
                {{ data.summary.excluded }} dikeluarkan<template v-if="tidakIkut"> · {{ tidakIkut }} memilih tidak ikut, jadi tidak dihitung dalam persentase ({{ fmtNum(data.progress!.invited) }} orang)</template>
              </dd>
            </div>
            <div>
              <dt class="b3 muted">Cara masuk</dt>
              <dd class="b2s tnum" style="margin: 4px 0 0">{{ data.summary.channels.email }} email · {{ data.summary.channels.whatsapp }} WhatsApp · {{ data.summary.channels.account }} akun</dd>
              <dd class="b3 muted m-0">Email otomatis · WhatsApp dan akun Anda bagikan</dd>
            </div>
            <div>
              <dt class="b3 muted">Pengumpulan</dt>
              <dd class="b2s tnum" style="margin: 4px 0 0">
                <template v-if="data.wave.schedule">{{ fmtYmd(data.wave.schedule.startDate, false) }}, {{ hm(data.wave.schedule.startTime) }} – {{ fmtYmd(data.wave.schedule.endDate, false) }}, {{ hm(data.wave.schedule.endTime) }} WIB</template>
                <template v-else>Belum diatur</template>
              </dd>
              <dd v-if="data.wave.schedule" class="b3 muted m-0">{{ data.wave.schedule.days }} hari · {{ data.wave.schedule.workDays }} hari kerja</dd>
            </div>
            <div>
              <dt class="b3 muted">Kuesioner</dt>
              <dd class="b2s tnum" style="margin: 4px 0 0">{{ data.questionnaire?.networks ?? 0 }} jaringan · {{ data.questionnaire?.questions ?? 0 }} pertanyaan</dd>
              <dd class="b3 muted m-0">Perkiraan isi {{ data.questionnaire?.minutes ?? 0 }} menit{{ data.questionnaire?.locked ? '' : ' · belum dikunci' }}</dd>
            </div>
            <div>
              <dt class="b3 muted">Batas minimal pengisian</dt>
              <dd class="b2s tnum" style="margin: 4px 0 0">{{ data.wave.thresholdTotal }}% total · {{ data.wave.thresholdUnit }}% per divisi</dd>
              <dd class="b3 muted m-0">{{ data.wave.thresholdDefault ? 'Bawaan, belum pernah diubah' : 'Diubah dari bawaan (80% · 70%)' }}</dd>
            </div>
          </dl>
        </section>

        <div class="section flex items-center gap-3" style="background: var(--bg-light)">
          <i class="ri-pie-chart-2-line" style="font-size: 20px; color: var(--text-black-secondary)" aria-hidden="true"></i>
          <span class="b2">{{ catatanRilis }}</span>
        </div>
      </template>
    </LoadState>
  </AppShell>
</template>

<style scoped>
/* Lima tahap dalam satu baris di layar lebar; menurun ke kolom otomatis di layar sempit. */
.a1-tahap { grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); }
@media (min-width: 1100px) { .a1-tahap { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
/* Kotak tingkat pengisian: ringkas di layar lebar, selebar kartu di ponsel. */
.a1-kpi { flex: 0 1 240px; min-width: 200px; }
@media (max-width: 640px) { .a1-kpi { flex: 1 1 100%; } }
/* Tautan "Lihat" cukup besar untuk diketuk. */
.a1-lihat { display: inline-flex; align-items: center; min-height: 44px; align-self: flex-start; }
</style>
