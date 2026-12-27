<script setup lang="ts">
/** Grafik batang progres harian (C1 & C5). Akhir pekan memakai warna lembut, garis putus = ambang. */
import { computed } from 'vue';
import { angka1, labelHari } from './tipe';

const props = defineProps<{
  items: { hari: string; persen: number; akhirPekan: boolean; sorot?: boolean }[];
  ambang: number;
  ambangLabel: string;
  keterangan: string;
}>();
const items = computed(() => props.items.map((i) => ({ ...i, label: labelHari(i.hari), teks: `${angka1(i.persen)}%` })));
</script>

<template>
  <div role="img" :aria-label="keterangan" class="relative" style="padding-top: 8px">
    <div aria-hidden="true" class="b3 muted tnum axis">
      <span style="transform: translateY(-50%)">100%</span><span>50%</span><span style="transform: translateY(50%)">0%</span>
    </div>
    <div class="bars" aria-hidden="true">
      <div class="ambang-garis" :style="{ bottom: `${ambang}%` }"></div>
      <span class="b3s ambang-label" :style="{ bottom: `${ambang}%` }">{{ ambangLabel }}</span>
      <div v-for="i in items" :key="i.hari" class="bar-col">
        <div class="bar-v" :class="{ lembut: i.akhirPekan }" :style="{ height: `${Math.max(0, Math.min(100, i.persen))}%` }">
          <span class="b3s" :class="{ dalam: i.persen >= 15 }">{{ i.teks }}</span>
        </div>
      </div>
    </div>
    <div aria-hidden="true" class="flex" style="gap: 12px; margin-left: 40px; padding-top: 8px">
      <span v-for="i in items" :key="i.hari" :class="i.sorot ? 'b3s' : 'b3 muted'" style="flex: 1 1 0; text-align: center">{{ i.label }}</span>
    </div>
  </div>
</template>

<style scoped>
.axis { position: absolute; left: 0; top: 8px; height: 180px; width: 36px; display: flex; flex-direction: column; justify-content: space-between; text-align: right; }
.bars { position: relative; height: 180px; display: flex; align-items: flex-end; gap: 12px; margin-left: 40px; border-bottom: 1px solid var(--line-grey); }
.bar-col { flex: 1 1 0; height: 100%; display: flex; align-items: flex-end; justify-content: center; }
.bar-v { position: relative; width: 100%; max-width: 56px; background: var(--bg-primary); border-radius: 4px 4px 0 0; }
.bar-v.lembut { background: var(--action-soft-line); }
.bar-v > span { position: absolute; top: -20px; left: 50%; transform: translateX(-50%); white-space: nowrap; color: var(--text-black); font-variant-numeric: tabular-nums; }
.bar-v > span.dalam { top: 4px; }
.ambang-garis { position: absolute; left: 0; right: 0; border-top: 2px dashed var(--status-warn-text); z-index: 1; }
.ambang-label { position: absolute; left: 0; margin-bottom: 4px; padding: 0 4px; background: var(--bg-light); color: var(--status-warn-text); z-index: 1; }
</style>
