<script setup lang="ts">
/**
 * State khusus layar analisis (E1, E2): pengumpulan belum ditutup, analisis belum dijalankan, sedang berjalan, gagal dihitung.
 * Teks mengikuti papan MVP-E1/E2.
 */
import { waktuLengkap } from './format';

const props = defineProps<{
  keadaan: 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung';
  layar: 'ruang' | 'uji';
  tutup?: string | null;
  busy?: boolean;
}>();
const emit = defineEmits<{ jalankan: [] }>();
</script>

<template>
  <section v-if="props.keadaan === 'belum_ditutup'" class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="keadaan-judul">
    <h2 id="keadaan-judul" class="h2 flex items-center gap-2"><i class="ri-time-line" aria-hidden="true" style="font-size: 24px"></i>{{ props.layar === 'uji' ? 'Uji belum dijalankan' : 'Ruang analisis belum terbuka' }}</h2>
    <p v-if="props.layar === 'uji'" class="b2 m-0">Pengumpulan belum ditutup. Sebelas uji berjalan otomatis setelah ditutup {{ waktuLengkap(props.tutup) }}.</p>
    <p v-else class="b2 m-0">Ruang analisis terbuka otomatis setelah pengumpulan ditutup {{ waktuLengkap(props.tutup) }}. Anda menerima email saat uji otomatis selesai.</p>
    <RouterLink to="/admin/pemantauan" class="btn btn-secondary" style="min-height: 44px"><i class="ri-bar-chart-box-line" aria-hidden="true"></i>Pantau pengisian</RouterLink>
  </section>

  <section v-else-if="props.keadaan === 'berjalan'" class="card flex flex-col items-start gap-3" style="padding: 24px" aria-live="polite" aria-busy="true">
    <h2 class="h2 flex items-center gap-2"><i class="ri-loader-4-line" aria-hidden="true" style="font-size: 24px"></i>{{ props.layar === 'uji' ? 'Uji sedang berjalan' : 'Uji otomatis sedang berjalan' }}</h2>
    <p v-if="props.layar === 'uji'" class="b2 m-0">Hasil muncul otomatis; Anda juga menerima email.</p>
    <p v-else class="b2 m-0">Sebelas uji kualitas dan perhitungan metrik jaringan sedang dijalankan. Langkah analisis terbuka setelah selesai; Anda menerima email.</p>
  </section>

  <section v-else class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="keadaan-judul">
    <h2 id="keadaan-judul" class="h2 flex items-center gap-2">
      <i :class="props.keadaan === 'gagal_hitung' ? 'ri-error-warning-line' : 'ri-play-circle-line'" aria-hidden="true" style="font-size: 24px"></i>
      {{ props.keadaan === 'gagal_hitung' ? 'Analisis belum berhasil dijalankan' : 'Analisis belum dijalankan' }}
    </h2>
    <p class="b2 m-0">
      {{
        props.keadaan === 'gagal_hitung'
          ? 'Hitungan terakhir terhenti. Data dan draf Anda aman; jalankan lagi.'
          : `Pengumpulan sudah ditutup ${waktuLengkap(props.tutup)}. Jalankan sebelas uji kualitas dan perhitungan metrik jaringan untuk membuka langkah analisis.`
      }}
    </p>
    <button type="button" class="btn btn-primary" style="min-height: 44px" @click="emit('jalankan')">
      <i class="ri-play-line" aria-hidden="true"></i>{{ props.busy ? 'Menjalankan…' : 'Jalankan analisis' }}
    </button>
  </section>
</template>
