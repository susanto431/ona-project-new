<script setup lang="ts">
/**
 * MVP-E9 · Laporan (manajemen, HR manager, kepala divisi). Dipakai di /hasil/laporan dan /unit/laporan.
 * GET /hasil/laporan: isi dokumen yang sama dengan PDF (server memilih versi sesuai peran dari sesi).
 * POST /hasil/laporan/pdf: PDF dibuat di server per unduhan, dengan watermark nama pengunduh; tercatat di riwayat.
 * Pembaca di layar = pratinjau tanpa watermark. State: memuat, gagal, belum terbit (US-50), versi ditarik (409 saat unduh).
 */
import { computed, ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { IKON_KATEGORI, PILL_KATEGORI, tglLengkap, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';
import VersiDitarik from './_komponen/VersiDitarik.vue';
import { persenTampil } from './_komponen/format';
import type { Bagian, Laporan } from './_komponen/tipe';

const toast = useToast();
const qc = useQueryClient();
const sekarang = new Date();
const q = useQuery({ queryKey: ['hasil', 'laporan'], queryFn: () => get<Laporan>('/hasil/laporan') });
const d = computed(() => q.data.value);
const divisi = computed(() => d.value?.varian === 'divisi');
const namaDiv = computed(() => d.value?.divisi?.nama ?? '');
const judul = computed(() => (divisi.value ? `Laporan Divisi ${namaDiv.value}` : 'Laporan hasil survei'));
const crumb = computed(() => (divisi.value ? 'Laporan divisi' : 'Laporan'));
const N = computed(() => d.value?.halaman ?? 0);
const bagian = computed<Bagian[]>(() => d.value?.dokumen?.bagian ?? []);

const chip = computed(() => {
  const x = d.value;
  if (!x) return null;
  if (x.keadaan === 'terbit' && x.versi) return { cls: 'pill-brand', ikon: 'ri-git-commit-line', teks: `Versi ${x.versi.versi} · terbit ${tglLengkap(x.versi.terbitPada)}` };
  if (x.keadaan === 'ditarik' && x.ditarik) return { cls: 'pill-neutral', ikon: 'ri-arrow-go-back-line', teks: `Versi ${x.ditarik.versi} · ditarik ${tglLengkap(x.ditarik.ditarikPada)}` };
  return { cls: 'pill-neutral', ikon: 'ri-time-line', teks: 'Belum ada versi terbit' };
});
const subjudul = computed(() => {
  const x = d.value;
  if (!x) return '';
  if (x.keadaan !== 'terbit') return `Keadaan ${waktuLengkap(sekarang)}`;
  return divisi.value ? `Versi kepala divisi · ${N.value} halaman · hanya Divisi ${namaDiv.value}, tanpa nama` : `Versi manajemen · ${N.value} halaman · seluruh perusahaan, tanpa nama`;
});
const banner = computed(() => {
  const p = d.value?.peran;
  return {
    judul: divisi.value ? 'Unduh laporan divisi untuk rapat tim' : p === 'hr_manager' ? 'Unduh laporan lengkap sebagai bahan program pengembangan pegawai' : 'Unduh laporan lengkap untuk rapat pimpinan',
    teks: divisi.value
      ? `Isi mengikuti hak akses Anda: hanya Divisi ${namaDiv.value}, tanpa nama, dengan pembanding median (nilai tengah) semua divisi.`
      : 'Isi mengikuti hak akses Anda: seluruh perusahaan dan per divisi, agregat tanpa nama.',
  };
});
const privasi = computed(() => {
  const p = d.value?.peran;
  if (p === 'hr_manager')
    return {
      judul: 'Laporan ini tidak memuat nama pegawai.',
      teks: 'Isinya sama dengan versi manajemen: agregat seluruh perusahaan dan per divisi. Data dengan identitas peserta yang menyetujui hanya dibuka lewat menu Data dengan identitas peserta, tidak ikut di PDF ini.',
    };
  if (p === 'unit_head')
    return {
      judul: `Laporan divisi hanya memuat Divisi ${namaDiv.value}, tanpa nama.`,
      teks: 'Nama dan angka divisi lain tidak dicetak; pembanding hanya median semua divisi. Jawaban per orang tidak dibuka untuk kepala divisi.',
    };
  return {
    judul: 'Laporan manajemen tidak memuat nama pegawai.',
    teks: 'Laporan untuk manajemen dan kepala divisi tidak memuat nama. Divisi dengan kurang dari 5 orang digabung. Data dengan identitas peserta hanya untuk tim analis dan HR manager (peserta yang menyetujui), dan tidak ikut di PDF ini.',
  };
});
const belumResp = computed(() => {
  const r = d.value?.belum?.respons;
  if (!r) return '';
  return divisi.value
    ? `Tingkat respons akhir Divisi ${namaDiv.value}: ${persenTampil(r.persen, true)} (${r.selesai} dari ${r.diundang}) · Baik mulai 80%.`
    : `Tingkat respons akhir: ${persenTampil(r.persen)} (${r.selesai} dari ${r.diundang}) · batas ${r.batas}%.`;
});

// ---- Daftar isi
const hlm = (b: Bagian) => (!b.halaman ? '' : b.halaman[0] === b.halaman[1] ? `hlm. ${b.halaman[0]}` : `hlm. ${b.halaman[0]}–${b.halaman[1]}`);
function ke(id: string) {
  document.getElementById(`bag-${id}`)?.scrollIntoView({ block: 'start' });
}
const terbitPendek = computed(() => (d.value?.versi?.terbitPada ? tglLengkap(d.value.versi.terbitPada).replace(/^[A-Za-z]+, /, '') : ''));

// ---- Unduh
const modal = ref(false);
const mengunduh = ref(false);
async function unduh() {
  if (mengunduh.value) return;
  mengunduh.value = true;
  try {
    const res = await fetch('/api/hasil/laporan/pdf', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, String(body.code ?? res.status), typeof body.message === 'string' ? body.message : 'Laporan belum bisa diunduh. Coba lagi.');
    }
    const blob = await res.blob();
    const nama = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'Laporan.pdf';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nama;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    modal.value = false;
    toast.show(`Laporan diunduh · tercatat di riwayat. ${judul.value}, ${N.value} halaman, dengan watermark nama Anda.`, 8000);
    await qc.invalidateQueries({ queryKey: ['hasil'] });
  } catch (e) {
    modal.value = false;
    if (e instanceof ApiError && e.status === 409) {
      toast.show(e.message, 8000);
      await qc.invalidateQueries({ queryKey: ['hasil'] });
    } else toast.show(e instanceof ApiError ? e.message : 'Laporan belum bisa diunduh. Periksa koneksi, lalu coba lagi.');
  } finally {
    mengunduh.value = false;
  }
}
const kakiContoh = computed(() => (d.value?.versi ? `Versi ${d.value.versi.versi} · terbit ${terbitPendek.value} · halaman 1 dari ${N.value}` : ''));
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: crumb }]">
    <div v-if="q.isPending.value" class="flex flex-col gap-4" aria-busy="true">
      <span class="sr-only" role="status">Memuat laporan</span>
      <div class="skeleton" style="height: 120px"></div>
      <div class="flex gap-6"><div class="skeleton" style="height: 360px; flex: 0 0 240px"></div><div class="skeleton" style="height: 360px; flex: 1"></div></div>
    </div>

    <section v-else-if="q.isError.value || !d" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h3 flex items-center gap-2"><i class="ri-error-warning-line" style="font-size: 24px; color: var(--status-alert-text)" aria-hidden="true"></i>Laporan belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi. PDF yang pernah Anda unduh tetap bisa dibuka dari perangkat Anda.</p>
      <button class="btn btn-secondary" style="min-height: 44px" type="button" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else class="flex flex-col gap-6">
      <div class="flex flex-col gap-2">
        <h1 class="h1">{{ judul }}</h1>
        <div class="flex flex-wrap items-center gap-2">
          <span v-if="chip" :class="['pill', chip.cls]"><i :class="chip.ikon" aria-hidden="true"></i>{{ chip.teks }}</span>
          <span v-if="d.keadaan === 'terbit' && d.versi?.catatan" class="b2">Catatan versi: {{ d.versi.catatan }}</span>
          <span class="b2 muted tnum">{{ subjudul }}</span>
        </div>
      </div>

      <!-- Belum terbit (US-50) -->
      <section v-if="d.keadaan === 'belum_terbit'" class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="lap-belum">
        <h2 id="lap-belum" class="h2 inline-flex items-center gap-2"><i class="ri-time-line" style="font-size: 24px" aria-hidden="true"></i>Laporan belum tersedia</h2>
        <p class="b2 m-0">{{ d.kalimatBelum }} Laporan PDF bisa diunduh setelah hasil terbit; Anda akan menerima email.</p>
        <p v-if="d.belum" class="b2 tnum m-0 inline-flex flex-wrap items-center gap-2">
          <span>{{ belumResp }}</span>
          <span v-if="d.belum.respons.kategori" :class="['pill', PILL_KATEGORI[d.belum.respons.kategori]]"><i :class="IKON_KATEGORI[d.belum.respons.kategori]" aria-hidden="true"></i>{{ d.belum.respons.labelKategori }}</span>
        </p>
      </section>

      <VersiDitarik v-if="d.ditarik" :d="d.ditarik" :ada-versi-lain="d.keadaan === 'terbit' ? (d.versi?.versi ?? null) : null" />

      <template v-if="d.keadaan === 'terbit' && d.dokumen">
        <!-- Banner unduh -->
        <section class="card flex flex-wrap items-center justify-between gap-4 banner" style="padding: 24px" aria-labelledby="lap-banner">
          <div class="flex flex-col gap-1" style="flex: 1 1 480px; min-width: 0">
            <h2 id="lap-banner" class="h2">{{ banner.judul }}</h2>
            <p class="b2 m-0">{{ banner.teks }}</p>
          </div>
          <button class="btn btn-primary" style="min-height: 44px" type="button" @click="modal = true"><i class="ri-file-download-line" aria-hidden="true"></i>Unduh PDF ({{ N }} halaman)</button>
        </section>

        <div class="flex flex-wrap items-start gap-6">
          <!-- Daftar isi -->
          <nav class="card flex flex-col gap-2 toc" style="padding: 20px" aria-labelledby="lap-toc">
            <h2 id="lap-toc" class="h3">Daftar isi</h2>
            <ol class="m-0 flex flex-col" style="list-style: none; padding: 0">
              <li v-for="b in bagian" :key="b.id">
                <a class="toc-item b2" :href="`#bag-${b.id}`" @click.prevent="ke(b.id)">
                  <span>{{ b.judul }}</span><span class="b3 muted tnum" style="white-space: nowrap">{{ hlm(b) }}</span>
                </a>
              </li>
            </ol>
          </nav>

          <!-- Pembaca -->
          <section class="flex flex-col gap-3" style="flex: 1 1 560px; min-width: 0" aria-labelledby="lap-isi">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 id="lap-isi" class="h2">Isi laporan</h2>
              <span class="pill pill-neutral"><i class="ri-eye-line" aria-hidden="true"></i>Pratinjau di layar</span>
            </div>
            <p class="b3 muted m-0">Watermark nama Anda hanya ada di PDF yang diunduh.</p>
            <article class="kertas flex flex-col gap-6">
              <div class="flex items-center justify-between kepala-kertas">
                <span>Capture Network · {{ d.perusahaan }}</span><span>Rahasia perusahaan</span>
              </div>
              <section v-for="b in bagian" :id="`bag-${b.id}`" :key="b.id" class="flex flex-col gap-3 bag" :aria-label="b.judul">
                <template v-for="(k, i) in b.blok" :key="i">
                  <div v-if="k.t === 'sampul'" class="flex flex-col gap-3 sampul">
                    <span class="kicker">{{ k.kicker }}</span>
                    <h3 class="k-judul">{{ k.judul }}</h3>
                    <p class="k-p">{{ k.sub }}</p>
                    <dl class="sampul-dl">
                      <template v-for="[a, v] in k.baris" :key="a">
                        <dt>{{ a }}</dt>
                        <dd>{{ v }}</dd>
                      </template>
                    </dl>
                  </div>
                  <h4 v-else-if="k.t === 'h'" class="k-h">{{ k.teks }}</h4>
                  <p v-else-if="k.t === 'p'" :class="['k-p', { 'k-kecil': k.kecil, 'k-tebal': k.tebal }]">{{ k.teks }}</p>
                  <component :is="k.bernomor ? 'ol' : 'ul'" v-else-if="k.t === 'daftar'" :class="['k-p k-daftar', k.bernomor ? 'k-ol' : 'k-ul']">
                    <li v-for="(it, j) in k.item" :key="j">{{ it }}</li>
                  </component>
                  <div v-else-if="k.t === 'tabel'" class="table-scroll relative">
                    <table class="k-tabel">
                      <thead>
                        <tr>
                          <th v-for="(c, j) in k.kolom" :key="j" scope="col" :class="{ num: k.angka?.includes(j) }">{{ c }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(r, j) in k.baris" :key="j">
                          <template v-for="(c, m) in r" :key="m">
                            <th v-if="m === 0 && k.kepalaBaris" scope="row">{{ c }}</th>
                            <td v-else :class="{ num: k.angka?.includes(m) }">{{ c }}</td>
                          </template>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div v-else-if="k.t === 'kotak'" class="k-kotak flex flex-col gap-1">
                    <span v-if="k.judul" class="k-tebal">{{ k.judul }}</span>
                    <span v-for="(it, j) in k.isi" :key="j">{{ it }}</span>
                  </div>
                  <div v-else-if="k.t === 'stat'" class="k-stat">
                    <div v-for="(s, j) in k.item" :key="j" class="flex flex-col gap-1 k-stat-i">
                      <span class="k-stat-v">{{ s.v }}</span><span class="k-kecil">{{ s.l }}</span>
                    </div>
                  </div>
                </template>
                <span v-if="b.halaman" class="kaki tnum">{{ d.perusahaan }} · Rahasia perusahaan · Versi {{ d.versi?.versi }} · terbit {{ terbitPendek }} · {{ hlm(b) }} dari {{ N }}</span>
              </section>
            </article>
          </section>
        </div>
      </template>

      <!-- Riwayat unduhan -->
      <section v-if="d.keadaan !== 'belum_terbit'" class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="lap-riwayat">
        <div class="flex flex-col gap-1">
          <h2 id="lap-riwayat" class="h2">Riwayat unduhan Anda</h2>
          <p class="b2 muted m-0">Setiap unduhan tercatat. Bila versi yang Anda unduh ditarik, Anda menerima email.</p>
        </div>
        <div v-if="d.unduhan.length" class="table-scroll relative">
          <table class="t">
            <caption class="sr-only">Riwayat unduhan laporan</caption>
            <thead>
              <tr>
                <th scope="col">Waktu</th>
                <th scope="col">Versi</th>
                <th scope="col">Berkas</th>
                <th scope="col" class="num">Halaman</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(u, i) in d.unduhan" :key="i">
                <td class="tnum">{{ waktuLengkap(u.pada) }}</td>
                <td>
                  Versi {{ u.versi }}<span v-if="u.ditarik" class="pill pill-neutral" style="margin-left: 8px"><i class="ri-arrow-go-back-line" aria-hidden="true"></i>Ditarik</span>
                </td>
                <td>{{ u.berkas }}</td>
                <td class="num">{{ u.halaman ?? '–' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="b2 m-0">Belum ada unduhan.</p>
      </section>

      <div class="info flex items-start gap-3" role="note">
        <i class="ri-shield-check-line" style="font-size: 20px" aria-hidden="true"></i>
        <div class="flex flex-col gap-1">
          <span class="b2s">{{ privasi.judul }}</span>
          <span class="b2">{{ privasi.teks }}</span>
        </div>
      </div>
    </div>

    <ModalDialog :open="modal && !!d?.versi" title="Unduh laporan" :width="600" alert describedby="unduh-isi" initial-focus="[data-batal]" @close="modal = false">
      <div id="unduh-isi" class="flex flex-col gap-3">
        <p class="b2s m-0">{{ judul }} · {{ divisi ? 'versi kepala divisi' : 'versi manajemen' }} · PDF, {{ N }} halaman</p>
        <p class="b2 m-0">
          {{ divisi ? `Isi mengikuti hak akses Anda: hanya Divisi ${namaDiv}, tanpa nama orang. Unit lain hanya disebut di temuan lintas divisi, tanpa angka internalnya.` : banner.teks }}
        </p>
        <ul class="b2 m-0 flex flex-col gap-1" style="padding-left: 18px; list-style: disc">
          <li>Setiap halaman memuat Versi {{ d?.versi?.versi }}, tanggal terbit {{ terbitPendek }}, dan watermark nama Anda serta tanggal unduh.</li>
          <li>Unduhan tercatat di riwayat. Bila versi ini ditarik, Anda menerima email.</li>
        </ul>
      </div>
      <figure class="m-0 flex flex-col items-center gap-2">
        <div class="thumb" role="img" :aria-label="`Contoh halaman PDF dengan watermark miring: ${d?.watermark?.baris1} · ${d?.watermark?.baris2}.`">
          <span class="thumb-garis" style="width: 70%"></span>
          <span class="thumb-garis" style="width: 90%"></span>
          <span class="thumb-garis" style="width: 80%"></span>
          <span class="thumb-garis" style="width: 60%"></span>
          <span class="thumb-wm" aria-hidden="true">{{ d?.watermark?.baris1 }}<br />{{ d?.watermark?.baris2 }}</span>
          <span class="thumb-kaki tnum" aria-hidden="true">{{ kakiContoh }}</span>
        </div>
        <figcaption class="b3 muted">Contoh watermark di PDF</figcaption>
      </figure>
      <template #actions>
        <button class="btn btn-secondary" data-batal style="min-height: 44px" type="button" @click="modal = false">Batal</button>
        <button class="btn btn-primary" style="min-height: 44px" type="button" :disabled="mengunduh" :aria-busy="mengunduh" @click="unduh">
          <i :class="mengunduh ? 'ri-loader-4-line' : 'ri-file-download-line'" aria-hidden="true"></i>{{ mengunduh ? 'Menyiapkan PDF' : 'Unduh PDF' }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style scoped>
.banner {
  border-left: 4px solid var(--action);
}
.toc {
  flex: 0 1 260px;
  position: sticky;
  top: 16px;
  min-width: 220px;
}
.toc-item {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  align-items: center;
  padding: 4px 8px;
  border-radius: 8px;
  color: var(--text-black);
  text-decoration: none;
}
.toc-item:hover {
  background: var(--bg-light-secondary);
}
.toc-item:focus-visible {
  outline: 2px solid var(--action);
  outline-offset: 2px;
}
@media (max-width: 960px) {
  .toc {
    position: static;
    flex: 1 1 100%;
  }
}
/* Pratinjau memakai Arial, sama dengan PDF (aturan HCC untuk dokumen). */
.kertas {
  font-family: Arial, Helvetica, sans-serif;
  background: var(--card-bg);
  border: 1px solid var(--line-grey);
  border-radius: 8px;
  padding: 32px 40px;
  color: var(--text-black);
}
.kepala-kertas {
  font-size: 12px;
  color: var(--text-black-secondary);
  border-bottom: 1px solid var(--line-grey);
  padding-bottom: 8px;
}
.bag {
  scroll-margin-top: 16px;
  padding-bottom: 16px;
  border-bottom: 1px dashed var(--line-grey);
}
.bag:last-child {
  border-bottom: 0;
}
.kicker {
  font-size: 12px;
  letter-spacing: 0.08em;
  font-weight: 700;
  color: var(--action);
}
.k-judul {
  font-size: 24px;
  line-height: 32px;
  font-weight: 700;
  margin: 0;
}
.k-h {
  font-size: 18px;
  line-height: 26px;
  font-weight: 700;
  margin: 8px 0 0;
}
.k-p {
  font-size: 14px;
  line-height: 22px;
  margin: 0;
}
.k-kecil {
  font-size: 12px;
  line-height: 18px;
  color: var(--text-black-secondary);
}
.k-tebal {
  font-weight: 700;
}
.k-daftar {
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.k-ul {
  list-style: disc;
}
.k-ol {
  list-style: decimal;
}
.sampul-dl {
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr);
  gap: 6px 16px;
  margin: 0;
  font-size: 14px;
  line-height: 20px;
}
.sampul-dl dt {
  font-weight: 700;
}
.sampul-dl dd {
  margin: 0;
}
.k-tabel {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  line-height: 18px;
}
.k-tabel th,
.k-tabel td {
  border-bottom: 1px solid var(--line-grey);
  padding: 6px 8px;
  text-align: left;
  vertical-align: top;
}
.k-tabel thead th {
  background: var(--bg-light-secondary);
  font-weight: 700;
}
.k-tabel .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.k-kotak {
  border-left: 3px solid var(--action);
  background: var(--bg-light);
  padding: 12px 16px;
  font-size: 14px;
  line-height: 22px;
}
.k-stat {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
}
.k-stat-i {
  border: 1px solid var(--line-grey);
  border-radius: 6px;
  padding: 10px 12px;
}
.k-stat-v {
  font-size: 20px;
  line-height: 28px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.kaki {
  font-size: 11px;
  color: var(--text-black-secondary);
  align-self: flex-end;
}
.thumb {
  position: relative;
  width: 220px;
  height: 300px;
  border: 1px solid var(--line-grey);
  border-radius: 4px;
  background: var(--card-bg);
  overflow: hidden;
  padding: 24px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.thumb-garis {
  height: 8px;
  border-radius: 4px;
  background: var(--bg-light-secondary);
}
.thumb-wm {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 240px;
  transform: translate(-50%, -50%) rotate(-35deg);
  text-align: center;
  font-family: Arial, Helvetica, sans-serif;
  font-size: 9px;
  line-height: 14px;
  font-weight: 700;
  color: var(--text-black-secondary);
  opacity: 0.6;
}
.thumb-kaki {
  position: absolute;
  bottom: 8px;
  left: 0;
  right: 0;
  text-align: center;
  font-size: 8px;
  color: var(--text-black-secondary);
}
</style>
