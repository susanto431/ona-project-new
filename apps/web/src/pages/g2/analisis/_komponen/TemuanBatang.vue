<script setup lang="ts">
/**
 * E5 bagian 1 "Apa yang terlihat": batang nilai temuan vs pembanding, juga dibaca sebagai tabel (papan MVP-E5, US-70).
 * Batang hanya HTML/CSS dan disembunyikan dari pembaca layar; angka dibaca dari sel tabel dan caption.
 * Warna batang netral (nilai = aksi, pembanding = abu-abu), bukan warna kategori.
 */
export type BatangTemuan = { label: string; nilai: string; pembanding: string; pembandingPendek: string; lebarNilai: number; lebarPembanding: number };

const props = defineProps<{ batang: BatangTemuan[]; legenda: string; aria: string; adaMedian: boolean }>();
const lebar = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="table-scroll" style="position: relative">
      <table class="t">
        <caption class="sr-only">{{ props.aria }}</caption>
        <thead>
          <tr>
            <th scope="col">Ukuran</th>
            <th scope="col">Nilai</th>
            <th scope="col">Pembanding</th>
            <th scope="col"><span aria-hidden="true">Gambar batang</span><span class="sr-only">Gambar batang, sama dengan kolom Nilai dan Pembanding</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="b in props.batang" :key="b.label">
            <th scope="row" class="b2" style="font-weight: inherit">{{ b.label }}</th>
            <td class="b2s tnum">{{ b.nilai }}</td>
            <td class="b2 tnum">{{ b.pembanding }}</td>
            <td style="min-width: 200px">
              <div class="flex flex-col gap-1" aria-hidden="true">
                <div class="flex items-center gap-2">
                  <div class="trek"><div class="isi" :style="{ width: lebar(b.lebarNilai), background: 'var(--action)' }"></div></div>
                  <span class="b3s tnum">{{ b.nilai }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <div class="trek"><div class="isi" :style="{ width: lebar(b.lebarPembanding), background: 'var(--color-monochrome-400)' }"></div></div>
                  <span class="b3 tnum muted">{{ b.pembandingPendek }}</span>
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="flex flex-wrap items-center gap-4 b3" aria-hidden="true">
      <span class="inline-flex items-center gap-2"><span class="kotak" style="background: var(--action)"></span>Nilai temuan</span>
      <span class="inline-flex items-center gap-2"><span class="kotak" style="background: var(--color-monochrome-400)"></span>{{ props.legenda }}</span>
    </div>
    <p v-if="props.adaMedian" class="b3 muted m-0">{{ props.legenda }} = nilai tengah: separuh divisi di atasnya, separuh di bawahnya.</p>
  </div>
</template>

<style scoped>
.trek {
  flex: 1 1 auto;
  height: 10px;
  border-radius: 5px;
  background: var(--bg-light-secondary);
  overflow: hidden;
  min-width: 80px;
}
.isi {
  height: 100%;
  border-radius: 5px;
}
.kotak {
  width: 12px;
  height: 12px;
  border-radius: 2px;
  display: inline-block;
}
</style>
