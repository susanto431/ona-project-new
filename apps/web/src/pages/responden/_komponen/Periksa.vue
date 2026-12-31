<script setup lang="ts">
/** B4 · periksa jawaban + kirim. B4b belum lengkap (blok + tautan), B4c konfirmasi pola netral, "Mengirim…", gagal kirim. */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ApiError, get, post } from '@/lib/api';
import RespFrame from './RespFrame.vue';
import Lembar from './Lembar.vue';
import PitaUbah from './PitaUbah.vue';
import { tanggalPanjang } from './fmt';
import { answeredCount, posisi, terlihat, totalWajib, useSaya, type Person, type Saya } from './saya';

const props = defineProps<{ saya: Saya }>();
const emit = defineEmits<{ sent: [submittedAt: string] }>();
const router = useRouter();

type Detail = { hidden: boolean; count: number; picks: Person[]; jawaban?: { nilai: 'ya' | 'tidak' | null; unit: string[]; teks: string } };
/** A3b: hanya pertanyaan yang tampil bagi responden ini. */
const tampil = computed(() => terlihat(props.saya));
const noTampil = (no: number) => posisi(props.saya, no).ke;
const detail = ref<Record<string, Detail>>({});
const loading = ref(true);
const loadErr = ref('');
const kurang = ref<string[]>([]);
const mengirim = ref(false);
const gagal = ref('');
const pola = ref<{ limitItems: string[]; noneItems: string[]; pickLimit: number } | null>(null);

