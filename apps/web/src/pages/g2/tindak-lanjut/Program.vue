<script setup lang="ts">
/**
 * E14 · Program tindak lanjut (papan MVP-E14), untuk manajemen, tim analis, dan HR manager (baca).
 * Satu daftar program organisasi dan divisi (US-39). Manajemen menetapkan program dari temuan + bank saran (US-38);
 * tim analis menyusun draf (US-33). Tindak lanjut per orang tidak pernah tampil di sini.
 */
import { computed, onMounted, ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import { ApiError, get, post } from '@/lib/api';
import { fmtTglPendek, fmtWaktuLengkap } from '@/lib/format';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import FormProgram from './_komponen/FormProgram.vue';
import FormKemajuan from './_komponen/FormKemajuan.vue';
import { PILL_IKUT, PILL_PROGRAM, fmtTenggat, type DrafProgram, type Keikutsertaan, type StatusProgram, type TemuanPilihan } from './_komponen/status';

type Baris = {
  id: string; jenis: 'organisasi' | 'divisi'; unitId: string | null; divisiPemilik: string | null;
  temuan: { kode: string; judul: string; dugaan: boolean } | null; saran: string | null; nama: string; rencana: string | null; target: string;
  pj: { nama: string; jabatan: string | null }; tenggat: string | null; status: 'rencana' | 'berjalan' | 'selesai'; statusTampil: StatusProgram;
  terlambatHari: number; persen: number; kemajuan: string; draf: boolean; meta: string; bisaPerbarui: boolean;
  keikutsertaan: { unitId: string; divisi: string; status: Keikutsertaan; label: string; alasan: string | null; dijawab: string | null; diingatkan: string | null }[];
};
type Res = {
  keadaan: 'siap' | 'belum_terbit'; kalimat: string | null; sekarang: string; versi: { nomor: string; terbitPada: string } | null;
  divisi: { id: string; nama: string }[]; program: Baris[]; temuan: TemuanPilihan[]; pjPilihan: { id: string; nama: string; jabatan: string | null }[];
};

const auth = useAuth();
const toast = useToast();
const peran = computed(() => auth.role);
const isMan = computed(() => peran.value === 'management');
const isAnalis = computed(() => peran.value === 'analyst');
const isHr = computed(() => peran.value === 'hr_manager');

const data = ref<Res | null>(null);
const loading = ref(true);
const gagal = ref<string | null>(null);
async function load(awal = false) {
  if (awal) loading.value = true;
  gagal.value = null;
  try {
    data.value = await get<Res>('/program');
  } catch (e) {
    gagal.value = e instanceof ApiError && e.status < 500 ? e.message : 'Periksa koneksi Anda, lalu coba lagi. Program dan kemajuan yang sudah tersimpan tetap aman.';
  } finally {
    loading.value = false;
  }
}
onMounted(() => load(true));

// ---------- angka ringkas
const semua = computed(() => data.value?.program ?? []);
const orgN = computed(() => semua.value.filter((p) => p.jenis === 'organisasi' && !p.draf).length);
const divN = computed(() => semua.value.filter((p) => p.jenis === 'divisi').length);
const drafN = computed(() => semua.value.filter((p) => p.draf).length);
const lambatN = computed(() => semua.value.filter((p) => p.statusTampil === 'terlambat').length);
const drafMenunggu = computed(() => semua.value.filter((p) => p.draf));
const kosong = computed(() => data.value?.keadaan === 'siap' && semua.value.length === 0);
const kepala = computed(() => {
  const s = `${orgN.value + divN.value} program tercatat: ${orgN.value} program organisasi dan ${divN.value} program divisi.`;
  const l = lambatN.value ? ` ${lambatN.value} terlambat.` : '';
  const d = isMan.value && drafN.value ? ` ${drafN.value} draf dari tim analis menunggu keputusan Anda.` : '';
  return s + l + d;
});

// ---------- saringan
const fJenis = ref<'semua' | 'organisasi' | 'divisi'>('semua');
const fDiv = ref('');
const chips = computed(() => [
  { k: 'semua' as const, l: `Semua · ${semua.value.length}` },
  { k: 'organisasi' as const, l: `Organisasi · ${orgN.value + drafN.value}` },
  { k: 'divisi' as const, l: `Divisi · ${divN.value}` },
]);
const baris = computed(() =>
  semua.value.filter(
    (p) =>
      (fJenis.value === 'semua' || p.jenis === fJenis.value) &&
      (!fDiv.value || (p.jenis === 'divisi' ? p.unitId === fDiv.value : p.keikutsertaan.some((k) => k.unitId === fDiv.value))),
  ),
);
const hapusSaringan = () => {
  fJenis.value = 'semua';
  fDiv.value = '';
};
const subDaftar = computed(() =>
  isAnalis.value
    ? 'Anda memantau semua program organisasi dan divisi. Draf Anda tampil sampai manajemen menetapkannya.'
    : isHr.value
      ? 'Hanya dibaca. Program ditetapkan manajemen dan kepala divisi.'
      : 'Program organisasi dan program divisi dalam satu daftar. Buka rincian untuk melihat divisi yang ikut.',
);

// ---------- rincian baris
const terbuka = ref<Set<string>>(new Set());
function toggle(id: string) {
  const s = new Set(terbuka.value);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  terbuka.value = s;
}
const ringkasIkut = (p: Baris) => {
  const n = (st: Keikutsertaan[]) => p.keikutsertaan.filter((k) => st.includes(k.status)).length;
  return `ikut ${n(['ikut', 'penyelenggara'])} · tidak ikut ${n(['tidak_ikut'])} · belum menjawab ${n(['belum_menjawab'])}`;
};
const catatanIkut = (k: Baris['keikutsertaan'][number]) =>
  k.status === 'tidak_ikut' && k.alasan ? `${k.dijawab ? fmtTglPendek(k.dijawab) : ''} · "${k.alasan}"` : k.dijawab && k.status !== 'penyelenggara' ? `Dijawab ${fmtTglPendek(k.dijawab)}` : k.diingatkan ? `Diingatkan ${fmtTglPendek(k.diingatkan)}` : '';
const mengingatkan = ref<string | null>(null);
async function ingatkan(p: Baris) {
  if (mengingatkan.value) return;
  mengingatkan.value = p.id;
  try {
    const r = await post<{ divisi: number; email: number }>(`/program/${p.id}/ingatkan`);
    toast.show(`Pengingat terkirim. ${r.email} kepala divisi yang belum menjawab menerima email berisi tautan ke program ini.`);
    await load();
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Pengingat belum terkirim. Periksa koneksi, lalu coba lagi.');
  } finally {
    mengingatkan.value = null;
  }
}

// ---------- formulir
const formOpen = ref(false);
const formDraf = ref<DrafProgram | null>(null);
function bukaForm(d: Baris | null = null) {
  formDraf.value = d ? { id: d.id, nama: d.nama, target: d.target, saran: d.saran, temuan: d.temuan, meta: d.meta, keikutsertaan: d.keikutsertaan } : null;
  formOpen.value = true;
}
async function setelahSimpan() {
  formOpen.value = false;
  kemajuanOpen.value = false;
  await load();
}
const kemajuanOpen = ref(false);
const pilihKemajuan = ref<Baris | null>(null);
function bukaKemajuan(p: Baris) {
  pilihKemajuan.value = p;
  kemajuanOpen.value = true;
}

const keterangan = computed(() => {
  const d = data.value;
  if (!d?.versi) return '';
  return `Dari hasil versi ${d.versi.nomor} · terbit ${fmtWaktuLengkap(d.versi.terbitPada).replace(/ pukul.*$/, '')}`;
});
const temuanLink = (kode: string) => (isAnalis.value ? null : `/hasil/temuan/${kode}`);
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Program tindak lanjut' }]">
    <div class="flex flex-col gap-1">
      <h1 class="h1">Program tindak lanjut</h1>
      <p v-if="keterangan" class="b2 muted m-0">{{ keterangan }}</p>
      <p v-if="data" class="b3 muted tnum m-0">Keadaan {{ fmtWaktuLengkap(data.sekarang) }}</p>
    </div>

    <LoadState :loading="loading" :error="gagal" @retry="load(true)">
      <template v-if="data">
        <!-- Belum terbit -->
        <section v-if="data.keadaan === 'belum_terbit'" class="card flex flex-col gap-2" aria-labelledby="pt-belum">
          <h2 id="pt-belum" class="h2">Program tindak lanjut belum bisa disusun</h2>
          <p class="b2 m-0">{{ data.kalimat }}</p>
        </section>

        <template v-else>
          <!-- Belum ada program -->
          <section v-if="kosong" class="card flex flex-col items-start gap-3" aria-labelledby="pt-kosong">
            <h2 id="pt-kosong" class="h2">Belum ada program tindak lanjut</h2>
            <p class="b2 m-0">
              {{
                isMan
                  ? 'Mulai dari temuan utama. Pilih satu temuan, lalu pilih program dari bank saran. Setelah Anda bagikan, kepala divisi bisa ikut atau membuat program divisinya.'
                  : isAnalis
                    ? 'Susun draf program dari temuan dan bank saran. Manajemen yang menetapkan dan membagikannya ke divisi.'
                    : 'Program ditetapkan manajemen dan kepala divisi. Daftar tampil di sini setelah program pertama dibuat.'
              }}
            </p>
            <div class="flex flex-wrap gap-3">
              <button v-if="isMan" type="button" class="btn btn-primary" style="min-height: 44px" @click="bukaForm()"><i class="ri-add-line" aria-hidden="true"></i>Tetapkan program organisasi</button>
              <button v-if="isAnalis" type="button" class="btn btn-primary" style="min-height: 44px" @click="bukaForm()"><i class="ri-draft-line" aria-hidden="true"></i>Susun draf program</button>
              <RouterLink v-if="!isAnalis" to="/hasil" class="btn btn-secondary" style="min-height: 44px"><i class="ri-pie-chart-line" aria-hidden="true"></i>Baca temuan utama</RouterLink>
            </div>
          </section>

          <template v-else>
            <!-- Kepala halaman per peran -->
            <section v-if="isMan" class="card flex flex-wrap items-center justify-between gap-4">
              <div class="flex flex-col gap-1" style="flex: 1 1 360px">
                <p class="b2s m-0">{{ kepala }}</p>
                <p class="b2 muted m-0">Program organisasi Anda tetapkan dari bank saran, lalu dibagikan ke divisi. Program divisi dibuat kepala divisi dan otomatis masuk daftar ini.</p>
              </div>
              <button type="button" class="btn btn-primary" style="min-height: 44px" @click="bukaForm()"><i class="ri-add-line" aria-hidden="true"></i>Tetapkan program organisasi</button>
            </section>
            <section v-if="isMan && drafMenunggu.length" class="flex flex-col gap-2" aria-label="Draf dari tim analis">
              <div v-for="d in drafMenunggu" :key="d.id" class="section flex flex-wrap items-center justify-between gap-3">
                <div class="flex flex-col gap-1" style="flex: 1 1 360px">
                  <span class="pill pill-neutral pill-garis self-start"><i class="ri-draft-line" aria-hidden="true"></i>Draf dari tim analis · menunggu Anda tetapkan</span>
                  <span class="b2s">{{ d.nama }}</span>
                  <span class="b3 muted">{{ d.temuan ? `Temuan dasar ${d.temuan.kode}${d.temuan.dugaan ? ' (dugaan)' : ''} · ` : '' }}{{ d.meta }}. Belum terlihat oleh kepala divisi.</span>
                </div>
                <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="bukaForm(d)">Tinjau dan tetapkan</button>
              </div>
            </section>
            <section v-if="isAnalis" class="card flex flex-wrap items-center justify-between gap-4">
              <div class="flex flex-col gap-1" style="flex: 1 1 360px">
                <p class="b2s m-0">Bantu manajemen menyusun program, lalu pantau kemajuannya.</p>
                <p class="b2 muted m-0">Anda bisa menyusun draf program organisasi. Hanya manajemen yang menetapkan program atas nama perusahaan. Draf belum terlihat oleh kepala divisi.</p>
              </div>
              <button type="button" class="btn btn-primary" style="min-height: 44px" @click="bukaForm()"><i class="ri-draft-line" aria-hidden="true"></i>Susun draf program</button>
            </section>

            <!-- Daftar program -->
            <section class="card flex flex-col gap-4" aria-labelledby="pt-daftar">
              <div class="flex flex-col gap-1">
                <h2 id="pt-daftar" class="h2">Semua program tindak lanjut</h2>
                <p class="b2 muted m-0">{{ subDaftar }}</p>
              </div>
              <div class="flex flex-wrap items-end gap-4">
                <div class="flex flex-col gap-2">
                  <span class="label" id="pt-jenis">Jenis program</span>
                  <div class="flex flex-wrap gap-2" role="group" aria-labelledby="pt-jenis">
                    <button v-for="c in chips" :key="c.k" type="button" class="chip b2" :class="{ 'chip-on': fJenis === c.k }" :aria-pressed="fJenis === c.k" @click="fJenis = c.k">{{ c.l }}</button>
                  </div>
                </div>
                <div style="min-width: 220px">
                  <label class="label" for="pt-divisi">Divisi</label>
                  <select id="pt-divisi" v-model="fDiv" class="field" style="min-height: 44px">
                    <option value="">Semua divisi</option>
                    <option v-for="d in data.divisi" :key="d.id" :value="d.id">{{ d.nama }}</option>
                  </select>
                </div>
              </div>
              <p class="b3 muted m-0" aria-live="polite">Menampilkan {{ baris.length }} dari {{ semua.length }} program</p>

              <div v-if="!baris.length" class="section flex flex-col items-start gap-2">
                <span class="b2s">Tidak ada program dengan saringan ini</span>
                <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="hapusSaringan">Tampilkan semua program</button>
              </div>
              <div v-else class="table-scroll relative">
                <table class="t">
                  <caption class="sr-only">Program tindak lanjut organisasi dan divisi</caption>
                  <thead>
                    <tr>
                      <th scope="col">Program</th>
                      <th scope="col">Penanggung jawab</th>
                      <th scope="col">Target</th>
                      <th scope="col">Tenggat</th>
                      <th scope="col">Status</th>
                      <th scope="col">Kemajuan</th>
                      <th scope="col"><span class="sr-only">Rincian</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    <template v-for="p in baris" :key="p.id">
                      <tr>
                        <td style="min-width: 240px">
                          <div class="flex flex-col gap-1">
                            <span class="b2s">{{ p.nama }}</span>
                            <span class="b3 muted">{{ p.jenis === 'organisasi' ? 'Program organisasi' : `Program divisi · ${p.divisiPemilik ?? ''}` }}</span>
                            <span v-if="p.temuan" class="b3">
                              <RouterLink v-if="temuanLink(p.temuan.kode)" :to="temuanLink(p.temuan.kode)!" class="link">Temuan {{ p.temuan.kode }}</RouterLink>
                              <template v-else>Temuan {{ p.temuan.kode }}</template>: {{ p.temuan.judul }}
                            </span>
                          </div>
                        </td>
                        <td style="min-width: 160px"><div class="b2">{{ p.pj.nama }}</div><div class="b3 muted">{{ p.pj.jabatan }}</div></td>
                        <td class="b3" style="min-width: 220px">{{ p.target }}</td>
                        <td style="min-width: 130px">
                          <div class="b2 tnum">{{ fmtTenggat(p.tenggat) }}</div>
                          <div v-if="p.terlambatHari" class="b3" style="color: var(--status-alert-text)">Lewat {{ p.terlambatHari }} hari</div>
                        </td>
                        <td><span class="pill" :class="PILL_PROGRAM[p.statusTampil][0]"><i :class="PILL_PROGRAM[p.statusTampil][1]" aria-hidden="true"></i>{{ PILL_PROGRAM[p.statusTampil][2] }}</span></td>
                        <td style="min-width: 160px">
                          <template v-if="!p.draf">
                            <div class="bar" role="img" :aria-label="`Kemajuan ${p.persen}%`"><span :style="{ width: `${p.persen}%` }"></span></div>
                            <div class="b3 mt-1">{{ p.kemajuan }}</div>
                          </template>
                          <span v-else class="b3 muted">{{ p.meta }}</span>
                        </td>
                        <td>
                          <button type="button" class="btn btn-ghost btn-icon" style="min-height: 44px; width: 44px" :aria-expanded="terbuka.has(p.id)" :aria-controls="`rinci-${p.id}`" :aria-label="`Rincian ${p.nama}`" @click="toggle(p.id)">
                            <i :class="terbuka.has(p.id) ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>
                          </button>
                        </td>
                      </tr>
                      <tr v-if="terbuka.has(p.id)" :id="`rinci-${p.id}`">
                        <td colspan="7" style="background: var(--bg-light-secondary)">
                          <div class="flex flex-col gap-3">
                            <span class="b3 muted">{{ p.meta }}</span>
                            <p v-if="p.rencana" class="b2 m-0">Rencana: {{ p.rencana }}</p>
                            <div v-if="p.jenis === 'organisasi' && p.keikutsertaan.length" class="flex flex-col gap-2">
                              <span class="b2s">Keikutsertaan divisi · {{ ringkasIkut(p) }}</span>
                              <ul class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
                                <li v-for="k in p.keikutsertaan" :key="k.unitId" class="flex flex-wrap items-center gap-2 b2">
                                  <span style="min-width: 160px">{{ k.divisi }}</span>
                                  <span class="pill" :class="PILL_IKUT[k.status][0]"><i :class="PILL_IKUT[k.status][1]" aria-hidden="true"></i>{{ PILL_IKUT[k.status][2] }}</span>
                                  <span class="b3 muted">{{ catatanIkut(k) }}</span>
                                </li>
                              </ul>
                            </div>
                            <div class="flex flex-wrap gap-3">
                              <button v-if="isMan && p.draf" type="button" class="btn btn-secondary" style="min-height: 44px" @click="bukaForm(p)">Tinjau dan tetapkan</button>
                              <button v-if="p.bisaPerbarui" type="button" class="btn btn-secondary" style="min-height: 44px" @click="bukaKemajuan(p)"><i class="ri-edit-line" aria-hidden="true"></i>Perbarui kemajuan</button>
                              <button
                                v-if="isMan && !p.draf && p.jenis === 'organisasi' && p.keikutsertaan.some((k) => k.status === 'belum_menjawab')"
                                type="button"
                                class="btn btn-ghost"
                                style="min-height: 44px"
                                :disabled="mengingatkan === p.id"
                                @click="ingatkan(p)"
                              >
                                <i class="ri-notification-3-line" aria-hidden="true"></i>Ingatkan divisi yang belum menjawab
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    </template>
                  </tbody>
                </table>
              </div>
              <p class="b3 muted m-0">Status "Terlambat" diberikan otomatis bila tenggat lewat dan program belum Selesai. Kemajuan diisi penanggung jawab.</p>
            </section>
          </template>

          <section class="section flex flex-col gap-1" aria-label="Privasi">
            <span class="b2s flex items-center gap-2"><i class="ri-shield-user-line" aria-hidden="true" style="font-size: 20px"></i>Daftar program tidak memuat nama dari data survei.</span>
            <span class="b3">
              Penanggung jawab adalah pemegang jabatan. Tindak lanjut per orang hanya ada di menu Tindak lanjut individu milik HR manager, dan tidak tampil untuk manajemen,
              tim analis, atau admin perusahaan.
            </span>
          </section>
          <section class="section flex flex-col gap-1" aria-label="Dinilai pada ukur ulang">
            <span class="b2s">Dinilai pada ukur ulang</span>
            <span class="b3">Kemajuan di halaman ini diisi penanggung jawab. Tercapai atau tidaknya target baru terlihat dari ukur ulang, dan hanya dibandingkan untuk jaringan dan pertanyaan yang sama.</span>
          </section>
        </template>
      </template>
    </LoadState>

    <FormProgram
      v-if="data"
      :open="formOpen"
      :mode="isAnalis ? 'draf' : 'tetapkan'"
      :temuan="data.temuan"
      :divisi="data.divisi"
      :pj-pilihan="data.pjPilihan"
      :draf="formDraf"
      @close="formOpen = false"
      @saved="setelahSimpan"
    />
    <FormKemajuan
      :open="kemajuanOpen"
      :program="pilihKemajuan ? { id: pilihKemajuan.id, nama: pilihKemajuan.nama, status: pilihKemajuan.status, persen: pilihKemajuan.persen, tenggat: pilihKemajuan.tenggat, kemajuan: pilihKemajuan.kemajuan } : null"
      @close="kemajuanOpen = false"
      @saved="setelahSimpan"
    />
  </AppShell>
</template>

<style scoped>
.chip { min-height: 44px; padding: 8px 16px; border: 1px solid var(--line-grey); border-radius: 999px; background: var(--bg-light); color: var(--text-black); cursor: pointer; }
.chip-on { border-color: var(--action); background: var(--action-soft); color: var(--action); font-weight: 600; }
.pill-garis { border: 1px dashed var(--color-monochrome-400); }
</style>
