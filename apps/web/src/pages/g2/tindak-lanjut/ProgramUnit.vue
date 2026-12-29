<script setup lang="ts">
/**
 * E14 · Program tindak lanjut, tampilan kepala divisi (US-42). Disaring di server: program organisasi yang dibagikan ke
 * divisinya, program divisinya sendiri, dan "Tindak lanjut anggota tim" yang dibagikan HR manager ke atasan langsung
 * (keputusan PO 29 Des), tanpa data jaringan.
 */
import { computed, onMounted, reactive, ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, post } from '@/lib/api';
import { fmtWaktuLengkap } from '@/lib/format';
import { useToast } from '@/stores/toast';
import { useAuth } from '@/stores/auth';
import FormKemajuan from './_komponen/FormKemajuan.vue';
import FormStatusIndividu from './_komponen/FormStatusIndividu.vue';
import { PILL_INDIVIDU, PILL_PROGRAM, fmtTenggat, type Keikutsertaan, type StatusIndividu, type StatusProgram } from './_komponen/status';

type Baris = {
  id: string; jenis: 'organisasi' | 'divisi'; temuan: { kode: string; judul: string; dugaan: boolean } | null; nama: string; rencana: string | null; target: string;
  pj: { nama: string; jabatan: string | null }; tenggat: string | null; status: 'rencana' | 'berjalan' | 'selesai'; statusTampil: StatusProgram;
  terlambatHari: number; persen: number; kemajuan: string; meta: string; bisaPerbarui: boolean;
};
type Tawaran = Baris & { jawabanDivisi: { status: Keikutsertaan; alasan: string | null } | null; andaPj: boolean };
type Res = {
  keadaan: 'siap' | 'belum_terbit'; kalimat: string | null; sekarang: string; versi: { nomor: string; terbitPada: string } | null;
  divisi: { id: string; nama: string }; tawaran: Tawaran[]; programDivisi: Baris[]; temuanDivisi: { kode: string; judul: string }[];
};
type Anggota = {
  id: string; nama: string; kode: string; jenisLabel: string; rencana: string; penanggungJawab: string; tenggat: string | null; status: StatusIndividu;
  kemajuan: { oleh: string; peran: string; waktu: string; status: string | null; teks: string }[];
};

const toast = useToast();
const data = ref<Res | null>(null);
const anggota = ref<Anggota[]>([]);
const loading = ref(true);
const gagal = ref<string | null>(null);
async function load(awal = false) {
  if (awal) loading.value = true;
  gagal.value = null;
  try {
    const [p, a] = await Promise.all([get<Res>('/unit/program'), get<{ catatan: Anggota[] }>('/unit/tindak-lanjut-anggota')]);
    data.value = p;
    anggota.value = a.catatan;
  } catch (e) {
    gagal.value = e instanceof ApiError && e.status < 500 ? e.message : 'Periksa koneksi Anda, lalu coba lagi. Program dan kemajuan yang sudah tersimpan tetap aman.';
  } finally {
    loading.value = false;
  }
}
onMounted(() => load(true));

const div = computed(() => data.value?.divisi.nama ?? '');
const auth = useAuth();
/** Penanggung jawab tindak lanjut anggota: bila itu kepala divisi ini sendiri, tulis "Anda" (bukan "Kepala Divisi X, bersama Anda"). */
function pjAnggota(pj: string): string {
  const t = pj.trim().toLowerCase();
  const saya = [auth.me?.user.name, `kepala divisi ${div.value}`, 'kepala divisi', 'atasan langsung'].filter(Boolean).map((x) => x!.toLowerCase());
  return !t || saya.includes(t) ? 'Anda' : `${pj}, bersama Anda`;
}
const menunggu = computed(() => (data.value?.tawaran ?? []).filter((t) => !t.andaPj && t.jawabanDivisi?.status === 'belum_menjawab'));
const lambatDiv = computed(() => (data.value?.programDivisi ?? []).filter((p) => p.statusTampil === 'terlambat').length);
const kepala = computed(() =>
  menunggu.value.length
    ? `${menunggu.value.length} program organisasi menunggu jawaban Anda: ikut atau tidak ikut.`
    : (data.value?.tawaran.length ?? 0)
      ? 'Semua tawaran program sudah Anda jawab.'
      : 'Belum ada program organisasi yang dibagikan ke divisi Anda.',
);
const teksKepala = computed(() => `${lambatDiv.value ? `${lambatDiv.value} program divisi terlambat dari tenggatnya. ` : ''}Anda melihat program yang dibagikan ke Divisi ${div.value} dan program divisi Anda sendiri.`);

