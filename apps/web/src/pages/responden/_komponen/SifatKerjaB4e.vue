<script setup lang="ts">
/**
 * MVP-B4e · Sifat kerja divisi, langkah terakhir khusus kepala divisi: setelah pertanyaan terakhir, sebelum Periksa jawaban (B4).
 * Tidak menahan pengiriman survei: boleh dilewati, lalu diisi dari halaman Sifat kerja divisi sampai pengumpulan ditutup.
 * Pilihan dan arti sama dengan MVP-A2 dan MVP-E3, tanpa "Tidak tahu" dan tanpa teks bebas. Tersimpan terpisah dari jawaban survei.
 */
import { computed, nextTick, ref } from 'vue';
import { ApiError, put } from '@/lib/api';
import RespFrame from './RespFrame.vue';
import { tanggalPanjang } from './fmt';

export type SifatB4e = {
  tampil: boolean;
  divisi?: string;
  nama?: string;
  admin?: { nilai: 'mandiri' | 'saling' | 'melayani' | 'tidak_tahu' };
  tutup?: string | null;
};
type Nilai3 = 'mandiri' | 'saling' | 'melayani';

const props = defineProps<{ data: SifatB4e; company: string }>();
const emit = defineEmits<{ lewati: []; lanjut: [] }>();

const OPSI: [Nilai3, string, string][] = [
  ['mandiri', 'Sebagian besar kerja mandiri di dalam divisi', 'Pekerjaan utama selesai di dalam divisi; hubungan ke divisi lain hanya sesekali.'],
  ['saling', 'Saling bergantung dengan divisi lain', 'Divisi ini rutin membutuhkan hasil kerja divisi lain, atau hasil kerjanya rutin dibutuhkan divisi lain.'],
  ['melayani', 'Melayani banyak divisi', 'Divisi pendukung yang menerima permintaan dari banyak divisi, misalnya layanan teknologi atau SDM.'],
];
const label = (k: string | undefined) => OPSI.find((o) => o[0] === k)?.[1] ?? '';

const isian = computed(() => (props.data.admin?.nilai && props.data.admin.nilai !== 'tidak_tahu' ? OPSI.find((o) => o[0] === props.data.admin!.nilai) ?? null : null));
const tahu = computed(() => !!isian.value);
const cek = ref<'' | 'sesuai' | 'koreksi'>('');
const sifat = ref<Nilai3 | ''>('');
const galat = ref('');
const busy = ref(false);
const tersimpan = ref<{ nilai: string; nama: string; pada: string } | null>(null);
const tampilPilihan = computed(() => !tahu.value || cek.value === 'koreksi');

