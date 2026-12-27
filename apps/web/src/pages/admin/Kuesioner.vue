<script setup lang="ts">
/**
 * A3 · Kuesioner (desain MVP-A3): admin melihat; tim analis memilih jaringan, mengunci, membuka kunci.
 * US-66: tim analis bisa membuat aspek, jaringan, dan pertanyaan baru (atau menyalin item pustaka lalu mengubahnya).
 * Item baru masuk bank soal perusahaan ini saja dan tercatat di database global (arsip).
 */
import { computed, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import { errMsg, useLoad } from './_komponen/useLoad';

type Item = { code: string; network: string; networkLabel: string; text: string; aspect?: string; custom?: boolean };
type Net = { key: string; label: string; desc: string; selected: boolean; items: Item[] };
type Bank = { code: string; network: string; networkLabel: string; networkDesc: string | null; aspect: string; text: string; basedOn: string | null; used: boolean };
type Pilihan = { key: string; label: string; custom: boolean };
type Q = {
  companyName: string; waveStatus: string; locked: boolean; lockedAt: string | null; lockedBy: string | null; version: string; contentHash: string | null;
  pickLimit: number; networkLimit: number; networks: Net[]; items: Item[]; questions: number; minutes: number; consentText: string[]; consentVersion: string;
  analysts: string[]; canEdit: boolean; canUnlock: boolean; bank: Bank[]; networkChoices: Pilihan[]; aspects: string[];
};

const auth = useAuth();
const toast = useToast();
const isAdmin = computed(() => auth.role === 'company_admin');
const { data, loading, error, load } = useLoad(() => get<Q>('/admin/kuesioner'));

const sel = ref<string[]>([]);
watch(data, (d) => d && (sel.value = d.networks.filter((n) => n.selected).map((n) => n.key)), { immediate: true });
const dirty = computed(() => !!data.value && [...sel.value].sort().join() !== data.value.networks.filter((n) => n.selected).map((n) => n.key).sort().join());
const usedBank = computed(() => (data.value?.bank ?? []).filter((b) => b.used));
/** Pratinjau: jaringan pustaka yang dipilih + pertanyaan bank soal yang dipakai, dikelompokkan per jaringan. */
const chosen = computed(() => {
  const d = data.value;
  if (!d) return [];
  const groups = new Map<string, { key: string; label: string; desc: string; items: Item[] }>();
  for (const n of d.networks.filter((n) => (d.canEdit ? sel.value.includes(n.key) : n.selected))) groups.set(n.key, { key: n.key, label: n.label, desc: n.desc, items: [...n.items] });
  for (const b of usedBank.value) {
    const g = groups.get(b.network) ?? { key: b.network, label: b.networkLabel, desc: b.networkDesc ?? '', items: [] };
    g.items.push({ code: b.code, network: b.network, networkLabel: b.networkLabel, text: b.text, aspect: b.aspect, custom: true });
    groups.set(b.network, g);
  }
  return [...groups.values()];
});
const adaIsi = computed(() => sel.value.length > 0 || usedBank.value.length > 0);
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
  if (!adaIsi.value) {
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

// ---------- Bank soal (US-66) ----------
/**
 * Jalankan aksi bank soal tanpa kehilangan pilihan jaringan pustaka yang belum disimpan.
 * Respons server mengganti `data` (watch mengisi ulang `sel`), jadi pilihan lama dikembalikan lalu disimpan sesudahnya
 * — termasuk bila semua jaringan pustaka dilepas, yang baru sah setelah ada pertanyaan bank soal.
 */
async function denganPilihan(aksi: () => Promise<Q>) {
  const simpan = dirty.value ? [...sel.value] : null;
  data.value = await aksi();
  if (simpan) {
    sel.value = simpan;
    if (dirty.value && !(await saveDraft(true))) {
      // Kuesioner akan kosong: kembalikan pilihan yang tersimpan dan jelaskan alasannya.
      sel.value = data.value?.networks.filter((n) => n.selected).map((n) => n.key) ?? [];
      lockErr.value = false;
      actErr.value = 'Kuesioner tidak boleh kosong, jadi jaringan pustaka dikembalikan seperti yang tersimpan. Pilih paling sedikit 1 jaringan atau 1 pertanyaan bank soal.';
    }
  }
}
const bankBusy = ref('');
async function pakaiBank(b: Bank, on: boolean) {
  if (bankBusy.value) return;
  bankBusy.value = b.code;
  actErr.value = '';
  try {
    await denganPilihan(() => put<Q>(`/admin/kuesioner/bank/${b.code}`, { pakai: on }));
    lockErr.value = false;
  } catch (e) {
    actErr.value = errMsg(e);
  } finally {
    bankBusy.value = '';
  }
}

const BARU = '__baru';
const formOpen = ref(false);
const f = ref({ jaringan: '', label: '', keterangan: '', aspek: '', teks: '', dariPustaka: '' as string });
const fErr = ref<Record<string, string>>({});
const fBusy = ref(false);
function bukaForm(dari?: Item) {
  f.value = dari
    ? { jaringan: dari.network, label: '', keterangan: '', aspek: dari.aspect ?? '', teks: dari.text, dariPustaka: dari.code }
    : { jaringan: '', label: '', keterangan: '', aspek: '', teks: '', dariPustaka: '' };
  fErr.value = {};
  actErr.value = '';
  formOpen.value = true;
}
function cekForm() {
  const e: Record<string, string> = {};
  const v = f.value;
  if (!v.jaringan) e.jaringan = 'Pilih jaringan, atau buat jaringan baru.';
  if (v.jaringan === BARU && v.label.trim().length < 3) e.label = 'Tulis nama jaringan baru, paling sedikit 3 karakter.';
  else if (v.jaringan === BARU && !/\p{L}{2,}/u.test(v.label)) e.label = 'Nama jaringan harus berupa kata, mis. "Berbagi pengetahuan".';
  if (v.aspek.trim().length < 3) e.aspek = 'Tulis aspek yang diukur, paling sedikit 3 karakter.';
  const t = v.teks.trim();
  if (t.length < 15) e.teks = 'Pertanyaan terlalu pendek. Tulis paling sedikit 15 karakter.';
  else if (!t.endsWith('?')) e.teks = 'Akhiri pertanyaan dengan tanda tanya.';
  else if (/^(apakah|apa|bagaimana|mengapa|kenapa|berapa|kapan|di ?mana)\b/i.test(t)) e.teks = 'Pertanyaan ini dijawab ya/tidak atau dengan uraian. Ubah agar dijawab dengan memilih rekan, mis. "Siapa rekan yang …?".';
  else if (v.dariPustaka && t === data.value?.networks.flatMap((n) => n.items).find((i) => i.code === v.dariPustaka)?.text) e.teks = 'Ubah dulu kalimatnya. Pertanyaan yang sama sudah ada di pustaka baku.';
  return e;
}
// Galat sebuah isian hilang begitu isian itu diubah (tidak menunggu tombol Simpan).
watch(
  () => ({ ...f.value }),
  (baru, lama) => {
    if (!lama) return;
    for (const k of Object.keys(baru) as (keyof typeof baru)[]) if (baru[k] !== lama[k] && fErr.value[k]) delete fErr.value[k];
    if (baru.jaringan !== lama.jaringan) delete fErr.value.label;
  },
);
async function simpanBank() {
  fErr.value = cekForm();
  if (Object.keys(fErr.value).length) {
    document.getElementById(`a3-f-${Object.keys(fErr.value)[0]}`)?.focus();
    return;
  }
  if (fBusy.value) return;
  fBusy.value = true;
  try {
    const v = f.value;
    const sebelum = new Set((data.value?.bank ?? []).map((b) => b.code));
    await denganPilihan(() => post<Q>('/admin/kuesioner/bank', {
      jaringan: v.jaringan === BARU ? null : v.jaringan,
      jaringanBaru: v.jaringan === BARU ? { label: v.label.trim(), keterangan: v.keterangan.trim() || null } : null,
      aspek: v.aspek.trim(),
      teks: v.teks.trim(),
      dariPustaka: v.dariPustaka || null,
    }));
    const baru = data.value?.bank.find((b) => !sebelum.has(b.code));
    formOpen.value = false;
    lockErr.value = false;
    notice.value = `Pertanyaan ${baru?.code ?? ''} tersimpan di bank soal ${data.value?.companyName ?? ''} dan dipakai di kuesioner ini.`;
    toast.show(notice.value);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'validation') {
      const m: Record<string, string> = {};
      for (const [k, x] of Object.entries(e.fields)) m[k.startsWith('jaringanBaru') ? 'label' : k] = x;
      fErr.value = Object.keys(m).length ? m : { teks: e.message };
    } else actErr.value = errMsg(e);
  } finally {
    fBusy.value = false;
  }
}

const modal = ref<'lock' | 'unlock' | null>(null);
const confirmChk = ref(false);
const confirmErr = ref(false);
const busy = ref(false);
function openLock() {
  lockErr.value = false;
  if (!adaIsi.value) {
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
              <button class="btn btn-primary" type="button" :disabled="!adaIsi" :aria-disabled="!adaIsi" @click="openLock"><i class="ri-lock-line" aria-hidden="true"></i>Kunci kuesioner</button>
            </template>
            <RouterLink v-else-if="isAdmin && data.locked && data.waveStatus === 'draft'" class="btn btn-primary" to="/admin/jadwal">Lanjutkan ke Jadwal &amp; akses<i class="ri-arrow-right-s-line" aria-hidden="true"></i></RouterLink>
            <button v-else-if="data.canUnlock" class="btn btn-secondary" type="button" @click="openUnlock"><i class="ri-lock-unlock-line" aria-hidden="true"></i>Buka kunci</button>
          </template>
        </PageHero>

        <Notice v-if="notice" kind="good"><span>{{ notice }}</span></Notice>
        <Notice v-if="(lockErr || !adaIsi) && data.canEdit" :kind="lockErr ? 'alert' : 'warn'"><span><span class="b2s">Pilih minimal 1 jaringan atau 1 pertanyaan dari bank soal.</span> Kuesioner kosong tidak bisa dikunci.</span></Notice>
        <Notice v-if="actErr && !modal && !formOpen" kind="alert"><span>{{ actErr }}</span></Notice>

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
            <fieldset v-if="data.canEdit" class="flex flex-col gap-2 m-0 p-0" style="border: 0" aria-describedby="a3-bank-help">
              <legend class="b3s muted" style="margin-bottom: 8px">Bank soal {{ data.companyName }} · centang pertanyaan yang dipakai</legend>
              <label
                v-for="b in data.bank"
                :key="b.code"
                :for="`a3-b-${b.code}`"
                class="flex items-start gap-3"
                :style="{
                  minHeight: '44px', padding: '10px 12px', borderRadius: '8px', cursor: 'pointer',
                  border: `1px solid ${b.used ? 'var(--action)' : 'var(--line-grey)'}`,
                  background: b.used ? 'var(--action-soft)' : 'var(--bg-light)',
                }"
              >
                <input :id="`a3-b-${b.code}`" class="check" type="checkbox" :checked="b.used" :disabled="!!bankBusy" style="margin-top: 2px" @change="pakaiBank(b, !b.used)" />
                <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
                  <span class="b2">{{ b.text }}</span>
                  <span class="b3 muted">{{ b.code }} · {{ b.networkLabel }} · Aspek: {{ b.aspect }}{{ b.basedOn ? ` · disalin dari ${b.basedOn}` : '' }}</span>
                </span>
              </label>
              <p v-if="!data.bank.length" class="b2 muted m-0">Belum ada pertanyaan buatan {{ data.companyName }}.</p>
              <div>
                <button class="btn btn-secondary" type="button" @click="bukaForm()"><i class="ri-add-line" aria-hidden="true"></i>Tambah pertanyaan baru</button>
              </div>
              <p id="a3-bank-help" class="help m-0">
                Pertanyaan baru tersimpan di bank soal {{ data.companyName }} dan bisa dipakai lagi di gelombang berikutnya. Perusahaan lain tidak bisa melihatnya.
              </p>
            </fieldset>
            <div class="flex flex-col gap-3">
              <div v-for="n in chosen" :key="n.key" class="section flex flex-col gap-2">
                <div><span class="h3">{{ n.label }}</span> <span class="b3 muted">· {{ n.desc }}</span></div>
                <div v-for="i in n.items" :key="i.code" class="flex items-start gap-3">
                  <span class="b3s tnum" style="flex: none; padding: 2px 8px; border-radius: 6px; background: var(--bg-light); border: 1px solid var(--line-grey)">{{ i.code }}</span>
                  <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
                    <span class="b2">{{ i.text }}</span>
                    <span class="b3 muted">Aspek: {{ i.aspect ?? '—' }}<template v-if="i.custom"> · bank soal {{ data.companyName }}</template></span>
                    <span v-if="data.canEdit && !i.custom">
                      <button class="btn btn-ghost btn-sm" type="button" style="margin-left: -8px" :aria-label="`Salin ${i.code} lalu ubah`" @click="bukaForm(i)">
                        <i class="ri-file-copy-line" aria-hidden="true"></i>Salin &amp; ubah
                      </button>
                    </span>
                  </span>
                </div>
              </div>
              <p v-if="!chosen.length" class="b2 muted m-0">Belum ada jaringan atau pertanyaan dipilih.</p>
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
    <ModalDialog :open="formOpen" title="Tambah pertanyaan baru" :width="640" @close="formOpen = false">
      <p class="b2 m-0">
        Pertanyaan disimpan di bank soal {{ data?.companyName }} dan langsung dipakai di kuesioner ini. Salinannya tercatat di database global pemilik platform untuk arsip.
        Perusahaan lain tidak bisa melihatnya.
      </p>
      <p v-if="f.dariPustaka" class="b2 m-0 section">Disalin dari <span class="b2s">{{ f.dariPustaka }}</span>. Pustaka baku tidak berubah.</p>
      <div class="flex flex-col gap-1">
        <label class="label" for="a3-f-jaringan">Jaringan <span aria-hidden="true">*</span></label>
        <select id="a3-f-jaringan" v-model="f.jaringan" :class="['field', fErr.jaringan ? 'field-error' : '']" :aria-invalid="!!fErr.jaringan" :aria-describedby="fErr.jaringan ? 'a3-f-jaringan-err' : undefined">
          <option value="" disabled>Pilih jaringan</option>
          <option v-for="n in data?.networkChoices ?? []" :key="n.key" :value="n.key">{{ n.label }}{{ n.custom ? ' (bank soal)' : '' }}</option>
          <option :value="BARU">+ Jaringan baru…</option>
        </select>
        <p v-if="fErr.jaringan" id="a3-f-jaringan-err" class="error-text m-0">{{ fErr.jaringan }}</p>
      </div>
      <template v-if="f.jaringan === BARU">
        <div class="flex flex-col gap-1">
          <label class="label" for="a3-f-label">Nama jaringan baru <span aria-hidden="true">*</span></label>
          <input id="a3-f-label" v-model="f.label" :class="['field', fErr.label ? 'field-error' : '']" maxlength="40" placeholder="Contoh: Ide dan perbaikan" :aria-invalid="!!fErr.label" />
          <p v-if="fErr.label" class="error-text m-0">{{ fErr.label }}</p>
        </div>
        <div class="flex flex-col gap-1">
          <label class="label" for="a3-f-keterangan">Keterangan singkat</label>
          <input id="a3-f-keterangan" v-model="f.keterangan" class="field" maxlength="80" placeholder="Contoh: dengan siapa orang membahas ide baru" />
        </div>
      </template>
      <div class="flex flex-col gap-1">
        <label class="label" for="a3-f-aspek">Aspek yang diukur <span aria-hidden="true">*</span></label>
        <input id="a3-f-aspek" v-model="f.aspek" list="a3-aspek-list" :class="['field', fErr.aspek ? 'field-error' : '']" maxlength="60" placeholder="Contoh: Ketergantungan hasil kerja" :aria-invalid="!!fErr.aspek" />
        <datalist id="a3-aspek-list"><option v-for="a in data?.aspects ?? []" :key="a" :value="a" /></datalist>
        <p v-if="fErr.aspek" class="error-text m-0">{{ fErr.aspek }}</p>
        <p v-else class="help m-0">Hal yang diukur pertanyaan ini. Pilih yang sudah ada atau tulis yang baru.</p>
      </div>
      <div class="flex flex-col gap-1">
        <label class="label" for="a3-f-teks">Pertanyaan <span aria-hidden="true">*</span></label>
        <textarea id="a3-f-teks" v-model="f.teks" :class="['field', fErr.teks ? 'field-error' : '']" rows="3" maxlength="250" :aria-invalid="!!fErr.teks"></textarea>
        <p v-if="fErr.teks" class="error-text m-0">{{ fErr.teks }}</p>
        <p class="help m-0">Responden menjawab dengan memilih nama rekan. Awali dengan "Siapa", "Kepada siapa", atau "Dengan siapa", lalu akhiri dengan tanda tanya.</p>
      </div>
      <div v-if="actErr" class="error-summary b2" role="alert">{{ actErr }}</div>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="formOpen = false">Batal</button>
        <button class="btn btn-primary" type="button" :aria-busy="fBusy" @click="simpanBank">{{ fBusy ? 'Menyimpan…' : 'Simpan ke bank soal' }}</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
