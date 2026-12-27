<script setup lang="ts">
/** Kotak surat lokal: semua email yang "dikirim" aplikasi saat pengembangan. Tidak ada di produksi. */
import { onMounted, ref } from 'vue';
import { get } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

type Mail = { id: string; to: string; subject: string; text: string; createdAt: string; sentAt: string | null };
const mails = ref<Mail[]>([]);
const open = ref<string | null>(null);
const error = ref('');
async function load() {
  try {
    mails.value = await get<Mail[]>('/dev/outbox');
    error.value = '';
  } catch (e) {
    error.value = (e as Error).message;
  }
}
onMounted(load);
/** Escape HTML DULU, lalu jadikan URL tautan; URL tidak boleh memuat kutip/kurung sudut agar tidak keluar dari atribut href. */
const escHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const linkify = (t: string) => escHtml(t).replace(/https?:\/\/(?:[^\s"'<>&]|&amp;)+/g, (u) => `<a class="link" href="${u}">${u}</a>`);
</script>

<template>
  <main class="mx-auto p-6 flex flex-col gap-4" style="max-width: 960px">
    <div class="flex items-center justify-between gap-3">
      <h1 class="h1">Kotak surat lokal</h1>
      <button class="btn btn-secondary" type="button" @click="load"><i class="ri-refresh-line" aria-hidden="true"></i>Muat ulang</button>
    </div>
    <p class="b2 muted m-0">Email dari aplikasi di komputer ini tidak benar-benar dikirim. Semua tercatat di sini.</p>
    <div v-if="error" class="error-summary b2">{{ error }}</div>
    <div v-for="m in mails" :key="m.id" class="card flex flex-col gap-2">
      <button type="button" class="flex justify-between gap-3 text-left" style="background: none; border: 0; cursor: pointer; padding: 0" @click="open = open === m.id ? null : m.id">
        <span><span class="b2s">{{ m.subject }}</span><br /><span class="b3 muted">Ke {{ m.to }}</span></span>
        <span class="b3 muted tnum">{{ fmtDateTime(m.createdAt) }}</span>
      </button>
      <pre v-if="open === m.id" class="b2 m-0" style="white-space: pre-wrap; font-family: inherit" v-html="linkify(m.text)"></pre>
    </div>
    <div v-if="!mails.length && !error" class="card b2 muted">Belum ada email.</div>
  </main>
</template>
