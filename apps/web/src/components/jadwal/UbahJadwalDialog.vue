<script setup lang="ts">
/**
 * MVP-A4c · US-72 Ubah jadwal pengumpulan (survei terjadwal atau berjalan). Dipakai di Jadwal & akses (A4) dan
 * Pemantauan (C4, keputusan A3: satu aturan dan satu tampilan). Aturan K3: saat berjalan hanya tanggal tutup,
 * paling cepat besok pukul 17.00; dimajukan bisa dilarang oleh aturan ukur ulang terpisah (K5).
 * US-75 (MVP-A4e, B1/B2): pengumpulan yang sudah ditutup memakai jendela yang sama; menyimpan membuka kembali pengumpulan.
 */
import { computed, reactive, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, post } from '@/lib/api';
import { fmtNum } from '@/lib/format';
import { fmtYmd, hm } from '@/pages/admin/_komponen/useLoad';
import { jumlahHari, keInstan, teksWaktu, wibJam, wibTgl, type HasilUbah, type KondisiJadwal } from './jadwal';

const props = defineProps<{ open: boolean; kondisi: KondisiJadwal | null }>();
const emit = defineEmits<{ close: []; selesai: [r: HasilUbah] }>();

const f = reactive({ startDate: '', startTime: '08:00', endDate: '', endTime: '17:00' });
const beriTahu = ref(true);
/** US-75 D1: alasan wajib bila membuka kembali setelah lewat 14 hari sejak ditutup. */
const alasan = ref('');
const dicoba = ref(false);
const serverFields = ref<Record<string, string>>({});
const pesan = ref('');
const proses = ref(false);

const ditutup = computed(() => props.kondisi?.status === 'closed');
/** Tanggal dibuka terkunci: saat berjalan maupun sesudah ditutup. */
const berjalan = computed(() => props.kondisi?.status === 'running' || ditutup.value);
const ditolak = computed(() => (ditutup.value && !props.kondisi?.bukaKembali?.boleh ? props.kondisi?.bukaKembali?.alasan ?? 'sudah_terbit' : null));
const perluAlasan = computed(() => ditutup.value && !!props.kondisi?.bukaKembali?.perluAlasan);
watch(
  () => props.open,
  (o) => {
    const k = props.kondisi;
    if (!o || !k?.mulai || !k.tutup) return;
    Object.assign(f, { startDate: wibTgl(k.mulai), startTime: wibJam(k.mulai), endDate: wibTgl(k.tutup), endTime: wibJam(k.tutup) });
    // Sudah ditutup: tanggal tutup lama sudah lewat, jadi usulkan satu minggu dari batas paling cepat.
    if (k.status === 'closed') Object.assign(f, { endDate: wibTgl(new Date(Date.parse(k.tutupPalingCepat) + 6 * 86400000)), endTime: wibJam(k.tutupPalingCepat) });
    beriTahu.value = k.aturan.emailBawaan;
    alasan.value = '';
    dicoba.value = false;
    serverFields.value = {};
    pesan.value = '';
  },
  { immediate: true },
);
watch([f, alasan], () => {
  serverFields.value = {};
  pesan.value = '';
});

const t0 = computed(() => (berjalan.value ? Date.parse(props.kondisi!.mulai!) : keInstan(f.startDate, f.startTime)));
const t1 = computed(() => keInstan(f.endDate, f.endTime));
const tutupLama = computed(() => (props.kondisi?.tutup ? Date.parse(props.kondisi.tutup) : NaN));
const maju = computed(() => berjalan.value && !ditutup.value && !isNaN(t1.value) && t1.value < tutupLama.value);

