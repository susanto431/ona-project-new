<script setup lang="ts">
import { useToast } from '@/stores/toast';
const toast = useToast();
</script>

<template>
  <RouterView />
  <div v-if="toast.text" class="toast" role="status" aria-live="polite">{{ toast.text }}</div>
</template>
