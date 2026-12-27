<script setup lang="ts">
/** Lembar bawah (bottom sheet) yang dapat diakses: fokus masuk, Esc menutup (kecuali persistent). Di laptop tampil di tengah. */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import './responden.css';

const props = withDefaults(defineProps<{ open: boolean; title: string; persistent?: boolean; plain?: boolean }>(), { persistent: false, plain: false });
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
const uid = `lembar-${Math.random().toString(36).slice(2, 8)}`;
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
      (box.value?.querySelector('[autofocus], button, input, a') as HTMLElement | null)?.focus();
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
    <template v-if="open">
      <div class="r-backdrop" @click="!persistent && emit('close')"></div>
      <div ref="box" role="dialog" aria-modal="true" :aria-labelledby="uid" class="r-lembar" :class="{ 'r-lembar-polos': plain }">
        <template v-if="plain">
          <h2 :id="uid" class="h2">{{ title }}</h2>
          <slot />
        </template>
        <template v-else>
          <div class="r-lembar-kepala">
            <h2 :id="uid" class="h3 tnum">{{ title }}</h2>
            <button type="button" class="btn btn-ghost btn-icon r-tap" style="width: 44px" aria-label="Tutup" @click="emit('close')">
              <i class="ri-close-line" aria-hidden="true"></i>
            </button>
          </div>
          <div class="r-lembar-isi"><slot /></div>
          <div v-if="$slots.kaki" class="r-lembar-kaki"><slot name="kaki" /></div>
        </template>
      </div>
    </template>
  </Teleport>
</template>