async function simpan() {
  if (busy.value) return;
  galat.value = '';
  const ok = tahu.value ? cek.value === 'sesuai' || (cek.value === 'koreksi' && !!sifat.value) : !!sifat.value;
  if (!ok) {
    galat.value = tahu.value && cek.value !== 'koreksi' ? 'Pilih "Sudah sesuai" atau "Perlu dikoreksi" dulu, atau tekan Lewati.' : 'Pilih salah satu sifat kerja dulu, atau tekan Lewati.';
    await nextTick();
    document.getElementById('b4e-galat')?.focus();
    return;
  }
  busy.value = true;
  try {
    const body = tahu.value && cek.value === 'sesuai' ? { keputusan: 'sesuai' } : { keputusan: 'pilih', nilai: sifat.value };
    const r = await put<{ nilai: string; nama: string; pada: string }>('/r/sifat-kerja', body);
    tersimpan.value = r;
  } catch (e) {
    // Sudah dijawab (mis. dari halaman Sifat kerja divisi) atau pengumpulan ditutup: jangan tahan survei.
    if (e instanceof ApiError && e.status === 409) {
      emit('lewati');
      return;
    }
    galat.value = e instanceof ApiError ? e.message : 'Isian belum tersimpan. Coba lagi, atau tekan Lewati.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <!-- State: tersimpan -->
  <RespFrame v-if="tersimpan" :company="company">
    <div class="r-round r-round-good" style="margin-top: 16px"><i class="ri-checkbox-circle-line" aria-hidden="true"></i></div>
    <div class="flex flex-col gap-2">
      <h1 class="h1">Sifat kerja tersimpan</h1>
      <p class="r-b1 r-p0">Divisi {{ data.divisi }}: {{ label(tersimpan.nilai) }}.</p>
      <p class="b2 muted r-p0">Tercatat atas nama {{ tersimpan.nama }}, {{ tanggalPanjang(tersimpan.pada) }}. Sekarang periksa jawaban survei Anda sebelum dikirim.</p>
    </div>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="emit('lanjut')"><i class="ri-arrow-right-line" aria-hidden="true"></i>Lanjut ke periksa jawaban</button>
    </template>
  </RespFrame>

  <!-- State: memilih -->
  <RespFrame v-else :company="company">
    <div class="flex flex-col gap-2">
      <span class="b3s muted">Langkah terakhir · khusus kepala divisi</span>
      <h1 class="h1">Sifat kerja Divisi {{ data.divisi }}</h1>
      <p class="r-b1 r-p0">
        {{
          tahu
            ? 'Diisi admin saat mengunggah data pegawai. Mohon periksa sekali; isian ini dipakai saat membaca hasil survei.'
            : 'Admin belum mengisinya. Mohon pilih yang paling sesuai; isian ini dipakai saat membaca hasil survei.'
        }}
      </p>
    </div>

    <div class="info flex gap-2 items-start" role="note">
      <i class="ri-eye-line" aria-hidden="true" style="font-size: 20px; flex: none"></i><span>Bagian ini tidak rahasia: tercatat dengan nama Anda, dilihat admin dan tim analis. Jawaban survei Anda tetap rahasia.</span>
    </div>

    <div v-if="galat" id="b4e-galat" role="alert" class="r-err" tabindex="-1"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ galat }}</p></div>

    <template v-if="tahu && isian">
      <div class="section flex flex-col gap-1" style="padding: 16px">
        <span class="b3 muted">Isian admin saat unggah data pegawai</span>
        <span class="r-b1s">{{ isian[1] }}</span>
        <span class="b2">{{ isian[2] }}</span>
      </div>
      <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0">
        <legend class="b2s" style="padding: 0; margin-bottom: 8px">Apakah sudah sesuai dengan cara kerja divisi Anda?</legend>
        <label class="r-cek" :class="{ 'r-cek-on': cek === 'sesuai' }">
          <input v-model="cek" type="radio" name="b4e-cek" value="sesuai" @change="galat = ''" /><span class="b2">Sudah sesuai</span>
        </label>
        <label class="r-cek" :class="{ 'r-cek-on': cek === 'koreksi' }">
          <input v-model="cek" type="radio" name="b4e-cek" value="koreksi" @change="galat = ''" /><span class="b2">Perlu dikoreksi</span>
        </label>
      </fieldset>
    </template>

    <fieldset v-if="tampilPilihan" class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0">
      <legend class="b2s" style="padding: 0; margin-bottom: 8px">{{ tahu ? `Pilih yang paling sesuai untuk Divisi ${data.divisi}` : `Sifat kerja Divisi ${data.divisi}` }}</legend>
      <label v-for="o in OPSI" :key="o[0]" class="r-cek" :class="{ 'r-cek-on': sifat === o[0] }">
        <input v-model="sifat" type="radio" name="b4e-sifat" :value="o[0]" @change="galat = ''" />
        <span class="flex flex-col" style="gap: 2px"><span class="b2s">{{ o[1] }}</span><span class="b3 muted">{{ o[2] }}</span></span>
      </label>
    </fieldset>

    <p class="b2 muted r-p0">Diisi sekali saja. Bila dilewati, Anda bisa mengisinya dari Beranda unit{{ data.tutup ? ` sampai ${tanggalPanjang(data.tutup)}` : '' }}.</p>

    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :aria-busy="busy" @click="simpan">
        <i class="ri-check-line" aria-hidden="true"></i>{{ busy ? 'Menyimpan…' : 'Simpan dan lanjut' }}
      </button>
      <button type="button" class="btn btn-ghost r-tap" @click="emit('lewati')">Lewati, isi nanti</button>
    </template>
  </RespFrame>
</template>
