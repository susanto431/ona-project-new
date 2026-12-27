<script setup lang="ts">
/** Isian teks berlabel: galat (di atas teks bantuan) dan bantuan dihubungkan lewat aria-describedby; aria-invalid saat salah. */
import { computed } from 'vue';

const props = defineProps<{ id: string; label: string; error?: string; help?: string; type?: string; autocomplete?: string; placeholder?: string; maxlength?: number }>();
const model = defineModel<string>({ required: true });
const desc = computed(() => [props.error ? `${props.id}-e` : '', props.help ? `${props.id}-h` : ''].filter(Boolean).join(' ') || undefined);
</script>

<template>
  <div>
    <label class="label" :for="id">{{ label }}</label>
    <input
      :id="id"
      v-model="model"
      class="field"
      :class="{ 'field-error': !!error }"
      :type="type ?? 'text'"
      :autocomplete="autocomplete ?? 'off'"
      :placeholder="placeholder"
      :maxlength="maxlength ?? 200"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="desc"
    />
    <div v-if="error" :id="`${id}-e`" class="error-text">{{ error }}</div>
    <div v-if="help" :id="`${id}-h`" class="help">{{ help }}</div>
  </div>
</template>
