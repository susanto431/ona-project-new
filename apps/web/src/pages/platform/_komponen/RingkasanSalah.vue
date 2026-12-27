<script setup lang="ts">
/**
 * Ringkasan galat di atas formulir (role=alert, tabindex=-1): difokuskan setelah kirim gagal;
 * setiap butir menautkan ke isiannya (fokus pindah ke isian tanpa mengubah alamat halaman).
 */
import { ref } from 'vue';

const props = defineProps<{ message: string; fields: Record<string, string>; labels: Record<string, string>; prefix: string }>();
const box = ref<HTMLElement | null>(null);
function ke(k: string) {
  const el = document.getElementById(`${props.prefix}${k}`);
  el?.focus();
  el?.scrollIntoView({ block: 'center' });
}
defineExpose({ focus: () => box.value?.focus() });
</script>

<template>
  <div ref="box" class="error-summary" role="alert" tabindex="-1">
    <div class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px"></i>{{ message }}</div>
    <ul v-if="Object.keys(fields).length" class="b2 mt-2 pl-6" style="list-style: disc">
      <li v-for="(m, k) in fields" :key="k">
        <a :href="`#${prefix}${k}`" style="color: inherit" @click.prevent="ke(String(k))">{{ labels[k] ? `${labels[k]}: ` : '' }}{{ m }}</a>
      </li>
    </ul>
  </div>
</template>
