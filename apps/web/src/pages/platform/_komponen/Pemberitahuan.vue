<script setup lang="ts">
/**
 * Satu wilayah pemberitahuan yang SELALU ada di DOM (role=status), supaya pembaca layar mengumumkan setiap pesan baru.
 * Email gagal terkirim → tombol "Salin tautan undangan" (tautan hanya ada di memori halaman, tidak disimpan server).
 */
import { ref, watch } from 'vue';
import type { Pemberitahuan } from './undangan';

const props = defineProps<{ value: Pemberitahuan | null }>();
const emit = defineEmits<{ close: [] }>();
const tersalin = ref(false);
const gagalSalin = ref(false);
watch(
  () => props.value,
  () => {
    tersalin.value = false;
    gagalSalin.value = false;
  },
);

async function salin() {
  if (!props.value?.tautan) return;
  try {
    await navigator.clipboard.writeText(props.value.tautan);
    tersalin.value = true;
  } catch {
    gagalSalin.value = true;
  }
}
</script>

<template>
  <div role="status" aria-live="polite" aria-atomic="false" class="p-pemberitahuan">
    <div
      v-if="value"
      class="section flex flex-wrap items-start gap-3"
      :style="
        value.kind === 'warn'
          ? { background: 'var(--status-warn-bg)', borderColor: 'var(--status-warn-line)' }
          : { background: 'var(--status-good-bg)', borderColor: 'var(--status-good-line)' }
      "
    >
      <i
        :class="value.kind === 'warn' ? 'ri-mail-close-line' : 'ri-checkbox-circle-line'"
        aria-hidden="true"
        :style="{ fontSize: '20px', lineHeight: '24px', flex: 'none', color: value.kind === 'warn' ? 'var(--status-warn-text)' : 'var(--status-good-text)' }"
      ></i>
      <div class="flex flex-col gap-2" style="flex: 1 1 320px; min-width: 0">
        <span class="b2">{{ value.text }}</span>
        <div v-if="value.tautan" class="flex flex-wrap items-center gap-3">
          <button class="btn btn-secondary p-btn" type="button" @click="salin">
            <i :class="tersalin ? 'ri-check-line' : 'ri-file-copy-line'" aria-hidden="true"></i>{{ tersalin ? 'Tautan tersalin' : 'Salin tautan undangan' }}
          </button>
          <span v-if="tersalin" class="b3 muted">Tautan tersalin. Tempel di email atau WhatsApp Anda.</span>
        </div>
        <div v-if="value.tautan && gagalSalin" class="flex flex-col gap-1">
          <label class="label" for="p-tautan">Salin tautan ini secara manual</label>
          <input id="p-tautan" class="field" type="text" readonly :value="value.tautan" @focus="($event.target as HTMLInputElement).select()" />
        </div>
      </div>
      <button class="btn btn-ghost btn-icon p-tutup" type="button" aria-label="Tutup pemberitahuan" @click="emit('close')">
        <i class="ri-close-line" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
