<script setup lang="ts">
/**
 * Modal yang dapat diakses: fokus masuk ke dialog, Esc menutup (kecuali `persistent`), latar menahan klik.
 * Opsi tambahan (dipakai layar admin platform D1/D2):
 * - `trap`: fokus terkunci di dalam dialog dan latar aplikasi `inert`.
 * - `dirty`: formulir sudah diketik → klik latar tidak menutup; Esc/Tutup menanyakan "Buang isian?".
 * - `alert` + `describedby`: dialog konfirmasi (role="alertdialog"); `initialFocus` = selektor elemen fokus awal (mis. tombol Batal).
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    width?: number;
    persistent?: boolean;
    trap?: boolean;
    dirty?: boolean;
    alert?: boolean;
    describedby?: string;
    initialFocus?: string;
  }>(),
  { width: 560, persistent: false, trap: false, dirty: false, alert: false },
);
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLElement | null>(null);
let lastFocus: Element | null = null;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Minta tutup: formulir yang sudah diketik ditanyakan dulu. */
function requestClose() {
  if (props.persistent) return;
  if (props.dirty && !window.confirm('Buang isian? Isian yang sudah diketik tidak disimpan.')) return;
  emit('close');
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    requestClose();
    return;
  }
  if (props.trap && e.key === 'Tab' && box.value) {
    const els = [...box.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!els.length) return;
    const first = els[0];
    const last = els[els.length - 1];
    if (e.shiftKey && (document.activeElement === first || !box.value.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !box.value.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  }
}
function setInert(on: boolean) {
  if (!props.trap) return;
  const app = document.getElementById('app');
  if (!app) return;
  if (on) app.setAttribute('inert', '');
  else app.removeAttribute('inert');
}
watch(
  () => props.open,
  async (o) => {
    if (o) {
      lastFocus = document.activeElement;
      document.addEventListener('keydown', onKey);
      setInert(true);
      await nextTick();
      const awal = props.initialFocus ? box.value?.querySelector<HTMLElement>(props.initialFocus) : null;
      (awal ?? (box.value?.querySelector('[autofocus], input, select, textarea, button') as HTMLElement | null))?.focus();
    } else {
      document.removeEventListener('keydown', onKey);
      setInert(false);
      await nextTick();
      (lastFocus as HTMLElement | null)?.focus?.();
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey);
  if (props.open) setInert(false);
});
defineExpose({ requestClose });
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="backdrop fixed inset-0 flex items-center justify-center p-4" style="z-index: 50" @click.self="!persistent && !dirty && emit('close')">
      <div
        ref="box"
        class="modal w-full flex flex-col"
        :role="alert ? 'alertdialog' : 'dialog'"
        aria-modal="true"
        :aria-label="title"
        :aria-describedby="describedby"
        :style="{ maxWidth: `${width}px` }"
      >
        <div class="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <h2 class="h2">{{ title }}</h2>
          <button v-if="!persistent" type="button" class="btn btn-ghost btn-icon" aria-label="Tutup" style="min-height: 44px; width: 44px; flex: none" @click="requestClose">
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
