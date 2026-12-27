<script setup lang="ts">
/** Modal yang dapat diakses: fokus masuk ke dialog, Esc menutup (kecuali `persistent`), latar menahan klik. */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(defineProps<{ open: boolean; title: string; width?: number; persistent?: boolean }>(), { width: 560, persistent: false });
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
let lastFocus: Element | null = null;

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !props.persistent) emit('close');
}
watch(
  () => props.open,
  async (o) => {
    if (o) {
      lastFocus = document.activeElement;
      document.addEventListener('keydown', onKey);
      await nextTick();
      (box.value?.querySelector('[autofocus], input, select, textarea, button') as HTMLElement | null)?.focus();
    } else {
      document.removeEventListener('keydown', onKey);
      (lastFocus as HTMLElement | null)?.focus?.();
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="backdrop fixed inset-0 flex items-center justify-center p-4" style="z-index: 50" @click.self="!persistent && emit('close')">
      <div ref="box" class="modal w-full flex flex-col" role="dialog" aria-modal="true" :aria-label="title" :style="{ maxWidth: `${width}px` }">
        <div class="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <h2 class="h2">{{ title }}</h2>
          <button v-if="!persistent" type="button" class="btn btn-ghost btn-icon" aria-label="Tutup" style="min-height: 44px; width: 44px" @click="emit('close')">
            <i class="ri-close-line" aria-hidden="true"></i>
          </button>
        </div>
        <div class="px-6 pb-4 flex flex-col gap-4 overflow-y-auto"><slot /></div>
        <div v-if="$slots.actions" class="flex flex-wrap justify-end gap-3 px-6 py-4" style="border-top: 1px solid var(--line-grey)">
          <slot name="actions" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
