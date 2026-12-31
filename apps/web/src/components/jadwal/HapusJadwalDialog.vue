<script setup lang="ts">
/**
 * MVP-A4c · US-73 Hapus jadwal pengumpulan. K1: hanya jadwalnya, survei kembali ke draf. K2: saat berjalan hanya bila
 * belum ada peserta yang mulai mengisi. K4: cukup alasan tertulis. A1: email "survei ditunda" tercentang sebagai bawaan.
 */
import { computed, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, post } from '@/lib/api';
import { fmtNum } from '@/lib/format';
import { fmtYmd } from '@/pages/admin/_komponen/useLoad';
import { wibTgl, type HasilHapus, type KondisiJadwal } from './jadwal';

const props = defineProps<{ open: boolean; kondisi: KondisiJadwal | null; diPemantauan?: boolean }>();
const emit = defineEmits<{ close: []; selesai: [r: HasilHapus] }>();

const alasan = ref('');
const beriTahu = ref(true);
const dicoba = ref(false);
const errAlasan = ref('');
const pesan = ref('');
const proses = ref(false);

watch(
  () => props.open,
  (o) => {
    if (!o) return;
    alasan.value = '';
    beriTahu.value = props.kondisi?.aturan.emailBawaan ?? true;
    dicoba.value = false;
    errAlasan.value = '';
    pesan.value = '';
  },
  { immediate: true },
);
watch(alasan, () => (errAlasan.value = ''));

const berjalan = computed(() => props.kondisi?.status === 'running');
const tolak = computed(() => (props.kondisi && !props.kondisi.bisaHapus ? props.kondisi.alasanTidakBisaHapus : null));
const undangan = computed(() => (berjalan.value ? props.kondisi?.angka?.undanganTerkirim ?? 0 : 0));
const alasanSalah = computed(() => errAlasan.value || (dicoba.value && !alasan.value.trim() ? 'Alasan menghapus wajib diisi.' : ''));
const dampak = computed(() => {
  const k = props.kondisi;
  const tetap = 'Data pegawai, kuesioner, dan kalimat pengantar tetap tersimpan. Anda bisa mengatur tanggal baru lalu menjadwalkan lagi.';
  const riwayat = 'Tercatat di riwayat perubahan beserta alasannya.';
  if (berjalan.value) {
    return [
      'Survei langsung tertutup untuk peserta. Tautan pribadi yang sudah terkirim dan akun responden tidak berlaku lagi.',
      'Belum ada peserta yang mulai mengisi, jadi tidak ada jawaban yang hilang.',
      tetap,
      riwayat,
    ];
  }
  return [
    `Survei tidak dibuka pada ${k?.mulai ? fmtYmd(wibTgl(k.mulai)) : 'tanggal yang dijadwalkan'}, dan undangan tidak dikirim.`,
    ...(k?.angka?.akun
      ? [`Akun responden (${fmtNum(k.angka.akun)} orang) dan kata sandi awal yang sudah diunduh tidak berlaku lagi. Bila sudah dibagikan, sampaikan bahwa jadwal ditunda.`]
      : []),
    tetap,
    riwayat,
  ];
});

async function hapus() {
  dicoba.value = true;
  pesan.value = '';
  if (!alasan.value.trim()) return;
  proses.value = true;
  try {
    const r = await post<HasilHapus>('/admin/jadwal/hapus', { alasan: alasan.value.trim(), beriTahu: berjalan.value && undangan.value > 0 ? beriTahu.value : false });
    emit('selesai', r);
    emit('close');
  } catch (e) {
    if (e instanceof ApiError && e.fields.alasan) errAlasan.value = e.fields.alasan;
    else pesan.value = e instanceof ApiError ? e.message : 'Jadwal belum terhapus. Coba lagi.';
  } finally {
    proses.value = false;
  }
}
</script>

