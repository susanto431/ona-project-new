<script setup lang="ts">
/**
 * E14 · Tindak lanjut individu (HR manager, US-44). Kode peserta saja, tanpa nama; hanya peserta yang menyetujui.
 * Isi rencana tersimpan terenkripsi; setiap pembukaan tercatat di riwayat akses (E12). Kode email diminta bila data
 * dengan identitas peserta tidak dipakai lebih dari 60 menit. Tidak bisa diunduh.
 */
import { computed, onMounted, ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import { ApiError, get } from '@/lib/api';
import { fmtTglJamRingkas, fmtWaktuLengkap } from '@/lib/format';
import FormStatusIndividu from './_komponen/FormStatusIndividu.vue';
import { PILL_INDIVIDU, fmtTenggat, type StatusIndividu } from './_komponen/status';

type Catatan = {
  id: string; kode: string; divisi: string; jenisLabel: string; rencana: string; penanggungJawab: string; tenggat: string | null; status: StatusIndividu;
  kemajuan: { oleh: string; peran: string; waktu: string; status: string | null; teks: string }[];
  bagikanAtasan: boolean; atasan: string | null;
};
type Res = { sekarang: string; versi: { nomor: string; terbitPada: string } | null; persetujuan: { terdampak: number; setuju: number }; catatan: Catatan[] };

const KALIMAT_BELUM_TERBIT = 'Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.';
const data = ref<Res | null>(null);
const loading = ref(true);
const gagal = ref<string | null>(null);
async function load(awal = false) {
  if (awal) loading.value = true;
  gagal.value = null;
  try {
    data.value = await get<Res>('/hr/tindak-lanjut');
  } catch (e) {
    gagal.value =
      e instanceof ApiError && e.code === 'perlu_verifikasi_ulang'
        ? 'Masukkan kode dari email untuk membuka tindak lanjut individu. Tekan Coba lagi untuk meminta kode.'
        : e instanceof ApiError && e.status < 500
          ? e.message
          : 'Periksa koneksi Anda, lalu coba lagi. Catatan yang sudah tersimpan tetap aman.';
  } finally {
    loading.value = false;
  }
}
onMounted(() => load(true));

const catatan = computed(() => data.value?.catatan ?? []);
const terakhir = (c: Catatan) => c.kemajuan[c.kemajuan.length - 1] ?? null;
const ALUR = [
  { n: 1, h: 'Buka data dengan identitas peserta', t: 'Setelah kode email dan alasan.', to: '/hr/data-identitas', link: 'Buka data dengan identitas peserta' },
  { n: 2, h: 'Pilih orang', t: 'Di rincian orang, tekan "Tambah tindak lanjut".' },
  { n: 3, h: 'Isi dan simpan', t: 'Jenis, rencana singkat, penanggung jawab, dan tenggat.' },
  { n: 4, h: 'Pantau di sini', t: 'Daftar di menu Tindak lanjut individu dengan status Rencana, Berjalan, atau Selesai.' },
  { n: 5, h: 'Lihat perubahan', t: 'Saat ukur ulang, lihat apakah posisi jaringan orang itu berubah.' },
];
const atasanTeks = (c: Catatan) => (!c.atasan ? 'Belum ada atasan dengan akun · hanya HR manager' : c.bagikanAtasan ? `Dibagikan ke ${c.atasan}` : `Tidak dibagikan ke ${c.atasan}`);

const ubahOpen = ref(false);
const pilih = ref<Catatan | null>(null);
function bukaUbah(c: Catatan) {
  pilih.value = c;
  ubahOpen.value = true;
}
async function setelahSimpan() {
  ubahOpen.value = false;
  await load();
}
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Tindak lanjut individu' }]">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Tindak lanjut individu</h1>
      <div class="flex flex-wrap gap-2">
        <span class="pill pill-brand"><i class="ri-lock-line" aria-hidden="true"></i>Akses terbatas · hanya HR manager</span>
        <span class="pill pill-neutral"><i class="ri-download-cloud-2-line" aria-hidden="true"></i>Tidak bisa diunduh</span>
      </div>
      <p v-if="data" class="b3 muted tnum m-0">Keadaan {{ fmtWaktuLengkap(data.sekarang) }}</p>
    </div>

    <LoadState :loading="loading" :error="gagal" @retry="load(true)">
      <template v-if="data">
        <section v-if="!data.versi && !catatan.length" class="card flex flex-col gap-2" aria-labelledby="ti-belum">
          <h2 id="ti-belum" class="h2">Tindak lanjut individu belum tersedia</h2>
          <p class="b2 m-0">{{ KALIMAT_BELUM_TERBIT }}</p>
        </section>

        <template v-else>
          <section class="card flex flex-wrap items-center justify-between gap-4">
            <div class="flex flex-col gap-1" style="flex: 1 1 360px">
              <p class="b2s m-0">Rencana pengembangan per orang, untuk pengembangan, bukan penilaian kinerja.</p>
              <p class="b2 muted m-0">
                {{ catatan.length }} tindak lanjut tercatat. Hanya untuk peserta yang menyetujui: {{ data.persetujuan.setuju }} dari {{ data.persetujuan.terdampak }}.
              </p>
            </div>
            <RouterLink to="/hr/data-identitas" class="btn btn-primary" style="min-height: 44px"><i class="ri-user-add-line" aria-hidden="true"></i>Tambah dari data peserta</RouterLink>
          </section>

          <section class="info flex flex-col gap-1">
            <span><span class="b2s">Dicatat di mana:</span> menu "Tindak lanjut individu" di akun HR manager, terpisah dari daftar program. Data disimpan di Capture Network per perusahaan, terenkripsi.</span>
          </section>

          <ol class="grid gap-3 m-0 p-0" style="list-style: none; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr))" aria-label="Alur tindak lanjut individu">
            <li v-for="s in ALUR" :key="s.n" class="section flex flex-col gap-1">
              <span class="b3 muted">Langkah {{ s.n }}</span>
              <span class="b2s">{{ s.h }}</span>
              <span class="b3">{{ s.t }}</span>
              <RouterLink v-if="s.to" :to="s.to" class="link b3" style="min-height: 44px; display: inline-flex; align-items: center">{{ s.link }}</RouterLink>
            </li>
          </ol>

          <section class="card flex flex-col gap-4" aria-labelledby="ti-daftar">
            <div class="flex flex-col gap-1">
              <h2 id="ti-daftar" class="h2">Daftar tindak lanjut individu</h2>
              <p class="b2 muted m-0">Kode peserta saja. Nama dibuka di data dengan identitas peserta setelah kode email dan alasan.</p>
            </div>
            <div v-if="!catatan.length" class="section flex flex-col items-start gap-2">
              <span class="b2s">Belum ada tindak lanjut individu</span>
              <span class="b3">Buka data dengan identitas peserta, pilih orang, lalu tekan "Tambah tindak lanjut".</span>
            </div>
            <div v-else class="table-scroll relative">
              <table class="t">
                <caption class="sr-only">Tindak lanjut individu, kode peserta tanpa nama</caption>
                <thead>
                  <tr>
                    <th scope="col">Peserta</th>
                    <th scope="col">Jenis</th>
                    <th scope="col">Rencana singkat</th>
                    <th scope="col">Penanggung jawab</th>
                    <th scope="col">Tenggat</th>
                    <th scope="col">Status</th>
                    <th scope="col">Atasan langsung</th>
                    <th scope="col"><span class="sr-only">Tindakan</span></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="c in catatan" :key="c.id">
                    <td><div class="b2s tnum" style="white-space: nowrap">{{ c.kode }}</div><div class="b3 muted">{{ c.divisi }}</div></td>
                    <td class="b2">{{ c.jenisLabel }}</td>
                    <td class="b3" style="min-width: 240px">
                      {{ c.rencana }}
                      <div v-if="terakhir(c)" class="b3 muted mt-1">
                        {{ terakhir(c)!.peran }} {{ terakhir(c)!.oleh }}, {{ fmtTglJamRingkas(terakhir(c)!.waktu) }}{{ terakhir(c)!.status ? ` · ${terakhir(c)!.status}` : '' }}{{ terakhir(c)!.teks ? `: "${terakhir(c)!.teks}"` : '' }}
                      </div>
                    </td>
                    <td class="b3">{{ c.penanggungJawab }}</td>
                    <td class="b2 tnum" style="min-width: 130px">{{ fmtTenggat(c.tenggat) }}</td>
                    <td><span class="pill" :class="PILL_INDIVIDU[c.status][0]"><i :class="PILL_INDIVIDU[c.status][1]" aria-hidden="true"></i>{{ PILL_INDIVIDU[c.status][2] }}</span></td>
                    <td class="b3" style="min-width: 160px">{{ atasanTeks(c) }}</td>
                    <td><button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="bukaUbah(c)">Perbarui</button></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="section flex flex-col gap-1">
              <span class="b2s">Dibagikan ke atasan langsung</span>
              <span class="b3">
                Bawaan menyala, bisa dimatikan HR per catatan. Atasan melihat jenis, rencana, penanggung jawab, tenggat, dan status untuk anggota timnya, lalu ikut memperbarui
                kemajuan dan menulis komentar. Atasan tidak pernah melihat data jaringan: siapa memilih siapa, peran, atau angka. Tulis rencana tanpa menyebut data jaringan.
              </span>
            </div>
          </section>

          <section class="section flex flex-col gap-2" aria-label="Privasi">
            <span class="b2s flex items-center gap-2"><i class="ri-shield-user-line" aria-hidden="true" style="font-size: 20px"></i>Hanya HR manager yang melihat menu ini.</span>
            <ul class="b3 m-0 pl-5 flex flex-col gap-1" style="list-style: disc">
              <li>Tidak tampil untuk manajemen, tim analis, admin perusahaan, maupun peserta itu sendiri. Atasan langsung hanya melihat catatan yang dibagikan kepadanya.</li>
              <li>Tidak bisa diunduh. Setiap pembukaan tercatat di riwayat akses.</li>
              <li>Dipakai untuk pengembangan orang, bukan penilaian kinerja.</li>
            </ul>
          </section>
        </template>
      </template>
    </LoadState>

    <FormStatusIndividu
      :open="ubahOpen"
      sebagai="hr"
      :catatan="pilih ? { id: pilih.id, label: pilih.kode, jenisLabel: pilih.jenisLabel, rencana: pilih.rencana, tenggat: pilih.tenggat, status: pilih.status, bagikanAtasan: pilih.bagikanAtasan, atasan: pilih.atasan } : null"
      @close="ubahOpen = false"
      @saved="setelahSimpan"
    />
  </AppShell>
</template>
