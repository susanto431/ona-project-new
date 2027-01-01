<script setup lang="ts">
/**
 * MVP-E3 · Sifat kerja divisi, tampilan kepala divisi (menu Sifat kerja divisi). Hanya divisinya sendiri (dari sesi).
 * Kepala divisi menyetujui isian admin atau memilih sendiri, sekali saja, selama pengumpulan. "Tidak tahu" tidak ditawarkan.
 * Pengisi survei juga bisa menjawab di langkah akhir survei (B4e); bila dilewati, dijawab di sini.
 * Simpan sementara disimpan di perangkat ini (belum dikirim). Jawaban tidak rahasia: tercatat dengan nama.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, put } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { SIFAT, gabung, jam, tglLengkap, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';
import { PILIHAN_KEPALA, hariTgl, type Nilai, type Nilai3, type StatusSisi } from './_komponen/sifat';

type Data =
  | { keadaan: 'kosong'; gelombang: { nama: string; status: string; mulai: string | null; tutup: string | null; ditutupPada: string | null } }
  | {
      keadaan: 'siap';
      gelombang: { nama: string; status: string; mulai: string | null; tutup: string | null; ditutupPada: string | null };
      divisi: { unitId: string; nama: string };
      kepala: string;
      pengisiSurvei: boolean;
      admin: { nilai: Nilai; pada: string | null };
      jawaban: { keputusan: 'sesuai' | 'koreksi' | null; nilai: Nilai; alasan: string | null; nama: string | null; pada: string | null; sumber: 'survei' | 'halaman' } | null;
      analis: { jenis: 'isi' | 'revisi'; nilai: Nilai; alasan: string | null; oleh: string | null; pada: string | null } | null;
      berlaku: { nilai: Nilai; sumber: string };
      status: StatusSisi;
      bisaJawab: boolean;
      admins: string[];
      timAnalis: string[];
    };
type Siap = Extract<Data, { keadaan: 'siap' }>;

const L = (n: Nilai) => SIFAT[n]?.label ?? n;
const toast = useToast();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['unit', 'sifat-kerja'], queryFn: () => get<Data>('/unit/sifat-kerja') });
const d = computed(() => (q.data.value?.keadaan === 'siap' ? (q.data.value as Siap) : null));
const g = computed(() => q.data.value?.gelombang);
const adaIsian = computed(() => !!d.value && d.value.admin.nilai !== 'tidak_tahu');
const tenggat = computed(() => (g.value?.tutup ? waktuLengkap(g.value.tutup) : 'saat pengumpulan ditutup'));

// ---- Isian
const cek = ref<'' | 'sesuai' | 'koreksi'>('');
const pilih = ref<Nilai3 | ''>('');
const alasan = ref('');
const dicoba = ref(false);
const busy = ref(false);
const errServer = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const terkirim = ref<{ nilai: Nilai; keputusan: string; alasan: string | null; admins: string[]; timAnalis: string[] } | null>(null);
const tampilPilihan = computed(() => !adaIsian.value || cek.value === 'koreksi');

const errCek = computed(() => (adaIsian.value && !cek.value ? 'Pilih "Sudah sesuai" atau "Perlu dikoreksi" dulu.' : ''));
const errPilih = computed(() => {
  if (!tampilPilihan.value) return '';
  if (!pilih.value) return 'Pilih satu sifat kerja sebelum mengirim.';
  if (adaIsian.value && pilih.value === d.value?.admin.nilai) return 'Pilihan ini sama dengan isian admin. Pilih yang berbeda, atau pilih "Sudah sesuai".';
  return '';
});

// ---- Simpan sementara (di perangkat ini)
const kunci = computed(() => (d.value ? `ona_sifat_kerja_${d.value.divisi.unitId}` : ''));
const sementara = ref<string | null>(null);
watch(
  kunci,
  (k) => {
    if (!k || typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(k);
      if (!raw) return;
      const v = JSON.parse(raw) as { cek?: typeof cek.value; pilih?: typeof pilih.value; alasan?: string; pada?: string };
      cek.value = v.cek ?? '';
      pilih.value = v.pilih ?? '';
      alasan.value = v.alasan ?? '';
      sementara.value = v.pada ?? null;
    } catch {
      /* isian sementara rusak: abaikan */
    }
  },
  { immediate: true },
);
function simpanSementara() {
  if (!kunci.value) return;
  const pada = new Date().toISOString();
  try {
    localStorage.setItem(kunci.value, JSON.stringify({ cek: cek.value, pilih: pilih.value, alasan: alasan.value, pada }));
  } catch {
    /* penyimpanan perangkat penuh atau dimatikan */
  }
  sementara.value = pada;
  toast.show(`Tersimpan, bisa dilanjutkan nanti. Jawaban sementara belum dikirim. Tenggat ${tenggat.value}.`, 7000);
}