const errs = computed(() => {
  const k = props.kondisi;
  const e: Record<string, string> = {};
  if (!k) return e;
  if (!berjalan.value) {
    if (isNaN(t0.value)) e.startDate = 'Isi tanggal dibuka.';
    else if (t0.value < Date.now() - 15 * 60000) e.startDate = `Waktu dibuka tidak boleh sebelum sekarang (${fmtYmd(k.hariIni, false)}).`;
  }
  if (isNaN(t1.value)) e.endDate = 'Isi tanggal ditutup.';
  else if (!e.startDate) {
    const pc = Date.parse(k.tutupPalingCepat);
    if (t1.value <= t0.value) e.endDate = 'Tanggal tutup harus sesudah tanggal dibuka.';
    else if (ditutup.value && k.bukaKembali && t1.value > Date.parse(k.bukaKembali.tutupPalingLama))
      e.endDate = `Saat membuka kembali, tanggal tutup paling lama 30 hari dari hari ini, sampai ${fmtYmd(wibTgl(k.bukaKembali.tutupPalingLama))}.`;
    else if (!ditutup.value && jumlahHari(wibTgl(new Date(t0.value)), f.endDate) > 60) e.endDate = 'Rentang pengumpulan paling lama 60 hari.';
    else if (maju.value && !k.aturan.majukanTutup) e.endDate = 'Aturan ukur ulang ini tidak mengizinkan tanggal tutup dimajukan.';
    else if (berjalan.value && t1.value < pc)
      e.endDate = `Paling cepat besok, ${fmtYmd(wibTgl(k.tutupPalingCepat))} pukul ${hm(wibJam(k.tutupPalingCepat))}. Untuk menutup hari ini, pakai Tutup pengumpulan di Pemantauan.`;
    else if (!ditutup.value && t1.value === tutupLama.value && (berjalan.value || t0.value === Date.parse(k.mulai!))) e.endDate = 'Tanggal belum berubah.';
  }
  if (perluAlasan.value && !alasan.value.trim()) e.alasan = 'Alasan wajib diisi karena pengumpulan sudah ditutup lebih dari 14 hari.';
  return e;
});
const tampilErr = computed(() => ({ ...(dicoba.value ? errs.value : {}), ...serverFields.value }));
const rentangBaru = computed(() => {
  if (errs.value.startDate || errs.value.endDate) return null;
  const mulai = berjalan.value ? props.kondisi!.mulai! : new Date(t0.value).toISOString();
  return `Baru: ${teksWaktu(mulai)} – ${fmtYmd(f.endDate)}, ${hm(f.endTime)} WIB · ${jumlahHari(wibTgl(mulai), f.endDate)} hari`;
});
const dampak = computed(() => {
  const a = props.kondisi?.angka;
  if (ditutup.value) {
    return [
      'Survei langsung terbuka lagi. Tautan pribadi dan akun responden yang lama berlaku kembali.',
      `${fmtNum(a?.belumSelesai ?? 0)} peserta yang belum selesai bisa melanjutkan. Jawaban yang sudah tersimpan tidak hilang.`,
      `${fmtNum(a?.selesai ?? 0)} jawaban yang sudah dikirim tetap tersimpan.`,
      'Pengingat otomatis berjalan lagi sampai tanggal tutup baru.',
      'Ruang analisis kembali menunggu. Uji kualitas dan perhitungan dijalankan ulang setelah pengumpulan ditutup lagi.',
    ];
  }
  if (berjalan.value) {
    return [
      maju.value ? 'Tanggal tutup dimajukan. Peserta yang belum selesai punya waktu lebih sedikit.' : 'Tanggal tutup dimundurkan. Pengingat otomatis berjalan sampai tanggal tutup baru.',
      'Jawaban yang sudah masuk tidak berubah.',
      'Kepala divisi melihat tanggal baru di beranda unit.',
    ];
  }
  return [
    'Undangan belum terkirim. Undangan terkirim otomatis pada tanggal dibuka yang baru.',
    ...(a?.akun ? [`Akun responden (${fmtNum(a.akun)} orang) dan kata sandi awal yang sudah diunduh tetap berlaku. Sampaikan tanggal barunya.`] : []),
    'Kepala divisi melihat tanggal baru di beranda unit.',
  ];
});

