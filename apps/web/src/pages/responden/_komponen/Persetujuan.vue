<script setup lang="ts">
/** B2 · lembar persetujuan peserta (3 butir + detail dilipat + centang terpisah) dan B2b · konfirmasi tidak ikut. */
import { computed, nextTick, ref } from 'vue';
import { ApiError, post } from '@/lib/api';
import RespFrame from './RespFrame.vue';
import Lembar from './Lembar.vue';
import { tanggalPanjang } from './fmt';
import { useSaya, type Saya } from './saya';

const props = defineProps<{ saya: Saya }>();
const emit = defineEmits<{ done: [s: Saya] }>();

const buka = ref(false);
const c1 = ref(false);
const c2 = ref(false);
const c3 = ref(false);
const coba = ref(false);
const tolakOpen = ref(false);
// US-62: alasan tidak ikut wajib dipilih; "Masa kerja terlalu singkat" dan "Lainnya" butuh isian.
type Kategori = 'masa_kerja_singkat' | 'cuti_panjang' | 'lainnya';
const PILIHAN: { key: Kategori; label: string }[] = [
  { key: 'masa_kerja_singkat', label: 'Masa kerja terlalu singkat' },
  { key: 'cuti_panjang', label: 'Sedang cuti panjang dalam 6 bulan terakhir' },
  { key: 'lainnya', label: 'Lainnya' },
];
const kategori = ref<Kategori | ''>('');
const detail = ref('');
const alasanErr = ref('');
const detailErr = ref('');
const perluDetail = computed(() => kategori.value === 'masa_kerja_singkat' || kategori.value === 'lainnya');
function pilih(k: Kategori) {
  kategori.value = k;
  alasanErr.value = '';
  detailErr.value = '';
  if (k === 'cuti_panjang') detail.value = '';
  else nextTick(() => document.getElementById('b2-detail')?.focus());
}
const busy = ref(false);
const err = ref('');
const dok = ref<'privasi' | 'syarat' | null>(null);