async function kirim() {
  if (!d.value || busy.value) return;
  dicoba.value = true;
  errServer.value = { fields: {} };
  if (errCek.value || errPilih.value) {
    await nextTick();
    document.getElementById(errCek.value ? 'f-cek-err' : 'f-nilai-err')?.focus();
    return;
  }
  busy.value = true;
  try {
    const body = adaIsian.value && cek.value === 'sesuai' ? { keputusan: 'sesuai' } : { keputusan: 'pilih', nilai: pilih.value, ...(alasan.value.trim() ? { alasan: alasan.value.trim() } : {}) };
    const r = await put<{ nilai: Nilai; keputusan: string; alasan: string | null; admins: string[]; timAnalis: string[] }>('/unit/sifat-kerja', body);
    terkirim.value = r;
    if (kunci.value) localStorage.removeItem(kunci.value);
    toast.show(`Terkirim. Terima kasih. Sifat kerja divisi Anda tercatat sebagai jawaban kepala divisi. Admin dan tim analis diberi tahu.`, 7000);
    await qc.invalidateQueries({ queryKey: ['unit', 'sifat-kerja'] });
  } catch (e) {
    errServer.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Jawaban belum terkirim. Coba lagi.', fields: {} };
    if (e instanceof ApiError && e.status === 409) await qc.invalidateQueries({ queryKey: ['unit', 'sifat-kerja'] });
  } finally {
    busy.value = false;
  }
}

