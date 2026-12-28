<script setup lang="ts">
/**
 * B5 · kerangka laptop (≥ 1024 px) untuk semua jenis pertanyaan: kepala (nama survei, perusahaan · nama, status simpan,
 * Data saya, Keluar dari perangkat ini), menu pertanyaan di kiri, kartu pertanyaan di tengah (slot default),
 * kolom kanan opsional (slot "kanan"). Dipakai Pertanyaan.vue (pilih rekan) dan PertanyaanLain.vue (Ya/Tidak, divisi, teks).
 */
import { computed } from 'vue';
import LogoCapture from '@/components/LogoCapture.vue';
import { tanggalPanjang } from './fmt';
import { answeredCount, terlihat, totalWajib, type Saya } from './saya';
import './responden.css';

const props = defineProps<{
  saya: Saya;
  no: number;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  saveText: string;
  saveMsg: string;
  /** Label status tiap butir di menu (butir yang sedang dibuka memakai status di layar). */
  statusOf: (i: Saya['items'][number]) => { text: string; pill: string };
}>();
const emit = defineEmits<{ keluar: []; pilih: [no: number]; ulang: [] }>();

const tampil = computed(() => terlihat(props.saya));
const sudah = computed(() => answeredCount(props.saya));
const wajib = computed(() => totalWajib(props.saya));
</script>

<template>
  <div class="r-desk">
    <header style="background: var(--bg-light); border-bottom: 1px solid var(--line-grey)">
      <div class="flex flex-wrap items-center justify-between gap-3" style="max-width: 1680px; margin: 0 auto; padding: 12px 24px">
        <div class="flex items-center gap-3">
          <LogoCapture :size="32" />
          <div>
            <div class="b2s">{{ saya.wave.name }}</div>
            <div class="b3 muted">{{ saya.companyName }} · {{ saya.fullName }}</div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <!-- Wadah status selalu ada agar pembaca layar mengumumkan perubahan "Menyimpan…" → "Tersimpan". -->
          <span
            class="b3s flex items-center gap-1"
            role="status"
            :style="{ color: saveState === 'error' ? 'var(--status-alert-text)' : saveState === 'saving' ? 'var(--text-black-secondary)' : 'var(--status-good-text)' }"
          >
            <template v-if="saveText">
              <i :class="saveState === 'error' ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'" aria-hidden="true" style="font-size: 16px"></i>{{ saveText }}
            </template>
          </span>
          <RouterLink to="/isi/data-saya" class="btn btn-ghost btn-sm" style="min-height: 40px">Data saya</RouterLink>
          <button type="button" class="btn btn-secondary btn-sm" style="min-height: 40px" @click="emit('keluar')">
            <i class="ri-logout-box-r-line" aria-hidden="true"></i>Keluar dari perangkat ini
          </button>
        </div>
      </div>
    </header>

    <main id="konten" class="flex flex-col gap-4" style="max-width: 1680px; margin: 0 auto; padding: 24px">
      <div
        v-if="saveState === 'error'"
        role="alert"
        class="flex flex-wrap items-center gap-3"
        style="position: sticky; top: 0; z-index: 2; padding: 12px 16px; border-radius: 8px; background: var(--status-alert-bg); border: 1px solid var(--status-alert-line)"
      >
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>
        <p class="b2" style="margin: 0; flex: 1; min-width: 240px; color: var(--status-alert-text)">{{ saveMsg }}</p>
        <button type="button" class="btn btn-secondary btn-sm" style="min-height: 40px" @click="emit('ulang')"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
      </div>

      <div class="flex flex-wrap items-start" style="gap: 24px">
        <!-- Kiri: daftar pertanyaan -->
        <nav aria-label="Daftar pertanyaan" class="card flex flex-col gap-4" style="flex: 1 1 260px; max-width: 100%">
          <div class="flex flex-col gap-2">
            <span class="b2s tnum">{{ sudah }} dari {{ wajib }} pertanyaan wajib sudah dijawab</span>
            <div class="bar" role="progressbar" aria-label="Pertanyaan wajib yang sudah dijawab" aria-valuemin="0" :aria-valuemax="wajib" :aria-valuenow="sudah">
              <span :style="{ width: `${wajib ? Math.round((sudah / wajib) * 100) : 0}%` }"></span>
            </div>
          </div>
          <ol class="flex flex-col gap-1" style="list-style: none; margin: 0; padding: 0">
            <li v-for="(i, k) in tampil" :key="i.code">
              <button type="button" :class="['r-q', i.no === no ? 'r-q-on' : '']" :aria-current="i.no === no ? 'step' : undefined" @click="emit('pilih', i.no)">
                <span class="r-no">{{ k + 1 }}</span>
                <span class="b2" style="flex: 1; min-width: 0">{{ i.networkLabel }}</span>
                <span :class="statusOf(i).pill">{{ statusOf(i).text }}</span>
              </button>
            </li>
          </ol>
          <p v-if="saya.wave.endsAt" class="b3 muted flex items-center gap-1" style="margin: 0">
            <i class="ri-calendar-line" aria-hidden="true" style="font-size: 16px"></i>Isi sampai {{ tanggalPanjang(saya.wave.endsAt) }}
          </p>
        </nav>

        <slot />

        <slot name="kanan">
          <aside aria-label="Privasi" class="flex flex-col gap-4" style="flex: 1 1 300px; max-width: 100%">
            <div class="section flex flex-col gap-2" style="padding: 16px">
              <h2 class="b2s flex items-center gap-2" style="margin: 0"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Siapa yang melihat jawaban Anda</h2>
              <p class="b3" style="margin: 0">{{ saya.privacy }}</p>
            </div>
          </aside>
        </slot>
      </div>
    </main>
  </div>
</template>