async function kirim(agree: boolean) {
  if (busy.value) return;
  if (!agree) {
    alasanErr.value = kategori.value ? '' : 'Pilih alasan Anda tidak ikut.';
    detailErr.value =
      perluDetail.value && !detail.value.trim()
        ? kategori.value === 'masa_kerja_singkat'
          ? 'Tulis berapa lama Anda sudah bekerja.'
          : 'Tulis alasan Anda.'
        : '';
    if (alasanErr.value || detailErr.value) {
      document.getElementById(alasanErr.value ? 'b2-alasan-0' : 'b2-detail')?.focus();
      return;
    }
  }
  if (agree && !(c1.value && c2.value)) {
    coba.value = true;
    err.value = '';
    // Pesan galat ada di bawah lembar: gulir ke sana dan fokus ke centang pertama yang belum diisi.
    await nextTick();
    document.getElementById('b2-konfirmasi')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    document.getElementById(c1.value ? 'b2-c2' : 'b2-c1')?.focus({ preventScroll: true });
    return;
  }
  busy.value = true;
  err.value = '';
  try {
    const s = await post<Saya>('/r/persetujuan', agree ? { agree: true, researchOptIn: c3.value } : {
            agree: false,
            alasan: perluDetail.value ? { kategori: kategori.value, detail: detail.value.trim() } : { kategori: kategori.value },
          });
    tolakOpen.value = false;
    emit('done', s);
  } catch (e) {
    if (!agree && e instanceof ApiError && e.code === 'validation') {
      const f = Object.entries(e.fields).find(([k]) => k.startsWith('alasan'));
      if (f && f[0].endsWith('detail')) detailErr.value = f[1];
      else alasanErr.value = f?.[1] ?? (e as Error).message;
      return;
    }
    tolakOpen.value = false;
    // Pengumpulan ditutup/belum dibuka atau sesi berakhir → muat ulang; layar induk pindah ke layar yang sesuai.
    if (e instanceof ApiError && (e.status === 401 || ['closed', 'not_open'].includes(e.code))) {
      await useSaya().load();
      return;
    }
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const adm = props.saya.admin;
const pic = adm ? `${adm.name}${adm.department ? ` (${adm.department})` : ''}` : '';
const cls = (on: boolean) => ['r-cek', on ? 'r-cek-on' : coba.value ? 'r-cek-err' : ''];
</script>

<template>
  <RespFrame :company="props.saya.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Sebelum mulai</h1>
      <p class="r-b1 muted">Baca pemberitahuan singkat ini sebelum mulai mengisi.</p>
    </div>
    <div class="flex flex-col gap-4">
      <div class="r-butir">
        <i class="ri-git-merge-line" aria-hidden="true"></i>
        <div class="r-det">
          <h2 class="r-b1s r-p0">Untuk memetakan alur komunikasi</h2>
          <p class="b2">Survei ini memetakan alur komunikasi dan kerja sama dalam organisasi. Hasilnya berupa peta jaringan, dan nama tidak tampil di laporan untuk manajemen.</p>
        </div>
      </div>
      <div class="r-butir">
        <i class="ri-team-line" aria-hidden="true"></i>
        <div class="r-det">
          <h2 class="r-b1s r-p0">Bukan penilaian kinerja</h2>
          <p class="b2">Anda cukup memilih nama rekan yang sering bekerja dengan Anda. Rekan yang Anda sebut tidak diberi tahu siapa yang menyebutnya.</p>
        </div>
      </div>
      <div class="r-butir">
        <i class="ri-eye-line" aria-hidden="true"></i>
        <div class="r-det">
          <h2 class="r-b1s r-p0">Siapa yang melihat jawaban Anda</h2>
          <p class="b2">Sesuai pengaturan akses {{ props.saya.companyName }} untuk survei ini, nama dan pilihan Anda hanya dibuka oleh:</p>
          <ul class="r-daftar b2">
            <li v-for="v in props.saya.viewers" :key="v">{{ v }}</li>
          </ul>
          <p class="b2">Atasan, kepala unit, dan admin tidak melihat jawaban Anda. Admin hanya melihat apakah Anda sudah selesai mengisi. Kepala unit hanya melihat persentase pengisian unitnya, tanpa nama.</p>
        </div>
      </div>
    </div>

    <div style="border-top: 1px solid var(--line-grey); border-bottom: 1px solid var(--line-grey)">
      <button
        type="button"
        class="btn btn-ghost r-tap"
        style="width: 100%; justify-content: space-between; padding-left: 0; padding-right: 0"
        :aria-expanded="buka"
        aria-controls="b2-detail"
        @click="buka = !buka"
      >
        Detail lengkap<i :class="buka ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>
      </button>
      <div v-if="buka" id="b2-detail" class="flex flex-col gap-4" style="padding: 4px 0 16px">
        <div class="r-det">
          <h3 class="b2s">Untuk apa</h3>
          <p class="b2">Pemetaan alur komunikasi dalam organisasi: siapa berbagi informasi, saran, dan dukungan dengan siapa, agar kerja antartim makin lancar.</p>
        </div>
        <div class="r-det">
          <h3 class="b2s">Cara hasil dilaporkan</h3>
          <p class="b2">Manajemen hanya menerima angka gabungan tanpa nama. Unit berisi kurang dari 5 orang digabung dengan unit lain.</p>
        </div>
        <div class="r-det">
          <h3 class="b2s">Siapa yang memproses data</h3>
          <ul class="r-daftar b2">
            <li>Tim analis: HCC{{ props.saya.partnerAnalysts.length ? ` dan mitra analis ${props.saya.partnerAnalysts.join(', ')}` : '' }}</li>
            <li>Penyedia hosting platform</li>
          </ul>
        </div>
        <div class="r-det">
          <h3 class="b2s">Berapa lama disimpan</h3>
          <p class="b2">Sesuai perjanjian kerja sama antara {{ props.saya.companyName }} dan penyedia platform. Setelah masa itu berakhir, jawaban dengan identitas peserta dihapus.</p>
        </div>
        <div class="r-det">
          <h3 class="b2s">Bila pengaturan akses berubah</h3>
          <p class="b2">
            Bila nanti ada peran lain yang perlu melihat data dengan identitas peserta, Anda akan menerima email pemberitahuan berisi peran tersebut dan alasannya, dan diminta
            persetujuan. Bila Anda tidak menyetujui, peran tersebut tidak mendapat akses ke data Anda. Bila keberatan, hubungi PIC perusahaan{{ pic ? `: ${pic}` : '' }}.
          </p>
          <p class="b3 muted">Dasar hukum: UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.</p>
        </div>
      </div>
    </div>

    <fieldset id="b2-konfirmasi" class="flex flex-col gap-2" style="border: 0; margin: 0; padding: 0; scroll-margin-top: 16px">
      <legend class="r-b1s" style="margin-bottom: 8px">Konfirmasi Anda</legend>
      <div v-if="coba && !(c1 && c2)" role="alert" class="r-err">
        <i class="ri-error-warning-line" aria-hidden="true"></i>
        <p class="b2">Centang dua konfirmasi wajib untuk mulai, atau pilih Tidak ikut.</p>
      </div>
      <label :class="cls(c1)">
        <input id="b2-c1" v-model="c1" type="checkbox" :aria-invalid="coba && !c1" />
        <span class="flex flex-col"><span class="b2s">Saya sudah membaca dan memahami pemberitahuan ini</span><span class="b3 muted">Wajib</span></span>
      </label>
      <label :class="cls(c2)">
        <input id="b2-c2" v-model="c2" type="checkbox" :aria-invalid="coba && !c2" />
        <span class="flex flex-col"><span class="b2s">Saya menyetujui Syarat &amp; ketentuan</span><span class="b3 muted">Wajib</span></span>
      </label>
      <label :class="['r-cek', c3 ? 'r-cek-on' : '']">
        <input v-model="c3" type="checkbox" />
        <span class="flex flex-col"><span class="b2">Izinkan jawaban saya dipakai untuk riset gabungan tanpa nama</span><span class="b3 muted">Pilihan, boleh tidak dicentang</span></span>
      </label>
    </fieldset>
    <div class="flex flex-wrap" style="gap: 4px 16px">
      <button type="button" class="link b2 r-tap" style="background: none; border: 0; padding: 0; cursor: pointer" @click="dok = 'privasi'">Kebijakan privasi</button>
      <span class="b3 muted" style="align-self: center">{{ props.saya.consentVersion }}</span>
      <button type="button" class="link b2 r-tap" style="background: none; border: 0; padding: 0; cursor: pointer" @click="dok = 'syarat'">Syarat &amp; ketentuan</button>
      <span class="b3 muted" style="align-self: center">{{ props.saya.consentVersion }}</span>
    </div>
    <div v-if="err" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ err }}</p></div>

    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :aria-busy="busy" @click="kirim(true)">{{ busy ? 'Menyimpan…' : 'Mulai mengisi' }}</button>
      <button type="button" class="btn btn-ghost r-tap" @click="tolakOpen = true">Tidak ikut</button>
    </template>
  </RespFrame>

  <Lembar :open="tolakOpen" title="Yakin tidak ikut?" plain @close="tolakOpen = false">
    <p class="r-b1 r-p0">
      Admin tidak melihat nama Anda, dan Anda tidak menerima pengingat lagi. Anda bisa berubah pikiran lewat tautan yang sama
      {{ props.saya.wave.endsAt ? `sampai ${tanggalPanjang(props.saya.wave.endsAt).replace(/^[^,]+, /, '')}` : 'selama pengisian dibuka' }}.
    </p>
    <fieldset class="flex flex-col gap-2" style="border: 0; margin: 0; padding: 0" :aria-describedby="alasanErr ? 'b2-alasan-err' : undefined">
      <legend class="label" style="padding: 0; margin-bottom: 4px">Alasan tidak ikut <span aria-hidden="true">*</span></legend>
      <label v-for="(p, i) in PILIHAN" :key="p.key" class="b2 flex items-center gap-3" style="min-height: 44px; cursor: pointer">
        <input
          :id="`b2-alasan-${i}`"
          class="check"
          type="radio"
          name="b2-alasan"
          :value="p.key"
          :checked="kategori === p.key"
          :aria-invalid="!!alasanErr"
          @change="pilih(p.key)"
        />
        {{ p.label }}
      </label>
      <p v-if="alasanErr" id="b2-alasan-err" class="error-text r-p0">{{ alasanErr }}</p>
      <div v-if="perluDetail" class="flex flex-col gap-1">
        <label class="label" for="b2-detail">{{ kategori === 'masa_kerja_singkat' ? 'Sudah berapa lama Anda bekerja? *' : 'Tulis alasan Anda *' }}</label>
        <input
          v-if="kategori === 'masa_kerja_singkat'"
          id="b2-detail"
          v-model="detail"
          :class="['field', detailErr ? 'field-error' : '']"
          maxlength="60"
          placeholder="Contoh: 1 minggu"
          :aria-invalid="!!detailErr"
          :aria-describedby="detailErr ? 'b2-detail-err' : undefined"
        />
        <textarea
          v-else
          id="b2-detail"
          v-model="detail"
          :class="['field', detailErr ? 'field-error' : '']"
          rows="3"
          maxlength="300"
          :aria-invalid="!!detailErr"
          :aria-describedby="detailErr ? 'b2-detail-err' : undefined"
        ></textarea>
        <p v-if="detailErr" id="b2-detail-err" class="error-text r-p0">{{ detailErr }}</p>
      </div>
    </fieldset>
    <div class="flex flex-col gap-2">
      <button type="button" class="btn btn-primary r-big" @click="kirim(false)">{{ busy ? 'Menyimpan…' : 'Ya, saya tidak ikut' }}</button>
      <button type="button" class="btn btn-secondary r-big" @click="tolakOpen = false">Kembali</button>
    </div>
  </Lembar>

  <Lembar :open="dok !== null" :title="dok === 'privasi' ? 'Kebijakan privasi' : 'Syarat & ketentuan'" @close="dok = null">
    <p class="b3 muted r-p0">Versi {{ props.saya.consentVersion }}</p>
    <p v-for="(t, i) in props.saya.consentText" :key="i" class="b2 r-p0">{{ t }}</p>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="dok = null">Tutup</button>
    </template>
  </Lembar>
</template>