function pillJawaban(t: Tawaran): [string, string, string] {
  if (t.andaPj) return ['pill-brand', 'ri-user-star-line', 'Anda penanggung jawab'];
  const s = t.jawabanDivisi?.status;
  if (s === 'penyelenggara') return ['pill-brand', 'ri-user-star-line', 'Penyelenggara'];
  if (s === 'ikut') return ['pill-info', 'ri-check-line', 'Divisi Anda ikut'];
  if (s === 'tidak_ikut') return ['pill-neutral', 'ri-close-circle-line', 'Divisi Anda tidak ikut'];
  return ['pill-neutral', 'ri-time-line', 'Menunggu jawaban Anda'];
}

// ---------- Ikut / tidak ikut
const tolakId = ref<string | null>(null);
const tolakAlasan = ref('');
const tolakDicoba = ref(false);
const menjawab = ref<string | null>(null);
const tolakSalah = computed(() => (tolakDicoba.value && tolakAlasan.value.trim().length < 10 ? 'Tulis alasan minimal 10 karakter.' : ''));
async function jawab(t: Tawaran, ikut: boolean) {
  if (!ikut) {
    tolakDicoba.value = true;
    if (tolakAlasan.value.trim().length < 10) return;
  }
  if (menjawab.value) return;
  menjawab.value = t.id;
  try {
    await post(`/program/${t.id}/keikutsertaan`, { ikut, alasan: ikut ? null : tolakAlasan.value.trim() });
    toast.show(
      ikut
        ? `Divisi ${div.value} ikut program ini. Jawaban Anda terlihat oleh manajemen. Kemajuan program bisa Anda pantau di halaman ini.`
        : `Jawaban terkirim. Manajemen melihat bahwa Divisi ${div.value} tidak ikut, beserta alasannya.`,
    );
    tolakId.value = null;
    tolakAlasan.value = '';
    tolakDicoba.value = false;
    await load();
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Jawaban belum terkirim. Periksa koneksi, lalu coba lagi.');
  } finally {
    menjawab.value = null;
  }
}
function bukaTolak(id: string) {
  tolakId.value = id;
  tolakAlasan.value = '';
  tolakDicoba.value = false;
}

// ---------- Program divisi
const divOpen = ref(false);
const divModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const fd = reactive({ nama: '', temuan: '', rencana: '', penanggungJawab: '', target: '', tenggat: '' });
const fdDicoba = ref(false);
const fdServer = ref<Record<string, string>>({});
const fdPesan = ref('');
const fdSimpan = ref(false);
function bukaDivisi() {
  Object.assign(fd, { nama: '', temuan: data.value?.temuanDivisi[0]?.kode ?? 'DIV', rencana: '', penanggungJawab: '', target: '', tenggat: '' });
  fdDicoba.value = false;
  fdServer.value = {};
  fdPesan.value = '';
  divOpen.value = true;
}
const fdSalah = computed(() => {
  const e: Record<string, string> = {};
  if (fd.nama.trim().length < 5) e.nama = 'Tulis nama program minimal 5 karakter.';
  if (!fd.temuan) e.temuan = 'Pilih temuan dasar.';
  if (fd.rencana.trim().length < 10) e.rencana = 'Tulis rencana minimal 10 karakter.';
  if (!fd.penanggungJawab.trim()) e.penanggungJawab = 'Isi penanggung jawab.';
  if (!fd.tenggat) e.tenggat = 'Isi tenggat program.';
  if (fd.target.trim().length < 10) e.target = 'Tulis target minimal 10 karakter.';
  return { ...e, ...fdServer.value };
});
const fdTampil = computed(() => (fdDicoba.value ? fdSalah.value : {}));
const fdDirty = computed(() => !!(fd.nama.trim() || fd.rencana.trim() || fd.penanggungJawab.trim() || fd.target.trim() || fd.tenggat));
async function simpanDivisi() {
  fdDicoba.value = true;
  fdServer.value = {};
  fdPesan.value = '';
  if (Object.keys(fdSalah.value).length || fdSimpan.value) return;
  fdSimpan.value = true;
  try {
    await post('/unit/program', { nama: fd.nama.trim(), temuan: fd.temuan, rencana: fd.rencana.trim(), penanggungJawab: fd.penanggungJawab.trim(), target: fd.target.trim(), tenggat: fd.tenggat });
    toast.show('Program divisi tersimpan. Terlihat oleh manajemen dan tim analis di daftar program.');
    divOpen.value = false;
    await load();
  } catch (e) {
    if (e instanceof ApiError) {
      fdServer.value = e.fields;
      fdPesan.value = Object.keys(e.fields).length ? '' : e.message;
    } else fdPesan.value = 'Program divisi belum tersimpan. Periksa koneksi, lalu coba lagi.';
  } finally {
    fdSimpan.value = false;
  }
}