<template>
  <ModalDialog :open="open && !!kondisi" :title="tolak ? 'Jadwal ini tidak bisa dihapus' : 'Hapus jadwal pengumpulan?'" :width="600" @close="emit('close')">
    <template v-if="kondisi && tolak === 'sudah_diisi'">
      <div class="section flex items-start gap-3" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
        <p class="b2 m-0 tnum">
          <span class="b2s">{{ fmtNum(kondisi.angka?.mulaiMengisi ?? 0) }} peserta sudah mulai mengisi dan {{ fmtNum(kondisi.angka?.selesai ?? 0) }} sudah mengirim jawaban.</span>
          Jadwal yang sudah diisi peserta tidak bisa dihapus agar jawaban mereka tidak hilang.
        </p>
      </div>
      <ul class="b2 m-0 flex flex-col gap-2" style="padding-left: 20px">
        <li><span class="b2s">Ubah jadwal</span> untuk memajukan atau memundurkan tanggal tutup.</li>
        <li><span class="b2s">Tutup pengumpulan sekarang</span> di Pemantauan. Jawaban yang masuk tetap dipakai untuk analisis.</li>
        <li>Bila survei ini memang harus dibatalkan seluruhnya, hubungi tim HCC.</li>
      </ul>
    </template>
    <template v-else-if="kondisi && tolak === 'aturan'">
      <div class="section flex items-start gap-3" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
        <p class="b2 m-0">Aturan ukur ulang ini tidak mengizinkan jadwal dihapus saat survei berjalan. Ubah aturannya di halaman Ukur ulang, atau tutup pengumpulan di Pemantauan.</p>
      </div>
    </template>
    <template v-else-if="kondisi">
      <ul class="b2 m-0 flex flex-col gap-2" style="padding-left: 20px">
        <li v-for="d in dampak" :key="d">{{ d }}</li>
      </ul>
      <p v-if="pesan" class="error-text" role="alert">{{ pesan }}</p>
      <div>
        <label class="label" for="f-alasan-hapus">Alasan menghapus <span style="color: var(--status-alert-text)">*</span></label>
        <textarea
          id="f-alasan-hapus"
          v-model="alasan"
          class="field"
          :class="{ 'field-error': alasanSalah }"
          rows="3"
          maxlength="300"
          style="resize: vertical"
          :aria-invalid="!!alasanSalah"
          aria-describedby="f-alasan-hapus-err f-alasan-hapus-n"
        ></textarea>
        <div class="flex justify-between gap-2">
          <p v-if="alasanSalah" id="f-alasan-hapus-err" class="error-text">{{ alasanSalah }}</p>
          <span id="f-alasan-hapus-n" class="b3 muted tnum" style="margin-left: auto">{{ alasan.length }}/300</span>
        </div>
      </div>
      <div v-if="undangan > 0" class="flex flex-col gap-1">
        <label class="b2 flex items-start gap-3">
          <input v-model="beriTahu" class="check" type="checkbox" style="margin-top: 2px; flex: none" aria-describedby="hapus-beritahu-h" />
          <span class="tnum">Kirim email ke {{ fmtNum(undangan) }} peserta bahwa survei ditunda</span>
        </label>
        <p id="hapus-beritahu-h" class="help m-0" style="padding-left: 30px">Peserta lewat WhatsApp dan akun perlu Anda beri tahu langsung.</p>
      </div>
    </template>
    <template #actions>
      <template v-if="tolak">
        <button class="btn btn-secondary" type="button" @click="emit('close')">Tutup</button>
        <RouterLink v-if="!diPemantauan" class="btn btn-primary" to="/admin/pemantauan">Buka Pemantauan</RouterLink>
      </template>
      <template v-else>
        <button class="btn btn-secondary" type="button" @click="emit('close')">Batal</button>
        <button class="btn btn-danger" type="button" @click="hapus"><i class="ri-delete-bin-line" aria-hidden="true"></i>{{ proses ? 'Menghapus…' : 'Hapus jadwal' }}</button>
      </template>
    </template>
  </ModalDialog>
</template>
