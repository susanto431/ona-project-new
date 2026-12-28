<script setup lang="ts">
/**
 * A3b 4b · D1: admin HCC mengoreksi teks pertanyaan sebuah perusahaan (kasus jarang, mis. salah ketik yang dilaporkan perusahaan).
 * Hanya teks pertanyaan yang terlihat, tanpa jawaban. Boleh lebih dari salah ketik; jenis jawaban, pilihan, dan jalur tetap.
 */
import { computed, nextTick, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get, post } from '@/lib/api';
import { fmtTglJamPendek } from '@/lib/format';
import { JENIS_LABEL, jarakKata, type JenisJawaban } from '@/lib/jenis';

type Butir = { code: string; text: string; kind: JenisJawaban; networkLabel: string };
type Koreksi = { code: string; lama: string; baru: string; alasan: string; oleh: string; peran: string; at: string; jawabanSebelum: number };
type Data = { perusahaan: string; waveStatus: string; locked: boolean; items: Butir[]; corrections: Koreksi[] };

const props = defineProps<{ companyId: string | null }>();
const emit = defineEmits<{ close: []; saved: [pesan: string] }>();

const data = ref<Data | null>(null);
const memuat = ref(false);
const galat = ref('');
const pilih = ref<Butir | null>(null);
const teks = ref('');
const alasan = ref('');
const err = ref<Record<string, string>>({});
const sibuk = ref(false);

watch(
  () => props.companyId,
  async (id) => {
    data.value = null;
    pilih.value = null;
    galat.value = '';
    if (!id) return;
    memuat.value = true;
    try {
      data.value = await get<Data>(`/platform/perusahaan/${id}/kuesioner`);
    } catch (e) {
      galat.value = (e as Error).message;
    } finally {
      memuat.value = false;
    }
  },
  { immediate: true },
);
const tertutup = computed(() => data.value && ['closed', 'cancelled'].includes(data.value.waveStatus));
async function mulai(b: Butir) {
  pilih.value = b;
  teks.value = b.text;
  alasan.value = '';
  err.value = {};
  galat.value = '';
  await nextTick();
  document.getElementById('d1-kq-teks')?.focus();
}
/** Kembali ke daftar: fokus ke tombol Koreksi butir yang tadi dibuka. */
async function keDaftar() {
  const code = pilih.value?.code;
  pilih.value = null;
  await nextTick();
  if (code) document.getElementById(`d1-kq-${code}`)?.focus();
}
const dirty = computed(() => !!pilih.value && (teks.value.trim() !== pilih.value.text || !!alasan.value.trim()));
const modal = ref<InstanceType<typeof ModalDialog> | null>(null);
const ukur = computed(() => (pilih.value ? jarakKata(pilih.value.text, teks.value.trim()) : null));
async function simpan() {
  const b = pilih.value;
  if (!b || sibuk.value || !props.companyId) return;
  const e: Record<string, string> = {};
  const t = teks.value.trim();
  if (t.length < 10) e.teks = 'Pertanyaan terlalu pendek.';
  else if (!t.endsWith('?')) e.teks = 'Akhiri pertanyaan dengan tanda tanya.';
  else if (t === b.text) e.teks = 'Teks belum diubah.';
  if (alasan.value.trim().length < 5) e.alasan = 'Tulis alasan koreksi, mis. "Permintaan perusahaan: salah ketik nama divisi".';
  err.value = e;
  if (Object.keys(e).length) return;
  sibuk.value = true;
  try {
    data.value = await post<Data>(`/platform/perusahaan/${props.companyId}/kuesioner/koreksi`, { code: b.code, teks: t, alasan: alasan.value.trim() });
    emit('saved', `Teks ${b.code} di kuesioner ${data.value.perusahaan} dikoreksi dan tercatat.`);
    pilih.value = null;
  } catch (x) {
    if (x instanceof ApiError && x.code === 'validation') err.value = { ...x.fields };
    else galat.value = (x as Error).message;
  } finally {
    sibuk.value = false;
  }
}
</script>

