<script setup lang="ts">
import { useToast } from '@/stores/toast';
import VerifikasiUlang from '@/components/ui/VerifikasiUlang.vue';
const toast = useToast();
</script>

<template>
  <RouterView />
  <!-- G2 · US-69: dialog kode email bersama (dibuka otomatis oleh lib/api.ts) -->
  <VerifikasiUlang />
  <div v-if="toast.text" class="toast" role="status" aria-live="polite">{{ toast.text }}</div>
</template>
