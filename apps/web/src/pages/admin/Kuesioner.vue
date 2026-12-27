<script setup lang="ts">
/** A3 · Kuesioner (desain MVP-A3): admin melihat; tim analis memilih jaringan, mengunci, membuka kunci. */
import { computed, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { get, post, put } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import { errMsg, useLoad } from './_komponen/useLoad';

type Item = { code: string; network: string; networkLabel: string; text: string };
type Net = { key: string; label: string; desc: string; selected: boolean; items: Item[] };
type Q = {
  companyName: string; waveStatus: string; locked: boolean; lockedAt: string | null; lockedBy: string | null; version: string; contentHash: string | null;
  pickLimit: number; networkLimit: number; networks: Net[]; items: Item[]; questions: number; minutes: number; consentText: string[]; consentVersion: string;
  analysts: string[]; canEdit: boolean; canUnlock: boolean;
};

const auth = useAuth();
const toast = useToast();
const isAdmin = computed(() => auth.role === 'company_admin');
const { data, loading, error, load } = useLoad(() => get<Q>('/admin/kuesioner'));

const sel = ref<string[]>([]);
watch(data, (d) => d && (sel.value = d.networks.filter((n) => n.selected).map((n) => n.key)), { immediate: true });
const dirty = computed(() => !!data.value && [...sel.value].sort().join() !== data.value.networks.filter((n) => n.selected).map((n) => n.key).sort().join());
const chosen = computed(() => (data.value?.networks ?? []).filter((n) => (data.value?.canEdit ? sel.value.includes(n.key) : n.selected)));
const nNet = computed(() => chosen.value.length);
const nQ = computed(() => chosen.value.reduce((a, n) => a + n.items.length, 0));
const nMin = computed(() => nQ.value * 2);
const beban = computed(() => {
  const n = nNet.value;
  const lim = data.value?.networkLimit ?? 8;
  if (n === 0) return { label: 'Belum ada', cls: '', text: 'Pilih jaringan untuk melihat beban isi.' };
  if (n > lim) return { label: 'Berat', cls: 'kpi-alert', text: 'Terlalu panjang. Pindahkan sebagian jaringan ke gelombang berikutnya.' };
  if (n > 4) return { label: 'Sedang', cls: 'kpi-warn', text: 'Masih dalam batas, tetapi mulai melelahkan.' };
  return { label: 'Ringan', cls: 'kpi-good', text: 'Saat ini masih ringan.' };
});
const infoOpen = ref(false);
const notice = ref('');
const lockErr = ref(false);
const actErr = ref('');

const status = computed(() => {
  const d = data.value;
  if (!d) return { text: '', cls: '', icon: '' };
  return d.locked ? { text: `Dikunci · v${d.version}`, cls: 'pill-good', icon: 'ri-lock-line' } : { text: 'Draf · belum dikunci', cls: 'pill-warn', icon: 'ri-edit-line' };
});
const analystName = computed(() => data.value?.analysts.join(', ') || 'tim analis');
const heroStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  const by = `Dikunci ${d.lockedBy ?? 'tim analis'} (tim analis), ${fmtDate(d.lockedAt)}`;
  if (isAdmin.value && d.locked) return `${by} · versi pustaka ${d.version}. Anda tidak perlu mengubah apa pun di sini.`;
  if (isAdmin.value) return `Tim analis (${analystName.value}) sedang menyusun kuesioner. Anda diberi tahu lewat email setelah dikunci.`;
  if (d.locked) return d.canUnlock ? `${by} · versi pustaka ${d.version}. Buka kunci hanya bisa sebelum survei dijadwalkan.` : `${by} · versi pustaka ${d.version}. Survei sudah dijadwalkan, kunci tidak bisa dibuka.`;
  return `Draf: ${nNet.value} jaringan, ${nQ.value} pertanyaan, sekitar ${nMin.value} menit. Kunci agar admin bisa menjadwalkan survei.`;
});

const saving = ref(false);
async function saveDraft(quiet = false) {
  if (!sel.value.length) {
    lockErr.value = true;
    return false;
  }
  saving.value = true;
  actErr.value = '';
  try {
    data.value = await put<Q>('/admin/kuesioner/jaringan', { networks: sel.value });
    if (!quiet) notice.value = 'Draf tersimpan.';
    return true;
  } catch (e) {
    actErr.value = errMsg(e);
    return false;
  } finally {
    saving.value = false;
  }
}