<template>
  <ModalDialog ref="modal" :open="!!companyId" :title="`Koreksi teks kuesioner${data ? ` · ${data.perusahaan}` : ''}`" :width="720" trap :dirty="dirty" @close="emit('close')">
    <p class="b2 m-0">Untuk kasus jarang, mis. salah ketik yang dilaporkan perusahaan. Yang terlihat hanya teks pertanyaan, tanpa jawaban. Jenis jawaban, pilihan, dan urutan tetap.</p>
    <p v-if="memuat" class="b2 muted m-0">Memuat pertanyaan…</p>
    <div v-if="galat" class="error-summary b2" role="alert">{{ galat }}</div>
    <p v-if="tertutup" class="b2 m-0 section">Survei ini sudah ditutup. Teks pertanyaan tidak bisa dikoreksi lagi.</p>

    <template v-if="data && !pilih">
      <ol class="flex flex-col m-0 p-0" style="list-style: none; border: 1px solid var(--line-grey); border-radius: 8px">
        <li v-for="(b, n) in data.items" :key="b.code" class="flex items-start gap-3" :style="{ padding: '12px 16px', borderTop: n ? '1px solid var(--line-grey)' : '0' }">
          <span class="b3s tnum" style="flex: none; padding: 2px 8px; border-radius: 6px; background: var(--bg-light); border: 1px solid var(--line-grey)">{{ b.code }}</span>
          <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
            <span class="b2">{{ b.text }}</span>
            <span class="b3 muted">{{ JENIS_LABEL[b.kind] }} · {{ b.networkLabel }}</span>
          </span>
          <button v-if="!tertutup" :id="`d1-kq-${b.code}`" class="btn btn-ghost btn-sm" type="button" :aria-label="`Koreksi teks ${b.code}`" @click="mulai(b)"><i class="ri-edit-2-line" aria-hidden="true"></i>Koreksi</button>
        </li>
      </ol>
      <div v-if="data.corrections.length" class="flex flex-col gap-2">
        <h3 class="b2s m-0">Riwayat koreksi</h3>
        <div v-for="(k, n) in [...data.corrections].reverse()" :key="n" class="section flex flex-col gap-1">
          <span class="b3s muted tnum">{{ k.code }} · {{ fmtTglJamPendek(k.at) }} · {{ k.oleh }} ({{ k.peran }})</span>
          <span class="b2"><s class="muted">{{ k.lama }}</s></span>
          <span class="b2">{{ k.baru }}</span>
          <span class="b3 muted">Alasan: {{ k.alasan }} · {{ k.jawabanSebelum }} responden sudah menjawab sebelum koreksi.</span>
        </div>
      </div>
    </template>

    <template v-if="pilih">
      <div class="section flex flex-col gap-1" style="background: var(--bg-light)">
        <span class="b3s muted">Teks sekarang · {{ pilih.code }} · {{ JENIS_LABEL[pilih.kind] }}</span>
        <span class="b2">{{ pilih.text }}</span>
      </div>
      <div class="flex flex-col gap-1">
        <label class="label" for="d1-kq-teks">Teks baru <span aria-hidden="true">*</span></label>
        <textarea id="d1-kq-teks" v-model="teks" :class="['field', err.teks ? 'field-error' : '']" rows="3" maxlength="250" :aria-invalid="!!err.teks" aria-required="true" aria-describedby="d1-kq-teks-info" @input="err.teks = ''"></textarea>
        <p v-if="err.teks" id="d1-kq-teks-info" class="error-text m-0">{{ err.teks }}</p>
        <p v-else-if="ukur" id="d1-kq-teks-info" class="help m-0 tnum">
          {{ ukur.berubah }} kata berubah dari {{ ukur.total }}. Admin HCC boleh mengubah lebih dari salah ketik; pastikan maknanya tetap sama agar jawaban yang sudah masuk tetap bisa dipakai.
        </p>
      </div>
      <div class="flex flex-col gap-1">
        <label class="label" for="d1-kq-alasan">Alasan koreksi <span aria-hidden="true">*</span></label>
        <input id="d1-kq-alasan" v-model="alasan" :class="['field', err.alasan ? 'field-error' : '']" maxlength="200" :aria-invalid="!!err.alasan" aria-required="true" :aria-describedby="err.alasan ? 'd1-kq-alasan-err' : undefined" @input="err.alasan = ''" />
        <p v-if="err.alasan" id="d1-kq-alasan-err" class="error-text m-0">{{ err.alasan }}</p>
      </div>
    </template>

    <template #actions>
      <template v-if="pilih">
        <button class="btn btn-secondary p-btn" type="button" @click="keDaftar">Kembali ke daftar</button>
        <button class="btn btn-primary p-btn" type="button" :aria-busy="sibuk" @click="simpan">{{ sibuk ? 'Menyimpan…' : 'Simpan koreksi' }}</button>
      </template>
      <button v-else class="btn btn-secondary p-btn" type="button" @click="modal?.requestClose()">Tutup</button>
    </template>
  </ModalDialog>
</template>