async function load() {
  loading.value = true;
  loadErr.value = '';
  try {
    const list = tampil.value;
    const rows = await Promise.all(list.map((i) => get<Detail & { status: Saya['items'][number]['status'] }>(`/r/butir/${encodeURIComponent(i.code)}`)));
    const d: Record<string, Detail> = {};
    rows.forEach((r, k) => {
      const it = list[k];
      d[it.code] = r;
      it.status = r.status;
      it.count = r.count;
    });
    detail.value = d;
  } catch (e) {
    loadErr.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const sudah = computed(() => answeredCount(props.saya));
const jumlah = computed(() => totalWajib(props.saya));
const aksesUlang = computed(() => Object.values(detail.value).some((d) => d.hidden));
const kurangItems = computed(() => props.saya.items.filter((i) => kurang.value.includes(i.code)));
// MVP-B4f: mode ubah (jawaban sudah terkirim) dan keadaan "belum terkirim lagi" setelah ada pertanyaan wajib yang dikosongkan.
const modeUbah = computed(() => props.saya.status === 'complete');
const belumTerkirimLagi = computed(() => !modeUbah.value && !!props.saya.pernahTerkirimAt);
const kosongItems = computed(() => (loading.value ? [] : tampil.value.filter((i) => i.wajib !== false && i.status === 'unanswered')));
const selesaiMengubah = () => router.push('/isi/selesai');

function jawab(i: Saya['items'][number]) {
  const d = detail.value[i.code];
  const kind = i.kind ?? 'rekan';
  if (kind === 'teks') {
    if (d?.hidden && i.status === 'picked') return { text: 'Terisi (tidak ditampilkan)', cls: 'b2s', ubah: 'Tulis ulang' };
    const t = d?.jawaban?.teks ?? '';
    return t ? { text: `“${t.length > 80 ? `${t.slice(0, 80)}…` : t}”`, cls: 'b2', ubah: 'Ubah' } : { text: 'Dikosongkan (boleh)', cls: 'pill pill-neutral', ubah: 'Tulis' };
  }
  if (i.status === 'unanswered' && i.wajib === false) return { text: 'Dilewati (boleh)', cls: 'pill pill-neutral', ubah: 'Lihat' };
  if (i.status === 'unanswered') return { text: 'Belum dijawab', cls: 'pill pill-warn', ubah: 'Jawab' };
  if (kind === 'ya_tidak') return { text: (d?.jawaban?.nilai ?? i.nilai) === 'tidak' ? 'Tidak' : 'Ya', cls: 'b2s', ubah: 'Ubah' };
  if (kind === 'divisi') {
    if (d?.hidden) return { text: `${i.count} divisi dipilih (tidak ditampilkan)`, cls: 'b2s', ubah: 'Jawab ulang' };
    return { text: d?.jawaban?.unit.join(', ') || `${i.count} divisi dipilih`, cls: 'b2s', ubah: 'Ubah' };
  }
  if (i.status === 'none') return { text: 'Tidak ada yang sesuai', cls: 'pill pill-neutral', ubah: 'Ubah' };
  if (!d || d.hidden) return { text: `${i.count} rekan dipilih`, cls: 'b2s', ubah: d?.hidden ? 'Jawab ulang' : 'Ubah' };
  const names = d.picks.map((p) => p.name);
  return { text: names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : ''), cls: 'b2s', ubah: 'Ubah' };
}

async function kirim(confirmPattern = false) {
  if (mengirim.value) return;
  mengirim.value = true;
  gagal.value = '';
  kurang.value = [];
  try {
    const r = await post<{ status: string; submittedAt: string }>('/r/kirim', confirmPattern ? { confirmPattern: true } : {});
    pola.value = null;
    props.saya.status = 'complete';
    props.saya.submittedAt = r.submittedAt;
    props.saya.pernahTerkirimAt = null;
    emit('sent', r.submittedAt);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'incomplete') {
      kurang.value = (e.data.items as string[]) ?? [];
      for (const i of props.saya.items) if (kurang.value.includes(i.code)) i.status = 'unanswered';
      document.getElementById('konten')?.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (e instanceof ApiError && e.code === 'pattern_confirm') {
      pola.value = { limitItems: (e.data.limitItems as string[]) ?? [], noneItems: (e.data.noneItems as string[]) ?? [], pickLimit: Number(e.data.pickLimit ?? props.saya.pickLimit) };
    } else if (e instanceof ApiError && (e.status === 401 || ['closed', 'not_open', 'consent_required'].includes(e.code))) {
      pola.value = null;
      await useSaya().load();
    } else if (e instanceof ApiError && e.status !== 0 && e.status < 500) {
      gagal.value = e.message;
    } else {
      gagal.value = 'Jawaban belum terkirim. Periksa sinyal, lalu tekan Kirim jawaban lagi. Jawaban yang tersimpan tidak hilang.';
    }
  } finally {
    mengirim.value = false;
  }
}

const polaTeks = computed(() => {
  if (!pola.value) return '';
  const parts: string[] = [];
  if (pola.value.limitItems.length) parts.push(`Anda memilih ${pola.value.pickLimit} rekan di ${pola.value.limitItems.length} pertanyaan.`);
  if (pola.value.noneItems.length) parts.push(`Anda memilih “Tidak ada yang sesuai” di ${pola.value.noneItems.length} pertanyaan.`);
  return `${parts.join(' ')} Apakah sudah sesuai dengan keadaan kerja Anda?`;
});
const ke = (no: number) => router.push(`/isi/pertanyaan/${no}?dari=periksa`);
</script>

<template>
  <RespFrame :company="saya.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Periksa jawaban Anda</h1>
      <p v-if="modeUbah" class="r-b1 tnum">
        <template v-if="saya.submittedAt">Terkirim {{ tanggalPanjang(saya.submittedAt) }}</template>
        <template v-if="saya.answersChangedAt"><br />Terakhir diubah {{ tanggalPanjang(saya.answersChangedAt) }}</template>
      </p>
      <p v-else class="r-b1 tnum">{{ sudah }} dari {{ jumlah }} pertanyaan wajib sudah dijawab.</p>
    </div>
    <PitaUbah v-if="modeUbah" lengkap />
    <div v-if="belumTerkirimLagi && !kurangItems.length" role="status" class="r-warnbox flex flex-col gap-1">
      <p class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true"></i>Jawaban Anda belum terkirim lagi</p>
      <p class="b2">
        Sebelumnya terkirim {{ tanggalPanjang(saya.pernahTerkirimAt) }}.
        {{ kosongItems.length ? `${kosongItems.length === 1 ? 'Satu' : kosongItems.length} pertanyaan wajib sekarang kosong, jadi jawaban Anda belum dihitung.` : 'Tekan Kirim jawaban agar jawaban Anda dihitung lagi.' }}
      </p>
      <button
        v-for="k in kosongItems"
        :key="k.code"
        type="button"
        class="link b2"
        style="min-height: 44px; display: flex; align-items: center; background: none; border: 0; padding: 0; cursor: pointer; text-align: left"
        @click="ke(k.no)"
      >
        Jawab pertanyaan {{ noTampil(k.no) }} · {{ k.networkLabel }}
      </button>
    </div>

    <div v-if="kurangItems.length" role="alert" tabindex="-1" class="r-err flex-col" style="align-items: stretch">
      <p class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>{{ kurangItems.length }} pertanyaan belum dijawab</p>
      <button
        v-for="k in kurangItems"
        :key="k.code"
        type="button"
        class="link b2"
        style="min-height: 44px; display: flex; align-items: center; background: none; border: 0; padding: 0; cursor: pointer; text-align: left"
        @click="ke(k.no)"
      >
        Jawab pertanyaan {{ noTampil(k.no) }} · {{ k.networkLabel }}
      </button>
      <p class="b2" style="color: var(--text-black)">Bila tidak ada rekan yang cocok, pilih “Tidak ada yang sesuai”.</p>
    </div>
    <div v-if="aksesUlang" class="info flex gap-2 items-start">
      <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; flex: none"></i>
      <span>Tautan Anda baru diterbitkan ulang. Demi keamanan, nama rekan, divisi, dan jawaban teks yang sudah Anda isi tidak ditampilkan lagi. Jawaban tetap tersimpan.</span>
    </div>
    <div v-if="gagal" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ gagal }}</p></div>
    <div v-if="loadErr" role="alert" class="r-err">
      <i class="ri-error-warning-line" aria-hidden="true"></i>
      <p class="b2" style="flex: 1">{{ loadErr }}</p>
      <button type="button" class="btn btn-secondary btn-sm r-tap" @click="load">Coba lagi</button>
    </div>

    <ol style="list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line-grey)">
      <li v-for="(i, n) in tampil" :key="i.code" class="flex gap-2 items-start" style="padding: 12px 0; border-bottom: 1px solid var(--line-grey)">
        <div class="flex flex-col gap-1 items-start" style="flex: 1; min-width: 0">
          <span class="b3 muted">Pertanyaan {{ n + 1 }} · {{ i.networkLabel }}{{ i.wajib === false ? ' · boleh kosong' : '' }}</span>
          <span class="b2 r-clamp">{{ i.text }}</span>
          <span v-if="loading" class="r-skel" style="height: 16px; width: 50%"></span>
          <span v-else :class="jawab(i).cls">{{ jawab(i).text }}</span>
        </div>
        <button type="button" class="btn btn-ghost r-tap" :aria-label="`${jawab(i).ubah} pertanyaan ${n + 1}`" @click="ke(i.no)">{{ jawab(i).ubah }}</button>
      </li>
    </ol>
    <p v-if="saya.wave.endsAt" class="b2 muted">
      {{ modeUbah ? 'Anda masih bisa mengubah jawaban' : 'Setelah dikirim, Anda masih bisa mengubah jawaban' }} sampai {{ tanggalPanjang(saya.wave.endsAt) }}.
    </p>

    <template #kaki>
      <button v-if="modeUbah" type="button" class="btn btn-primary r-big r-full" @click="selesaiMengubah"><i class="ri-check-line" aria-hidden="true"></i>Selesai mengubah</button>
      <button v-else type="button" class="btn btn-primary r-big r-full" :aria-busy="mengirim" @click="kirim(false)">
        <template v-if="mengirim"><i class="ri-loader-4-line r-putar" aria-hidden="true"></i>Mengirim…</template>
        <template v-else><i class="ri-send-plane-line" aria-hidden="true"></i>Kirim jawaban</template>
      </button>
    </template>
  </RespFrame>

  <Lembar :open="!!pola" title="Satu pertanyaan singkat" plain persistent @close="pola = null">
    <p class="r-b1 r-p0">{{ polaTeks }}</p>
    <div class="flex flex-col gap-2">
      <button type="button" class="btn btn-primary r-big" :aria-busy="mengirim" @click="kirim(true)">{{ mengirim ? 'Mengirim…' : 'Ya, sudah sesuai' }}</button>
      <button type="button" class="btn btn-secondary r-big" @click="pola = null">Tinjau lagi</button>
    </div>
    <p class="b3 muted r-p0">Jawaban Anda tetap diterima apa adanya.</p>
  </Lembar>
</template>