// ---------- Kemajuan
const kemOpen = ref(false);
const kemProgram = ref<Baris | null>(null);
function bukaKemajuan(p: Baris) {
  kemProgram.value = p;
  kemOpen.value = true;
}
const indOpen = ref(false);
const indCatatan = ref<Anggota | null>(null);
function bukaAnggota(a: Anggota) {
  indCatatan.value = a;
  indOpen.value = true;
}
async function setelahSimpan() {
  kemOpen.value = false;
  indOpen.value = false;
  await load();
}
const terakhir = (a: Anggota) => a.kemajuan[a.kemajuan.length - 1] ?? null;
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Program tindak lanjut' }]">
    <div class="flex flex-col gap-1">
      <h1 class="h1">Program tindak lanjut{{ div ? ` Divisi ${div}` : '' }}</h1>
      <p v-if="data?.versi" class="b2 muted m-0">Dari hasil versi {{ data.versi.nomor }} · terbit {{ fmtWaktuLengkap(data.versi.terbitPada).replace(/ pukul.*$/, '') }}</p>
      <p v-if="data" class="b3 muted tnum m-0">Keadaan {{ fmtWaktuLengkap(data.sekarang) }}</p>
    </div>

    <LoadState :loading="loading" :error="gagal" @retry="load(true)">
      <template v-if="data">
        <section v-if="data.keadaan === 'belum_terbit'" class="card flex flex-col gap-2" aria-labelledby="pu-belum">
          <h2 id="pu-belum" class="h2">Program tindak lanjut belum tersedia</h2>
          <p class="b2 m-0">{{ data.kalimat }}</p>
        </section>

        <template v-else>
          <section class="card flex flex-wrap items-center justify-between gap-4">
            <div class="flex flex-col gap-1" style="flex: 1 1 360px">
              <p class="b2s m-0">{{ kepala }}</p>
              <p class="b2 muted m-0">{{ teksKepala }}</p>
            </div>
            <button type="button" class="btn btn-primary" style="min-height: 44px" @click="bukaDivisi"><i class="ri-add-line" aria-hidden="true"></i>Buat program divisi</button>
          </section>

          <!-- Program organisasi untuk divisi ini -->
          <section class="card flex flex-col gap-4" aria-labelledby="pu-org">
            <div class="flex flex-col gap-1">
              <h2 id="pu-org" class="h2">Program organisasi untuk divisi Anda</h2>
              <p class="b2 muted m-0">Ditetapkan manajemen dan dibagikan ke Divisi {{ div }}. Pilih ikut, atau tidak ikut dengan alasan. Jawaban Anda terlihat oleh manajemen.</p>
            </div>
            <p v-if="!data.tawaran.length" class="b2 muted m-0">Belum ada program organisasi yang dibagikan ke divisi Anda.</p>
            <article v-for="o in data.tawaran" :key="o.id" class="section flex flex-col gap-3" :aria-labelledby="`tw-${o.id}`">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-col gap-1">
                  <h3 :id="`tw-${o.id}`" class="h3">{{ o.nama }}</h3>
                  <span v-if="o.temuan" class="b3 muted">Temuan dasar {{ o.temuan.kode }} · {{ o.temuan.judul }}</span>
                </div>
                <div class="flex flex-wrap gap-2">
                  <span class="pill" :class="PILL_PROGRAM[o.statusTampil][0]"><i :class="PILL_PROGRAM[o.statusTampil][1]" aria-hidden="true"></i>{{ PILL_PROGRAM[o.statusTampil][2] }}</span>
                  <span class="pill" :class="pillJawaban(o)[0]"><i :class="pillJawaban(o)[1]" aria-hidden="true"></i>{{ pillJawaban(o)[2] }}</span>
                </div>
              </div>
              <dl class="grid gap-3 m-0" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
                <div><dt class="b3 muted">Penanggung jawab</dt><dd class="b2 m-0">{{ o.pj.nama }}{{ o.pj.jabatan ? ` · ${o.pj.jabatan}` : '' }}</dd></div>
                <div><dt class="b3 muted">Target</dt><dd class="b2 m-0">{{ o.target }}</dd></div>
                <div>
                  <dt class="b3 muted">Tenggat</dt>
                  <dd class="b2 m-0">{{ fmtTenggat(o.tenggat) }}<span v-if="o.terlambatHari" class="b3" style="color: var(--status-alert-text)"> · lewat {{ o.terlambatHari }} hari</span></dd>
                </div>
                <div><dt class="b3 muted">Kemajuan</dt><dd class="b2 m-0">{{ o.kemajuan }}</dd></div>
              </dl>

              <template v-if="!o.andaPj && o.jawabanDivisi?.status === 'belum_menjawab'">
                <fieldset class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
                  <legend class="b2s mb-2">Apakah Divisi {{ div }} ikut program ini?</legend>
                  <div class="flex flex-wrap gap-3">
                    <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="menjawab === o.id" @click="jawab(o, true)"><i class="ri-check-line" aria-hidden="true"></i>Ikut</button>
                    <button type="button" class="btn btn-secondary" style="min-height: 44px" :aria-expanded="tolakId === o.id" @click="bukaTolak(o.id)"><i class="ri-close-line" aria-hidden="true"></i>Tidak ikut</button>
                  </div>
                </fieldset>
                <div v-if="tolakId === o.id" class="flex flex-col gap-2">
                  <label class="label" :for="`tolak-${o.id}`">Alasan tidak ikut</label>
                  <textarea :id="`tolak-${o.id}`" v-model="tolakAlasan" class="field" rows="3" maxlength="300" :class="{ 'field-error': tolakSalah }" :aria-invalid="!!tolakSalah"></textarea>
                  <span v-if="tolakSalah" class="error-text">{{ tolakSalah }}</span>
                  <span class="help flex justify-between gap-3"><span>Wajib. Terlihat oleh manajemen dan tim analis.</span><span class="tnum">{{ tolakAlasan.trim().length }} / 300</span></span>
                  <div class="flex flex-wrap gap-3">
                    <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="menjawab === o.id" @click="jawab(o, false)">Kirim jawaban</button>
                    <button type="button" class="btn btn-ghost" style="min-height: 44px" @click="tolakId = null">Batal</button>
                  </div>
                </div>
              </template>
              <p v-else-if="o.jawabanDivisi?.status === 'tidak_ikut' && o.jawabanDivisi.alasan" class="b3 m-0">Alasan Anda: "{{ o.jawabanDivisi.alasan }}"</p>
              <div v-if="o.bisaPerbarui">
                <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="bukaKemajuan(o)"><i class="ri-edit-line" aria-hidden="true"></i>Perbarui kemajuan</button>
              </div>
            </article>
          </section>

          <!-- Program divisi -->
          <section class="card flex flex-col gap-4" aria-labelledby="pu-div">
            <div class="flex flex-col gap-1">
              <h2 id="pu-div" class="h2">Program Divisi {{ div }}</h2>
              <p class="b2 muted m-0">Hanya berlaku di divisi Anda. Rencana, penanggung jawab, dan target terlihat oleh manajemen dan tim analis.</p>
            </div>
            <p v-if="!data.programDivisi.length" class="b2 muted m-0">Belum ada program divisi. Tekan "Buat program divisi" untuk menambahkan.</p>
            <article v-for="d in data.programDivisi" :key="d.id" class="section flex flex-col gap-3" :aria-labelledby="`pd-${d.id}`">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="flex flex-col gap-1">
                  <h3 :id="`pd-${d.id}`" class="h3">{{ d.nama }}</h3>
                  <span class="b3 muted">{{ d.temuan ? `Temuan dasar ${d.temuan.kode} · ${d.temuan.judul}` : 'Hasil Divisi ' + div + ' · bahan diskusi tim' }}</span>
                </div>
                <span class="pill" :class="PILL_PROGRAM[d.statusTampil][0]"><i :class="PILL_PROGRAM[d.statusTampil][1]" aria-hidden="true"></i>{{ PILL_PROGRAM[d.statusTampil][2] }}</span>
              </div>
              <p v-if="d.rencana" class="b2 m-0">{{ d.rencana }}</p>
              <dl class="grid gap-3 m-0" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
                <div><dt class="b3 muted">Penanggung jawab</dt><dd class="b2 m-0">{{ d.pj.nama }}</dd></div>
                <div><dt class="b3 muted">Target</dt><dd class="b2 m-0">{{ d.target }}</dd></div>
                <div>
                  <dt class="b3 muted">Tenggat</dt>
                  <dd class="b2 m-0">{{ fmtTenggat(d.tenggat) }}<span v-if="d.terlambatHari" class="b3" style="color: var(--status-alert-text)"> · lewat {{ d.terlambatHari }} hari</span></dd>
                </div>
                <div>
                  <dt class="b3 muted">Kemajuan</dt>
                  <dd class="m-0">
                    <div class="bar" role="img" :aria-label="`Kemajuan ${d.persen}%`"><span :style="{ width: `${d.persen}%` }"></span></div>
                    <div class="b3 mt-1">{{ d.kemajuan }}</div>
                  </dd>
                </div>
              </dl>
              <div v-if="d.bisaPerbarui">
                <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="bukaKemajuan(d)"><i class="ri-edit-line" aria-hidden="true"></i>Perbarui kemajuan</button>
              </div>
            </article>
          </section>
        </template>

        <!-- Tindak lanjut anggota tim (tidak bergantung pada terbit: catatan dibuat HR setelah terbit) -->
        <section class="card flex flex-col gap-4" aria-labelledby="pu-anggota">
          <div class="flex flex-col gap-1">
            <h2 id="pu-anggota" class="h2">Tindak lanjut anggota tim</h2>
            <p class="b2 muted m-0">Dibagikan HR manager supaya Anda bisa ikut menjalankannya. Hanya untuk anggota tim yang Anda pimpin langsung.</p>
          </div>
          <p v-if="!anggota.length" class="b2 muted m-0">Belum ada tindak lanjut anggota tim yang dibagikan kepada Anda.</p>
          <div v-else class="table-scroll relative">
            <table class="t">
              <caption class="sr-only">Tindak lanjut individu yang dibagikan ke atasan langsung</caption>
              <thead>
                <tr>
                  <th scope="col">Anggota tim</th>
                  <th scope="col">Jenis</th>
                  <th scope="col">Rencana</th>
                  <th scope="col">Penanggung jawab</th>
                  <th scope="col">Tenggat</th>
                  <th scope="col">Status</th>
                  <th scope="col">Tindakan</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in anggota" :key="a.id">
                  <td><div class="b2s">{{ a.nama }}</div><div class="b3 muted">{{ a.kode }}</div></td>
                  <td class="b2">{{ a.jenisLabel }}</td>
                  <td class="b3" style="min-width: 240px">
                    {{ a.rencana }}
                    <div v-if="terakhir(a)?.teks" class="b3 muted mt-1">Terakhir: "{{ terakhir(a)!.teks }}" · {{ terakhir(a)!.oleh }}</div>
                  </td>
                  <td class="b3">{{ pjAnggota(a.penanggungJawab) }}</td>
                  <td class="b2 tnum" style="min-width: 130px">{{ fmtTenggat(a.tenggat) }}</td>
                  <td><span class="pill" :class="PILL_INDIVIDU[a.status][0]"><i :class="PILL_INDIVIDU[a.status][1]" aria-hidden="true"></i>{{ PILL_INDIVIDU[a.status][2] }}</span></td>
                  <td><button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="bukaAnggota(a)">Perbarui kemajuan</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="b3 muted m-0">
            Anda melihat rencana tindak lanjutnya, bukan data jaringan: siapa memilih siapa, peran, atau angka. Kemajuan dan komentar Anda terlihat oleh HR manager dan tercatat di
            riwayat. Catatan ini untuk pengembangan, bukan penilaian kinerja.
          </p>
        </section>

        <section v-if="data.keadaan === 'siap'" class="section flex flex-col gap-1" aria-label="Privasi">
          <span class="b2s flex items-center gap-2"><i class="ri-shield-user-line" aria-hidden="true" style="font-size: 20px"></i>Anda hanya melihat program yang dibagikan ke Divisi {{ div }} dan program divisi Anda.</span>
          <span class="b3">Program divisi lain dan keikutsertaan divisi lain tidak ditampilkan. Target program organisasi ditulis tanpa angka internal divisi lain.</span>
        </section>
      </template>
    </LoadState>

    <!-- Buat program divisi -->
    <ModalDialog ref="divModal" :open="divOpen" :title="`Buat program Divisi ${div}`" :width="600" :dirty="fdDirty" @close="divOpen = false">
      <p class="b2 muted m-0">Hanya berlaku di divisi Anda. Terlihat oleh manajemen dan tim analis.</p>
      <ErrorSummary v-if="fdDicoba && Object.keys(fdTampil).length" :fields="fdTampil" />
      <p v-if="fdPesan" class="error-summary b2 m-0" role="alert">{{ fdPesan }}</p>
      <div>
        <label class="label" for="f-nama">Nama program</label>
        <input id="f-nama" v-model="fd.nama" class="field" maxlength="90" :class="{ 'field-error': fdTampil.nama }" :aria-invalid="!!fdTampil.nama" />
        <div v-if="fdTampil.nama" class="error-text">{{ fdTampil.nama }}</div>
      </div>
      <div>
        <label class="label" for="f-temuan">Temuan dasar</label>
        <select id="f-temuan" v-model="fd.temuan" class="field" :class="{ 'field-error': fdTampil.temuan }" :aria-invalid="!!fdTampil.temuan">
          <option v-for="t in data?.temuanDivisi ?? []" :key="t.kode" :value="t.kode">{{ t.kode }} · {{ t.judul }}</option>
          <option value="DIV">Hasil Divisi {{ div }} · bahan diskusi tim</option>
        </select>
        <div v-if="fdTampil.temuan" class="error-text">{{ fdTampil.temuan }}</div>
        <div class="help">Hanya temuan yang terlihat di hasil divisi Anda.</div>
      </div>
      <div>
        <label class="label" for="f-rencana">Rencana</label>
        <textarea id="f-rencana" v-model="fd.rencana" class="field" rows="3" maxlength="300" :class="{ 'field-error': fdTampil.rencana }" :aria-invalid="!!fdTampil.rencana"></textarea>
        <div v-if="fdTampil.rencana" class="error-text">{{ fdTampil.rencana }}</div>
      </div>
      <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
        <div>
          <label class="label" for="f-penanggungJawab">Penanggung jawab</label>
          <input id="f-penanggungJawab" v-model="fd.penanggungJawab" class="field" maxlength="80" :class="{ 'field-error': fdTampil.penanggungJawab }" :aria-invalid="!!fdTampil.penanggungJawab" />
          <div v-if="fdTampil.penanggungJawab" class="error-text">{{ fdTampil.penanggungJawab }}</div>
          <div class="help">Jabatan atau nama rekan di divisi Anda.</div>
        </div>
        <div>
          <label class="label" for="f-tenggat">Tenggat</label>
          <input id="f-tenggat" v-model="fd.tenggat" type="date" class="field" :class="{ 'field-error': fdTampil.tenggat }" :aria-invalid="!!fdTampil.tenggat" />
          <div v-if="fdTampil.tenggat" class="error-text">{{ fdTampil.tenggat }}</div>
        </div>
      </div>
      <div>
        <label class="label" for="f-target">Target</label>
        <textarea id="f-target" v-model="fd.target" class="field" rows="2" maxlength="240" :class="{ 'field-error': fdTampil.target }" :aria-invalid="!!fdTampil.target"></textarea>
        <div v-if="fdTampil.target" class="error-text">{{ fdTampil.target }}</div>
        <div class="help">Tulis yang bisa dicek. Target dinilai pada ukur ulang.</div>
      </div>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="divModal?.requestClose()">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="fdSimpan" @click="simpanDivisi"><i class="ri-save-line" aria-hidden="true"></i>{{ fdSimpan ? 'Menyimpan…' : 'Simpan program divisi' }}</button>
      </template>
    </ModalDialog>

    <FormKemajuan
      :open="kemOpen"
      :program="kemProgram ? { id: kemProgram.id, nama: kemProgram.nama, status: kemProgram.status, persen: kemProgram.persen, tenggat: kemProgram.tenggat, kemajuan: kemProgram.kemajuan } : null"
      @close="kemOpen = false"
      @saved="setelahSimpan"
    />
    <FormStatusIndividu
      :open="indOpen"
      sebagai="atasan"
      :catatan="indCatatan ? { id: indCatatan.id, label: indCatatan.nama, jenisLabel: indCatatan.jenisLabel, rencana: indCatatan.rencana, tenggat: indCatatan.tenggat, status: indCatatan.status } : null"
      @close="indOpen = false"
      @saved="setelahSimpan"
    />
  </AppShell>
</template>