const modal = ref<'lock' | 'unlock' | null>(null);
const confirmChk = ref(false);
const confirmErr = ref(false);
const busy = ref(false);
function openLock() {
  lockErr.value = false;
  if (!sel.value.length) {
    lockErr.value = true;
    return;
  }
  confirmChk.value = false;
  confirmErr.value = false;
  actErr.value = '';
  modal.value = 'lock';
}
function openUnlock() {
  confirmChk.value = false;
  confirmErr.value = false;
  actErr.value = '';
  modal.value = 'unlock';
}
async function confirm() {
  if (!confirmChk.value) {
    confirmErr.value = true;
    return;
  }
  busy.value = true;
  try {
    if (modal.value === 'lock') {
      if (dirty.value && !(await saveDraft(true))) return;
      data.value = await post<Q>('/admin/kuesioner/kunci');
      notice.value = 'Kuesioner dikunci. Admin perusahaan sudah diberi tahu lewat email.';
    } else {
      data.value = await post<Q>('/admin/kuesioner/buka-kunci');
      notice.value = 'Kunci dibuka dan tercatat. Kuesioner kembali menjadi draf.';
    }
    modal.value = null;
    toast.show(notice.value);
  } catch (e) {
    actErr.value = errMsg(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppShell :breadcrumb="isAdmin ? [{ label: 'Beranda', to: '/admin' }, { label: 'Kuesioner' }] : [{ label: 'Kuesioner' }]">
    <LoadState :loading="loading" :error="error" @retry="load()">
      <template v-if="data">
        <PageHero id="a3-h" eyebrow="Persiapan langkah 2 dari 5" title="Kuesioner" :status="heroStatus">
          <template #pill><span class="pill" :class="status.cls"><i :class="status.icon" aria-hidden="true"></i>{{ status.text }}</span></template>
          <template #actions>
            <template v-if="data.canEdit">
              <button class="btn btn-secondary" type="button" @click="saveDraft()">{{ saving ? 'Menyimpan…' : 'Simpan draf' }}</button>
              <button class="btn btn-primary" type="button" :disabled="!sel.length" :aria-disabled="!sel.length" @click="openLock"><i class="ri-lock-line" aria-hidden="true"></i>Kunci kuesioner</button>
            </template>
            <RouterLink v-else-if="isAdmin && data.locked && data.waveStatus === 'draft'" class="btn btn-primary" to="/admin/jadwal">Lanjutkan ke Jadwal &amp; akses<i class="ri-arrow-right-s-line" aria-hidden="true"></i></RouterLink>
            <button v-else-if="data.canUnlock" class="btn btn-secondary" type="button" @click="openUnlock"><i class="ri-lock-unlock-line" aria-hidden="true"></i>Buka kunci</button>
          </template>
        </PageHero>

        <Notice v-if="notice" kind="good"><span>{{ notice }}</span></Notice>
        <Notice v-if="(lockErr || !sel.length) && data.canEdit" :kind="lockErr ? 'alert' : 'warn'"><span><span class="b2s">Pilih minimal 1 jaringan.</span> Kuesioner tanpa jaringan tidak bisa dikunci.</span></Notice>
        <Notice v-if="actErr && !modal" kind="alert"><span>{{ actErr }}</span></Notice>

        <div class="grid gap-6 items-start" style="grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr))">
          <section class="card flex flex-col gap-4" aria-labelledby="a3-jar">
            <div>
              <h2 id="a3-jar" class="h2">Jaringan dan pertanyaan</h2>
              <p class="b2 muted" style="margin: 4px 0 0">
                <span class="b2s">Jaringan</span> = satu jenis hubungan kerja yang dipetakan, mis. siapa bekerja sama dengan siapa. Responden menjawab dengan memilih nama rekan, paling banyak
                {{ data.pickLimit }} per pertanyaan.
              </p>
            </div>
            <fieldset v-if="data.canEdit" class="flex flex-col gap-2 m-0 p-0" style="border: 0">
              <legend class="b3s muted" style="margin-bottom: 8px">Pustaka baku v{{ data.version }} · centang jaringan yang diukur</legend>
              <label
                v-for="n in data.networks"
                :key="n.key"
                :for="`a3-n-${n.key}`"
                class="flex items-center gap-3"
                :style="{
                  minHeight: '44px', padding: '10px 12px', borderRadius: '8px', cursor: 'pointer',
                  border: `1px solid ${sel.includes(n.key) ? 'var(--action)' : 'var(--line-grey)'}`,
                  background: sel.includes(n.key) ? 'var(--action-soft)' : 'var(--bg-light)',
                }"
              >
                <input :id="`a3-n-${n.key}`" v-model="sel" class="check" type="checkbox" :value="n.key" @change="lockErr = false" />
                <span class="flex flex-col" style="flex: 1"><span class="b2s">{{ n.label }}</span><span class="b3 muted">{{ n.desc }}</span></span>
                <span class="b3 muted tnum">{{ n.items.length }} pertanyaan</span>
              </label>
            </fieldset>
            <div class="flex flex-col gap-3">
              <div v-for="n in chosen" :key="n.key" class="section flex flex-col gap-2">
                <div><span class="h3">{{ n.label }}</span> <span class="b3 muted">· {{ n.desc }}</span></div>
                <div v-for="i in n.items" :key="i.code" class="flex items-start gap-3">
                  <span class="b3s tnum" style="flex: none; padding: 2px 8px; border-radius: 6px; background: var(--bg-light); border: 1px solid var(--line-grey)">{{ i.code }}</span>
                  <span class="b2">{{ i.text }}</span>
                </div>
              </div>
              <p v-if="!chosen.length" class="b2 muted m-0">Belum ada jaringan dipilih.</p>
            </div>
            <p class="help m-0">Setiap pertanyaan: pilih paling banyak {{ data.pickLimit }} rekan, atau "Tidak ada yang sesuai".</p>
          </section>

          <div class="flex flex-col gap-6">
            <section class="kpi flex flex-col gap-3" :class="beban.cls" aria-labelledby="a3-beban">
              <div class="flex items-center justify-between gap-3">
                <h2 id="a3-beban" class="b2s m-0">Beban isi untuk responden</h2>
                <button class="btn btn-ghost btn-sm" type="button" :aria-expanded="infoOpen" aria-controls="a3-beban-info" @click="infoOpen = !infoOpen">
                  <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
                </button>
              </div>
              <div class="flex flex-wrap items-baseline gap-3">
                <span class="h2">{{ beban.label }}</span>
                <span class="b2 tnum">{{ nQ }} pertanyaan · ±{{ nMin }} menit</span>
              </div>
              <div class="flex gap-1" aria-hidden="true">
                <span
                  v-for="i in data.networkLimit"
                  :key="i"
                  :style="{ flex: 1, height: '8px', borderRadius: '999px', background: i <= nNet ? 'var(--text-black)' : 'var(--color-monochrome-050)' }"
                ></span>
              </div>
              <span class="b2 tnum"><span class="b2s">{{ nNet }} jaringan · batas {{ data.networkLimit }} (diatur tim analis).</span> Makin banyak jaringan, makin lama mengisi dan kualitas jawaban turun. {{ beban.text }}</span>
              <div v-if="infoOpen" id="a3-beban-info" class="section flex flex-col gap-2" style="background: var(--bg-light)">
                <span class="b2">Makin banyak jaringan, makin lama mengisi dan jawaban di akhir cenderung asal. Karena itu disarankan paling banyak {{ data.networkLimit }} jaringan.</span>
                <span class="b2">Angka {{ data.networkLimit }} adalah batas usulan, bukan aturan baku.</span>
                <span class="b3 muted">Ringan sampai 4 jaringan · sedang 5–{{ data.networkLimit }} · berat lebih dari {{ data.networkLimit }}.</span>
              </div>
            </section>

            <section class="card flex flex-col gap-3" aria-labelledby="a3-setuju">
              <h2 id="a3-setuju" class="h2">Pemberitahuan untuk peserta</h2>
              <span class="b3s muted">Pratinjau tampilan responden · teks sama dengan layar pemberitahuan responden</span>
              <div class="section flex flex-col gap-3" style="background: var(--bg-light)">
                <span class="h3">Survei jaringan kerja {{ data.companyName }}</span>
                <span class="b2">{{ data.questions }} pertanyaan, sekitar {{ data.minutes }} menit.</span>
                <p v-for="(p, i) in data.consentText" :key="i" class="b2 m-0">{{ p }}</p>
                <span class="b3 muted">Kebijakan privasi · Syarat &amp; ketentuan · {{ data.consentVersion }}</span>
                <div class="flex flex-wrap gap-2" aria-hidden="true">
                  <span class="b2s" style="padding: 8px 16px; border-radius: 8px; background: var(--bg-disabled); color: var(--text-black-secondary)">Mulai mengisi</span>
                  <span class="b2s" style="padding: 8px 16px; border-radius: 8px; border: 1px solid var(--field-stroke); color: var(--text-black-secondary)">Tidak ikut</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </template>
    </LoadState>

    <ModalDialog :open="!!modal" :title="modal === 'lock' ? 'Kunci kuesioner?' : 'Buka kunci kuesioner?'" @close="modal = null">
      <p class="b2 m-0">
        {{
          modal === 'lock'
            ? 'Setelah dikunci, jaringan, pertanyaan, dan lembar persetujuan tidak bisa diubah untuk gelombang ini. Admin perusahaan diberi tahu agar bisa menjadwalkan survei.'
            : 'Kuesioner kembali menjadi draf dan admin tidak bisa menjadwalkan survei sampai Anda menguncinya lagi. Pembukaan kunci tercatat di riwayat perubahan.'
        }}
      </p>
      <div class="section b2s tnum">{{ nNet }} jaringan · {{ nQ }} pertanyaan · ±{{ nMin }} menit · pustaka v{{ data?.version }}</div>
      <div>
        <label class="b2 flex items-center gap-2" style="min-height: 44px">
          <input v-model="confirmChk" class="check" type="checkbox" @change="confirmErr = false" />
          {{ modal === 'lock' ? 'Saya sudah memeriksa pertanyaan dan lembar persetujuan.' : 'Saya paham jadwal yang sudah disusun admin ikut tertahan.' }}
        </label>
        <div v-if="confirmErr" class="error-text">Centang dulu untuk melanjutkan.</div>
      </div>
      <div v-if="actErr" class="error-summary b2" role="alert">{{ actErr }}</div>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="modal = null">Batal</button>
        <button class="btn btn-primary" type="button" @click="confirm">
          <i :class="modal === 'lock' ? 'ri-lock-line' : 'ri-lock-unlock-line'" aria-hidden="true"></i>{{ busy ? 'Menyimpan…' : modal === 'lock' ? 'Kunci kuesioner' : 'Buka kunci' }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
