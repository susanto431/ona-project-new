<script setup lang="ts">
/** Ringkasan error di atas formulir (UI UX Pro Max: ringkasan di atas + error per field). */
defineProps<{ message?: string; fields?: Record<string, string>; labels?: Record<string, string> }>();
</script>

<template>
  <div v-if="message || (fields && Object.keys(fields).length)" class="error-summary" role="alert" tabindex="-1">
    <div class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px"></i>{{ message || 'Periksa isian yang ditandai.' }}</div>
    <ul v-if="fields && Object.keys(fields).length" class="b2 mt-2 pl-6" style="list-style: disc">
      <li v-for="(m, k) in fields" :key="k"><a :href="`#f-${k}`" style="color: inherit">{{ labels?.[k] ? `${labels[k]}: ` : '' }}{{ m }}</a></li>
    </ul>
  </div>
</template>
