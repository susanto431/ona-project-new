<script setup lang="ts">
/** Riwayat perubahan (audit log perusahaan ini, append-only). Tidak memuat isi jawaban. */
import { ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import { get } from '@/lib/api';
import { fmtDateTime, fmtNum } from '@/lib/format';
import PageHero from './_komponen/PageHero.vue';
import { useLoad } from './_komponen/useLoad';

type R = { page: number; pages: number; total: number; items: { id: string; at: string; actor: string; action: string; label: string; detail: string | null; before: string | null }[] };
const page = ref(1);
const { data, loading, error, load } = useLoad(() => get<R>(`/admin/riwayat?page=${page.value}`));
async function go(p: number) {
  page.value = p;
  await load();
  document.getElementById('a7-tabel')?.scrollIntoView({ block: 'start' });
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Pengaturan' }, { label: 'Riwayat perubahan' }]">
    <PageHero id="a7-h" title="Riwayat perubahan" status="Semua perubahan penting di perusahaan ini, terbaru di atas. Catatan tidak bisa diubah atau dihapus, dan tidak memuat isi jawaban responden. Catatan masuk dan keluar tidak ditampilkan. Aktivitas responden (membuka tautan, masuk, persetujuan) juga tidak, agar tidak bisa dipakai menebak siapa yang sudah mengisi." />
    <LoadState :loading="loading" :error="error" :empty="!!data && !data.items.length" empty-text="Belum ada perubahan yang tercatat." @retry="load()">
      <section v-if="data" id="a7-tabel" class="card flex flex-col gap-4" aria-label="Daftar perubahan">
        <div class="table-scroll relative">
          <table class="t">
            <thead>
              <tr>
                <th scope="col" style="width: 170px">Waktu (WIB)</th>
                <th scope="col">Oleh</th>
                <th scope="col">Perubahan</th>
                <th scope="col">Rincian</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="i in data.items" :key="i.id">
                <td class="b3 tnum">{{ fmtDateTime(i.at) }}</td>
                <td class="b2">{{ i.actor }}</td>
                <td class="b2s">{{ i.label }}</td>
                <td class="b3">
                  <div v-if="i.before" class="muted">Sebelumnya: {{ i.before }}</div>
                  <div v-if="i.detail">{{ i.detail }}</div>
                  <span v-if="!i.before && !i.detail" class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="b3 muted tnum">{{ fmtNum(data.total) }} catatan · halaman {{ data.page }} dari {{ data.pages }}</span>
          <div v-if="data.pages > 1" class="flex gap-2">
            <button class="btn btn-ghost btn-sm" type="button" :disabled="data.page <= 1" @click="go(data.page - 1)"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>Lebih baru</button>
            <button class="btn btn-ghost btn-sm" type="button" :disabled="data.page >= data.pages" @click="go(data.page + 1)">Lebih lama<i class="ri-arrow-right-s-line" aria-hidden="true"></i></button>
          </div>
        </div>
      </section>
    </LoadState>
  </AppShell>
</template>