const sub = computed(() => {
  const x = d.value;
  if (!x || !g.value) return '';
  if (g.value.status === 'closed') return `${g.value.nama} · pengumpulan ditutup ${waktuLengkap(g.value.ditutupPada ?? g.value.tutup)}`;
  return x.pengisiSurvei
    ? `${g.value.nama} · pertanyaan ini juga ada di langkah akhir survei Anda · tenggat ${tenggat.value}`
    : `${g.value.mulai ? `Dikirim ${tglLengkap(g.value.mulai)} saat pengumpulan dibuka, karena` : 'Dikirim terpisah karena'} Anda bukan pengisi survei · tenggat ${tenggat.value}`;
});
const pengantar = computed(() => {
  const x = d.value;
  if (!x) return '';
  const isian = x.admin.nilai === 'tidak_tahu' ? 'Saat mengunggah data pegawai, admin perusahaan mengisi "Tidak tahu" untuk divisi Anda.' : `Saat mengunggah data pegawai, admin perusahaan mengisi "${L(x.admin.nilai)}" untuk divisi Anda.`;
  const awal = x.pengisiSurvei ? 'Pertanyaan ini juga ada di langkah akhir survei Anda; cukup dijawab sekali, di sana atau di sini.' : 'Anda tidak termasuk pengisi survei, jadi pertanyaan ini dikirim terpisah.';
  return `${awal} ${isian} Tenggat ${tenggat.value}, saat pengumpulan ditutup. Sekitar 1 menit.`;
});
const jawabanTeks = computed(() => {
  const j = d.value?.jawaban;
  if (!j) return '';
  const di = j.sumber === 'survei' ? ' di survei' : '';
  return `${j.keputusan === 'koreksi' ? 'Dikoreksi' : 'Dikonfirmasi'}${di} oleh ${j.nama ?? d.value?.kepala ?? 'kepala divisi'} · ${hariTgl(j.pada)} pukul ${jam(j.pada)} WIB`;
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: g?.nama ?? 'Survei' }, { label: 'Sifat kerja divisi' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat sifat kerja</span>
      <div class="skeleton" style="height: 40px; width: 40%"></div>
      <div class="skeleton" style="height: 16px"></div>
      <div class="skeleton" style="height: 16px; width: 80%"></div>
      <div class="skeleton" style="height: 240px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Sifat kerja belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi. Isian yang belum dikirim tetap tersimpan di perangkat ini.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <h1 class="h1">Sifat kerja divisi Anda</h1>
        <p v-if="sub" class="b2 muted tnum m-0">{{ sub }}</p>
        <p class="b2 flex items-start gap-2 m-0">
          <i class="ri-question-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>
          <span><span class="b2s">Kenapa ditanyakan:</span> Label "cenderung tertutup ke luar kelompoknya" hanya dipakai bila sifat kerja divisi memang saling bergantung dengan divisi lain.</span>
        </p>
      </header>

      <!-- kosong: bukan kepala divisi, atau pengumpulan belum dibuka -->
      <section v-if="!d || (!d.jawaban && !d.analis && !d.bisaJawab && g?.status !== 'closed')" class="card flex flex-col items-start gap-3" style="padding: 24px">
        <h2 class="h2 flex items-center gap-2"><i class="ri-inbox-line" aria-hidden="true" style="font-size: 24px"></i>Belum ada konfirmasi sifat kerja</h2>
        <p class="b2 m-0">Tidak ada sifat kerja yang perlu Anda jawab saat ini.</p>
        <RouterLink to="/unit" class="btn btn-secondary" style="min-height: 44px"><i class="ri-home-line" aria-hidden="true"></i>Buka Pengisian survei</RouterLink>
      </section>

      <!-- sudah dijawab -->
      <section v-else-if="d.jawaban || terkirim" class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="jawab-judul">
        <h2 id="jawab-judul" class="h2">Sifat kerja Divisi {{ d.divisi.nama }}</h2>
        <div class="section flex flex-col gap-2" style="background: var(--status-good-bg); border-color: var(--status-good-line)">
          <span class="pill pill-info self-start"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>Terkirim · dicatat sebagai jawaban kepala divisi</span>
          <span class="b2s">{{ L(terkirim?.nilai ?? d.jawaban!.nilai) }}</span>
          <span v-if="(terkirim?.alasan ?? d.jawaban?.alasan)" class="b2">Alasan: {{ terkirim?.alasan ?? d.jawaban?.alasan }}</span>
          <span v-if="d.jawaban" class="b3 muted tnum">{{ jawabanTeks }}</span>
          <span class="b3 muted">
            <template v-if="terkirim">
              {{ terkirim.admins.length ? `Admin ${gabung(terkirim.admins)}` : 'Admin perusahaan' }}{{ terkirim.timAnalis.length ? ` dan tim analis ${gabung(terkirim.timAnalis)}` : '' }} sudah diberi tahu.
            </template>
            Jawaban ini hanya dikirim sekali. Bila kemudian ada perubahan, sampaikan ke tim analis; revisinya tercatat dengan alasan.
          </span>
        </div>
        <div v-if="d.analis" class="section flex flex-col gap-1">
          <span class="b3s muted">{{ d.analis.jenis === 'revisi' ? 'Direvisi tim analis' : 'Diisi tim analis' }}</span>
          <span class="b2s">{{ L(d.analis.nilai) }}</span>
          <span class="b3 muted">{{ d.analis.oleh ?? 'Tim analis' }} · {{ hariTgl(d.analis.pada) }}{{ d.analis.alasan ? ` · alasan: ${d.analis.alasan}` : '' }}</span>
        </div>
      </section>

      <!-- pengumpulan ditutup, belum dijawab -->
      <section v-else-if="g?.status === 'closed'" class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="tutup-judul">
        <h2 id="tutup-judul" class="h2 flex items-center gap-2"><i class="ri-time-line" aria-hidden="true" style="font-size: 24px"></i>Formulir sudah ditutup</h2>
        <p class="b2 m-0">Tim analis mengisi sifat kerja divisi Anda; labelnya diberi tanda "sifat kerja diisi analis". Isian itu tercatat dengan nama dan alasan.</p>
        <div v-if="d.analis" class="section flex flex-col gap-1">
          <span class="b3s muted">Diisi tim analis</span>
          <span class="b2s">{{ L(d.analis.nilai) }}</span>
          <span class="b3 muted">{{ d.analis.oleh ?? 'Tim analis' }} · {{ hariTgl(d.analis.pada) }}</span>
        </div>
      </section>

      <!-- formulir -->
      <section v-else class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="form-judul">
        <div class="flex flex-col gap-2">
          <h2 id="form-judul" class="h2">Bagaimana divisi Anda bekerja dengan divisi lain?</h2>
          <p class="b2 tnum m-0">{{ pengantar }}</p>
        </div>
        <p class="b3 muted flex items-start gap-1 m-0">
          <i class="ri-eye-line" aria-hidden="true" style="font-size: 16px"></i>Jawaban ini tidak rahasia seperti jawaban survei: admin perusahaan dan tim analis melihatnya beserta nama Anda.
        </p>
        <ErrorSummary v-if="errServer.message || Object.keys(errServer.fields).length" :message="errServer.message" :fields="errServer.fields" :labels="{ nilai: 'Sifat kerja', alasan: 'Alasan', keputusan: 'Pilihan' }" />
        <form class="flex flex-col gap-4" novalidate @submit.prevent="kirim">
          <template v-if="adaIsian">
            <div class="section flex flex-col gap-1">
              <span class="b3 muted">Isian admin saat unggah data pegawai</span>
              <span class="b2s">{{ L(d.admin.nilai) }}</span>
              <span class="b2">{{ SIFAT[d.admin.nilai].desc }}</span>
            </div>
            <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0" :aria-describedby="dicoba && errCek ? 'f-cek-err' : undefined">
              <legend class="label" style="padding: 0">Apakah sudah sesuai dengan cara kerja divisi Anda?</legend>
              <label class="opsi" :class="{ 'opsi-on': cek === 'sesuai' }"><input v-model="cek" class="check" type="radio" name="unit-cek" value="sesuai" id="f-keputusan" /><span class="b2">Sudah sesuai</span></label>
              <label class="opsi" :class="{ 'opsi-on': cek === 'koreksi' }"><input v-model="cek" class="check" type="radio" name="unit-cek" value="koreksi" /><span class="b2">Perlu dikoreksi</span></label>
              <p v-if="dicoba && errCek" id="f-cek-err" class="error-text flex items-center gap-1 m-0" tabindex="-1" role="alert">
                <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 16px"></i>{{ errCek }}
              </p>
            </fieldset>
          </template>

          <template v-if="tampilPilihan">
            <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0" :aria-describedby="dicoba && errPilih ? 'f-nilai-err' : undefined">
              <legend class="label" style="padding: 0">{{ adaIsian ? `Pilih yang paling sesuai untuk Divisi ${d.divisi.nama}` : 'Sifat kerja divisi Anda' }}</legend>
              <label v-for="(k, i) in PILIHAN_KEPALA" :key="k" class="opsi" :class="{ 'opsi-on': pilih === k }">
                <input v-model="pilih" class="check" type="radio" name="unit-nilai" :value="k" :id="i === 0 ? 'f-nilai' : undefined" />
                <span class="flex flex-col" style="gap: 2px">
                  <span class="b2s">{{ SIFAT[k].label }}<span v-if="adaIsian && d.admin.nilai === k" class="b3 muted"> · isian admin</span></span>
                  <span class="b3 muted">{{ SIFAT[k].desc }}</span>
                </span>
              </label>
              <p v-if="dicoba && errPilih" id="f-nilai-err" class="error-text flex items-center gap-1 m-0" tabindex="-1" role="alert">
                <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 16px"></i>{{ errPilih }}
              </p>
            </fieldset>
            <div class="flex flex-col gap-1">
              <label class="label" for="f-alasan">Alasan singkat (opsional)</label>
              <textarea id="f-alasan" v-model="alasan" class="field" rows="3" maxlength="300" aria-describedby="f-alasan-h"></textarea>
              <div id="f-alasan-h" class="help tnum flex justify-between gap-3"><span>Boleh dikosongkan.</span><span>{{ alasan.length }}/300</span></div>
            </div>
          </template>

          <div class="flex flex-wrap items-center gap-3">
            <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="simpanSementara"><i class="ri-save-line" aria-hidden="true"></i>Simpan sementara</button>
            <button type="submit" class="btn btn-primary" style="min-height: 44px" :aria-busy="busy"><i class="ri-send-plane-line" aria-hidden="true"></i>{{ busy ? 'Mengirim…' : 'Kirim' }}</button>
            <span v-if="sementara" class="b3 muted tnum flex items-center gap-1">
              <i class="ri-check-line" aria-hidden="true" style="font-size: 16px"></i>Tersimpan sementara · {{ hariTgl(sementara) }} {{ jam(sementara) }}
            </span>
          </div>
        </form>
      </section>

      <p class="info flex items-start gap-2 m-0">
        <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>
        <span class="b2">Anda hanya melihat sifat kerja divisi Anda. Divisi lain dan jawaban survei anggota tidak ditampilkan; hasil divisi tampil setelah tim analis menerbitkan.</span>
      </p>
    </div>
  </AppShell>
</template>

<style scoped>
.opsi {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  min-height: 44px;
  box-sizing: border-box;
  border: 1px solid var(--line-grey);
  border-radius: 8px;
  background: var(--bg-light);
  cursor: pointer;
}
.opsi input {
  margin-top: 2px;
  flex: none;
}
.opsi-on {
  border-color: var(--action);
  background: var(--action-soft);
}
</style>
