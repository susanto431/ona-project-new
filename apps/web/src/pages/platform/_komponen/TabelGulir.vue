<script setup lang="ts">
/**
 * Wilayah gulir tabel: role=region + tabindex=0 (bisa digulir dengan papan ketik), bayangan tepi saat masih ada isi
 * di kiri/kanan. Di bawah 640 px setiap baris tampil sebagai kartu (lihat .p-tabel di bawah).
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';

defineProps<{ labelledby: string }>();
const el = ref<HTMLElement | null>(null);
const kiri = ref(false);
const kanan = ref(false);
function ukur() {
  const e = el.value;
  if (!e) return;
  kiri.value = e.scrollLeft > 1;
  kanan.value = e.scrollLeft + e.clientWidth < e.scrollWidth - 1;
}
let ro: ResizeObserver | null = null;
onMounted(() => {
  ukur();
  ro = new ResizeObserver(ukur);
  if (el.value) {
    ro.observe(el.value);
    if (el.value.firstElementChild) ro.observe(el.value.firstElementChild);
  }
});
onBeforeUnmount(() => ro?.disconnect());
</script>

<template>
  <div class="p-gulir-wrap" :class="{ 'p-bayang-kiri': kiri, 'p-bayang-kanan': kanan }">
    <div ref="el" class="p-gulir" role="region" tabindex="0" :aria-labelledby="labelledby" @scroll.passive="ukur"><slot /></div>
  </div>
</template>

<style>
.p-gulir-wrap { position: relative; }
.p-gulir { overflow-x: auto; border-radius: var(--radius-cards); }
.p-gulir:focus-visible { outline: 2px solid var(--action); outline-offset: 2px; }
.p-gulir-wrap::before,
.p-gulir-wrap::after { content: ''; position: absolute; top: 0; bottom: 0; width: 16px; pointer-events: none; opacity: 0; transition: opacity 0.15s; z-index: 1; }
.p-gulir-wrap::before { left: 0; background: linear-gradient(to right, rgba(16, 24, 40, 0.14), transparent); border-radius: var(--radius-cards) 0 0 var(--radius-cards); }
.p-gulir-wrap::after { right: 0; background: linear-gradient(to left, rgba(16, 24, 40, 0.14), transparent); border-radius: 0 var(--radius-cards) var(--radius-cards) 0; }
.p-bayang-kiri::before,
.p-bayang-kanan::after { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .p-gulir-wrap::before, .p-gulir-wrap::after { transition: none; } }

/* Wilayah pemberitahuan selalu ada di DOM; saat kosong tidak menambah jarak antarbagian (gap-6 = 24 px). */
.p-pemberitahuan:empty { margin-top: -24px; }

/* Tombol baris & dialog: area sentuh minimal 44 px. */
.p-aksi { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.p-btn, .p-aksi .btn { min-height: 44px; }
.p-tutup { min-height: 44px; width: 44px; flex: none; }

/* Di bawah 640 px: baris jadi kartu (nama → status → info lain → aksi). */
@media (max-width: 639.98px) {
  .p-tabel { min-width: 0 !important; border: 0 !important; }
  .p-tabel thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .p-tabel, .p-tabel tbody { display: block; }
  .p-tabel tr { display: flex; flex-direction: column; gap: 8px; padding: 16px; border: 1px solid var(--line-grey); border-radius: var(--radius-cards); margin-bottom: 12px; }
  .p-tabel tbody tr:hover td { background: transparent; }
  .p-tabel td { display: block; padding: 0 !important; border: 0 !important; order: 2; }
  .p-tabel td[data-label]::before { content: attr(data-label); display: block; font-size: 12px; line-height: 16px; color: var(--text-black-secondary); margin-bottom: 2px; }
  .p-tabel td.k-nama { order: 0; }
  .p-tabel td.k-status { order: 1; }
  .p-tabel td.k-aksi { order: 3; padding-top: 4px !important; }
  .p-gulir-wrap::before, .p-gulir-wrap::after { display: none; }
}
</style>