async function simpan() {
  dicoba.value = true;
  pesan.value = '';
  if (ditolak.value) return;
  if (Object.keys(errs.value).length) {
    pesan.value = `Ada ${Object.keys(errs.value).length} hal yang perlu diperbaiki`;
    return;
  }
  proses.value = true;
  try {
    const body = berjalan.value
      ? { endDate: f.endDate, endTime: f.endTime, beriTahu: beriTahu.value, ...(perluAlasan.value ? { alasan: alasan.value.trim() } : {}) }
      : { startDate: f.startDate, startTime: f.startTime, endDate: f.endDate, endTime: f.endTime };
    const r = await post<HasilUbah>('/admin/jadwal/ubah', body);
    emit('selesai', r);
    emit('close');
  } catch (e) {
    if (e instanceof ApiError) {
      serverFields.value = e.fields;
      pesan.value = Object.keys(e.fields).length ? `Ada ${Object.keys(e.fields).length} hal yang perlu diperbaiki` : e.message;
    } else pesan.value = 'Jadwal belum tersimpan. Coba lagi.';
  } finally {
    proses.value = false;
  }
}
</script>

<template>
  <ModalDialog :open="open && !!kondisi" :title="ditolak ? 'Jadwal ini tidak bisa diubah lagi' : 'Ubah jadwal pengumpulan'" :width="600" @close="emit('close')">
    <template v-if="kondisi && ditolak">
      <div class="section flex items-start gap-3" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
        <p v-if="ditolak === 'sudah_terbit'" class="b2 m-0 tnum">
          <span class="b2s">Hasil survei ini sudah diterbitkan ke manajemen pada {{ teksWaktu(kondisi.bukaKembali?.terbitPada) }} WIB.</span>
          Pengumpulan tidak bisa dibuka kembali agar angka di dasbor dan laporan tidak berubah.
        </p>
      </div>
      <ul class="b2 m-0 flex flex-col gap-2" style="padding-left: 20px">
        <li><span class="b2s">Ukur ulang</span> untuk mengumpulkan data baru dari peserta. Hasil survei ini tetap tersimpan sebagai pembanding.</li>
        <li>Bila pengumpulan ini memang harus dilanjutkan, minta tim analis menarik versi hasil yang sudah terbit terlebih dahulu.</li>
      </ul>
    </template>
    <template v-else-if="kondisi">
      <p class="b2 muted tnum m-0">Sekarang: {{ teksWaktu(kondisi.mulai) }} – {{ teksWaktu(kondisi.tutup) }} WIB</p>
      <div v-if="ditutup" class="section flex items-start gap-3" style="background: var(--status-info-bg); border-color: var(--status-info-line)">
        <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; color: var(--status-info-text)"></i>
        <p class="b2 m-0 tnum">
          Pengumpulan sudah ditutup {{ teksWaktu(kondisi.bukaKembali?.ditutupPada) }}{{ perluAlasan ? ', lebih dari 14 hari yang lalu,' : '' }} dengan {{ fmtNum(kondisi.angka?.selesai ?? 0) }} dari
          {{ fmtNum(kondisi.angka?.diundang ?? 0) }} peserta selesai.{{ perluAlasan ? ' Tulis alasannya.' : '' }} Menyimpan tanggal tutup baru akan membuka kembali pengumpulan.
        </p>
      </div>
      <ErrorSummary :message="pesan" :fields="tampilErr" :labels="{ startDate: 'Dibuka', endDate: 'Ditutup', alasan: 'Alasan membuka kembali' }" />
      <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
        <div>
          <label class="label" :for="berjalan ? undefined : 'f-startDate'">Dibuka</label>
          <p v-if="berjalan" id="f-startDate" class="b2 tnum m-0" style="padding: 10px 0">
            {{ teksWaktu(kondisi.mulai) }} <span class="muted">· sudah dibuka, tidak bisa diubah</span>
          </p>
          <template v-else>
            <div class="flex gap-2">
              <input id="f-startDate" v-model="f.startDate" class="field tnum" :class="{ 'field-error': tampilErr.startDate }" type="date" :aria-invalid="!!tampilErr.startDate" />
              <input v-model="f.startTime" class="field tnum" style="max-width: 120px" type="time" aria-label="Jam dibuka" />
            </div>
            <p v-if="tampilErr.startDate" class="error-text">{{ tampilErr.startDate }}</p>
          </template>
        </div>
        <div>
          <label class="label" for="f-endDate">Ditutup</label>
          <div class="flex gap-2">
            <input id="f-endDate" v-model="f.endDate" class="field tnum" :class="{ 'field-error': tampilErr.endDate }" type="date" :aria-invalid="!!tampilErr.endDate" />
            <input v-model="f.endTime" class="field tnum" style="max-width: 120px" type="time" aria-label="Jam ditutup" />
          </div>
          <p v-if="tampilErr.endDate" class="error-text">{{ tampilErr.endDate }}</p>
        </div>
      </div>
      <p class="b2s tnum m-0">{{ rentangBaru ?? 'Perbaiki tanggal' }}</p>
      <div class="flex flex-col gap-2">
        <span class="b3s muted">Dampaknya</span>
        <ul class="b2 m-0 flex flex-col gap-2" style="padding-left: 20px">
          <li v-for="d in dampak" :key="d">{{ d }}</li>
        </ul>
      </div>
      <div v-if="perluAlasan">
        <label class="label" for="f-alasan-buka">Alasan membuka kembali <span style="color: var(--status-alert-text)">*</span></label>
        <textarea
          id="f-alasan-buka"
          v-model="alasan"
          class="field"
          :class="{ 'field-error': tampilErr.alasan }"
          rows="3"
          maxlength="300"
          style="resize: vertical"
          :aria-invalid="!!tampilErr.alasan"
          aria-describedby="f-alasan-buka-err f-alasan-buka-n"
        ></textarea>
        <div class="flex justify-between gap-2">
          <p v-if="tampilErr.alasan" id="f-alasan-buka-err" class="error-text">{{ tampilErr.alasan }}</p>
          <span id="f-alasan-buka-n" class="b3 muted tnum" style="margin-left: auto">{{ alasan.length }}/300</span>
        </div>
      </div>
      <div v-if="berjalan && kondisi.angka" class="flex flex-col gap-1">
        <label class="b2 flex items-start gap-3">
          <input v-model="beriTahu" class="check" type="checkbox" style="margin-top: 2px; flex: none" aria-describedby="ubah-beritahu-h" />
          <span class="tnum">Kirim email tanggal tutup baru ke {{ fmtNum(kondisi.angka.belumSelesai) }} peserta yang belum selesai</span>
        </label>
        <p id="ubah-beritahu-h" class="help tnum m-0" style="padding-left: 30px">
          {{ kondisi.angka.kanalBelumSelesai.whatsapp }} orang lewat WhatsApp masuk antrean hari ini. {{ kondisi.angka.kanalBelumSelesai.akun }} pemilik akun perlu Anda beri tahu langsung.
        </p>
      </div>
    </template>
    <template #actions>
      <template v-if="ditolak">
        <button class="btn btn-secondary" type="button" @click="emit('close')">Tutup</button>
        <RouterLink class="btn btn-primary" to="/admin/ukur-ulang">Buka Ukur ulang</RouterLink>
      </template>
      <template v-else>
        <span class="b3 muted mr-auto self-center">Tercatat di riwayat perubahan. Tim analis diberi tahu.</span>
        <button class="btn btn-secondary" type="button" @click="emit('close')">Batal</button>
        <button class="btn btn-primary" type="button" @click="simpan"><i class="ri-check-line" aria-hidden="true"></i>{{ proses ? 'Menyimpan…' : 'Simpan jadwal baru' }}</button>
      </template>
    </template>
  </ModalDialog>
</template>
