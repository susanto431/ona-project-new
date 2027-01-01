<script setup lang="ts">
/**
 * E6 · kartu "Pratinjau sesuai peran" (US-34, US-41, US-64). Isi tiap tab adalah salinan yang disusun server untuk peran itu
 * (GET /analisis/terbit/pratinjau), ditampilkan apa adanya. Halaman induk menghitung peran yang sudah dibuka.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { ApiError, get } from '@/lib/api';
import { IKON_KATEGORI, PILL_KATEGORI, angka, angka1, gabung, persen, waktuLengkap } from './format';
import TerbitTemuan from './TerbitTemuan.vue';
import type { PenerimaTerbit, PeranPembaca, Pratinjau, PratinjauAdmin, PratinjauDivisi, PratinjauPerusahaan } from './TerbitTipe';

const props = defineProps<{ penerima: PenerimaTerbit[]; jumlahDibuka: number; batas: number }>();
const emit = defineEmits<{ dibuka: [peran: PeranPembaca] }>();

const TABS: { k: PeranPembaca; label: string }[] = [
  { k: 'management', label: 'Manajemen' },
  { k: 'unit_head', label: 'Kepala divisi' },
  { k: 'hr_manager', label: 'HR manager' },
  { k: 'company_admin', label: 'Admin perusahaan' },
];
const LABEL_KAT: Record<string, string> = { baik: 'Baik', perlu_perhatian: 'Perlu perhatian', alert: 'Perlu perhatian utama' };
const tab = ref<PeranPembaca>('management');
const unit = ref('');

const q = useQuery({
  queryKey: computed(() => ['analisis', 'terbit', 'pratinjau', tab.value, tab.value === 'unit_head' ? unit.value : '']),
  queryFn: () => get<Pratinjau>(`/analisis/terbit/pratinjau?peran=${tab.value}${tab.value === 'unit_head' && unit.value ? `&unit=${encodeURIComponent(unit.value)}` : ''}`),
  // Saat divisi diganti, isi lama tetap tampil sampai isi baru tiba (pilihan divisi tidak hilang dari layar).
  placeholderData: keepPreviousData,
});
const d = computed(() => (q.data.value && q.data.value.peran === tab.value ? q.data.value : null));
watch(d, (x) => x && emit('dibuka', x.peran), { immediate: true });

const pp = computed(() => (d.value && (d.value.peran === 'management' || d.value.peran === 'hr_manager') ? (d.value as PratinjauPerusahaan) : null));
const lintasGabungan = computed(() => pp.value?.isi.tampilan.jaringan.find((j) => j.kunci === '__gabungan' || j.kunci === 'gabungan') ?? null);
const pd = computed(() => (d.value?.peran === 'unit_head' ? (d.value as PratinjauDivisi) : null));
const pa = computed(() => (d.value?.peran === 'company_admin' ? (d.value as PratinjauAdmin) : null));
const pilihanDivisi = computed({
  get: () => unit.value || pd.value?.isi?.divisiId || '',
  set: (v: string) => (unit.value = v),
});
const jumlahDivisi = computed(() => pd.value?.divisi.length ?? 0);
const kataDivisi = computed(() => (jumlahDivisi.value === 6 ? 'keenam' : `semua ${jumlahDivisi.value}`));
const errMuat = computed(() => (q.error.value instanceof ApiError ? q.error.value.message : 'Periksa koneksi, lalu coba lagi.'));

const nama = (peran: PeranPembaca) => gabung(props.penerima.filter((p) => p.peran === peran).map((p) => p.nama));
const siapa = computed(() => {
  const t = tab.value;
  if (t === 'unit_head') {
    const x = pd.value?.divisi.find((v) => v.id === pd.value?.isi?.divisiId);
    return x ? `${x.kepala ?? 'Kepala divisi'} · Kepala divisi ${x.nama}` : 'Kepala divisi';
  }
  const label = t === 'management' ? 'Manajemen perusahaan' : t === 'hr_manager' ? 'HR manager' : 'Admin perusahaan';
  const n = nama(t);
  return n ? `${n} · ${label}` : label;
});
const labelVersi = computed(() => {
  const v = d.value?.versi;
  if (!v) return '';
  return v.status === 'terbit' ? `Versi ${v.versi} · terbit ${waktuLengkap(v.terbitPada)}` : `Versi ${v.versi} · pratinjau, belum terbit`;
});
const digabungAda = computed(() => !!pp.value?.isi.tampilan.respons.perKelompok.some((k) => k.digabung));
const kaki = computed(() => {
  const t = tab.value;
  if (t === 'management') return `Agregat tanpa nama. Unit di bawah ukuran kelompok minimal digabung${digabungAda.value ? '' : ' (tidak ada di gelombang ini)'}. Asal angka tidak tampil.`;
  if (t === 'unit_head') return `Kepala divisi lain melihat divisinya sendiri dengan susunan yang sama. Ganti pilihan di atas untuk memeriksa ${kataDivisi.value} divisi.`;
  if (t === 'hr_manager') return 'Halaman hasil HR manager sama dengan manajemen, ditambah menu Data dengan identitas peserta.';
  return 'Admin tidak mengunduh laporan PDF pada layanan dengan tim analis.';
});

// Tab dengan panah kiri/kanan, Home, End (pola WAI-ARIA tabs).
const tabEls = ref<HTMLButtonElement[]>([]);
function pilih(k: PeranPembaca) {
  tab.value = k;
}
async function geser(e: KeyboardEvent, i: number) {
  const n = TABS.length;
  const j = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
  if (j < 0) return;
  e.preventDefault();
  pilih(TABS[j].k);
  await nextTick();
  tabEls.value[j]?.focus();
}
defineExpose({ pilih });
</script>

<template>
  <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="pv-judul">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex flex-col gap-1" style="flex: 1 1 420px; min-width: 0">
        <h2 id="pv-judul" class="h2">Pratinjau sesuai peran</h2>
        <p class="b2 muted m-0">Periksa apa yang akan dilihat setiap peran. Isi ini dikirim dari server sesuai hak akses, bukan disembunyikan di tampilan.</p>
      </div>
      <span class="pill pill-neutral tnum" aria-live="polite">Sudah dibuka: {{ props.jumlahDibuka }} dari 4 peran</span>
    </div>

    <div role="tablist" aria-label="Pilih peran pembaca" class="flex flex-wrap gap-2">
      <button
        v-for="(t, i) in TABS"
        :id="`pv-tab-${t.k}`"
        :key="t.k"
        ref="tabEls"
        type="button"
        role="tab"
        :class="['btn btn-sm', tab === t.k ? 'btn-secondary' : 'btn-ghost']"
        style="min-height: 44px"
        :aria-selected="tab === t.k"
        :tabindex="tab === t.k ? 0 : -1"
        aria-controls="pv-panel"
        @click="pilih(t.k)"
        @keydown="geser($event, i)"
      >
        {{ t.label }}
      </button>
    </div>

    <div id="pv-panel" role="tabpanel" :aria-labelledby="`pv-tab-${tab}`" class="flex flex-col gap-4" tabindex="0" :aria-busy="q.isFetching.value">
      <!-- memuat -->
      <div v-if="q.isPending.value || (q.isFetching.value && !d)" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
        <span class="sr-only">Memuat pratinjau</span>
        <div class="skeleton" style="height: 24px; width: 50%"></div>
        <div class="skeleton" style="height: 96px"></div>
        <div class="skeleton" style="height: 160px"></div>
      </div>

      <!-- gagal -->
      <div v-else-if="q.isError.value && !d" class="section flex flex-col items-start gap-2" role="alert">
        <span class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>Pratinjau belum bisa dimuat</span>
        <span class="b2">{{ errMuat }}</span>
        <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
      </div>

      <template v-else-if="d">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="b2s flex items-center gap-2"><i class="ri-user-line" aria-hidden="true" style="font-size: 20px"></i>{{ siapa }}</span>
          <span class="b3 muted tnum">{{ labelVersi }}</span>
        </div>

        <!-- Manajemen / HR manager -->
        <template v-if="pp">
          <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
            <div class="section flex flex-col gap-1">
              <span class="b3s muted">Tingkat respons</span>
              <span class="h3 tnum">{{ angka1(pp.ringkasan.respons.persen) }}%</span>
              <span v-if="pp.ringkasan.respons.kategori" :class="['pill self-start', PILL_KATEGORI[pp.ringkasan.respons.kategori]]">
                <i :class="IKON_KATEGORI[pp.ringkasan.respons.kategori]" aria-hidden="true"></i>{{ pp.ringkasan.respons.labelKategori }}
              </span>
            </div>
            <div class="section flex flex-col gap-1">
              <span class="b3s muted">Temuan</span>
              <span class="h3 tnum">{{ pp.isi.temuan.length }}</span>
              <span class="b3 muted">{{ pp.isi.temuan.filter((t) => t.dugaan).length }} sebagai dugaan</span>
            </div>
            <div v-if="lintasGabungan" class="section flex flex-col gap-1">
              <span class="b3s muted">Hubungan lintas divisi</span>
              <span class="h3 tnum">{{ persen(lintasGabungan.porsiLintasDivisi) }}</span>
              <span class="b3 muted">dari pasangan, gabungan 3 jaringan</span>
            </div>
            <div class="section flex flex-col gap-1">
              <span class="b3s muted">Hubungan berlapis</span>
              <span class="h3 tnum">{{ persen(pp.isi.tampilan.berlapis.porsi) }}</span>
              <span class="b3 muted">di 2 jaringan atau lebih</span>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <span class="b2s">Jaringan kerja</span>
            <div class="table-scroll" style="position: relative">
              <table class="t">
                <thead>
                  <tr>
                    <th scope="col">Jaringan</th>
                    <th scope="col" class="num">Hubungan</th>
                    <th scope="col" class="num">Lintas divisi</th>
                    <th scope="col" class="num">Hubungan dua arah</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="j in pp.isi.tampilan.jaringan" :key="j.kunci">
                    <th scope="row">{{ j.label }}</th>
                    <td class="num">{{ j.jumlahHubungan.toLocaleString('id-ID') }}</td>
                    <td class="num">{{ persen(j.porsiLintasDivisi) }}</td>
                    <td class="num">{{ persen(j.timbalBalik) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <span class="b2s">Tingkat respons per divisi</span>
            <ul class="flex flex-wrap gap-2 m-0 p-0" style="list-style: none">
              <li v-for="k in pp.isi.tampilan.respons.perKelompok" :key="k.nama" class="section flex items-center gap-2" style="padding: 8px 12px">
                <span class="b2">{{ k.nama }}<span v-if="k.digabung" class="b3 muted"> (digabung)</span></span>
                <span class="b2s tnum">{{ angka1(k.persen) }}%</span>
                <span v-if="k.kategori" :class="['pill', PILL_KATEGORI[k.kategori]]"><i :class="IKON_KATEGORI[k.kategori]" aria-hidden="true"></i>{{ LABEL_KAT[k.kategori] }}</span>
              </li>
            </ul>
          </div>

          <div class="flex flex-col gap-2">
            <span class="b2s">Temuan yang tampil</span>
            <ul v-if="pp.isi.temuan.length" class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
              <TerbitTemuan v-for="t in pp.isi.temuan" :key="t.kode" :t="t" />
            </ul>
            <p v-else class="b2 muted m-0">Belum ada temuan yang disetujui untuk peran ini. Temuan muncul di sini setelah disetujui di Validasi temuan.</p>
          </div>

          <div v-if="pp.persetujuan" class="section flex flex-col gap-1" style="background: var(--bg-light)">
            <span class="b2s flex items-center gap-2"><i class="ri-shield-user-line" aria-hidden="true" style="font-size: 20px"></i>Data dengan identitas peserta: {{ pp.persetujuan.setuju }} dari {{ pp.persetujuan.terdampak }} peserta setuju</span>
            <span class="b2 tnum">Per {{ waktuLengkap(pp.persetujuan.pada) }}: setuju {{ pp.persetujuan.setuju }} · tidak setuju {{ pp.persetujuan.tidakSetuju }} · belum menjawab {{ pp.persetujuan.belum }}.</span>
            <span class="b2">Data {{ pp.persetujuan.disembunyikan }} peserta tidak ditampilkan karena belum atau tidak menyetujui akses HR manager. Angka agregat tetap memakai semua jawaban.</span>
            <span class="b3 muted">Membuka data dengan identitas peserta wajib menulis alasan dan memasukkan kode dari email. Setiap pembukaan tercatat.</span>
          </div>
        </template>

        <!-- Kepala divisi -->
        <template v-else-if="pd">
          <div class="flex flex-col gap-1" style="max-width: 420px">
            <label class="label" for="pv-divisi">Lihat sebagai kepala divisi</label>
            <select id="pv-divisi" v-model="pilihanDivisi" class="field" style="min-height: 44px">
              <option v-for="x in pd.divisi" :key="x.id" :value="x.id">{{ x.nama }}{{ x.kepala ? ` · ${x.kepala}` : '' }}</option>
            </select>
          </div>
          <p v-if="!pd.isi" class="b2 muted m-0">Belum ada divisi untuk dipratinjau.</p>
          <template v-else>
            <div class="section flex flex-col gap-1" style="max-width: 420px">
              <span class="b3s muted">Tingkat respons Divisi {{ pd.isi.divisi }}</span>
              <span class="h3 tnum">{{ angka1(pd.isi.tampilan.respons.persen) }}%</span>
              <span class="b3 muted tnum">{{ pd.isi.tampilan.respons.selesai }} dari {{ pd.isi.tampilan.respons.diundang }} · batas {{ props.batas }}%</span>
              <span v-if="pd.isi.tampilan.respons.kategori" :class="['pill self-start', PILL_KATEGORI[pd.isi.tampilan.respons.kategori]]">
                <i :class="IKON_KATEGORI[pd.isi.tampilan.respons.kategori]" aria-hidden="true"></i>{{ LABEL_KAT[pd.isi.tampilan.respons.kategori] }}
              </span>
            </div>
            <p v-if="pd.isi.tampilan.terlaluKecil" class="info m-0">Divisi ini di bawah ukuran kelompok minimal, jadi kepala divisinya hanya melihat angka respons.</p>
            <div v-else class="table-scroll" style="position: relative">
              <table class="t">
                <thead>
                  <tr>
                    <th scope="col">Jaringan</th>
                    <th scope="col" class="num">Kerapatan interaksi dalam divisi</th>
                    <th scope="col" class="num">Median {{ jumlahDivisi }} divisi</th>
                    <th scope="col" class="num">Hubungan ke luar per anggota</th>
                    <th scope="col" class="num">Median {{ jumlahDivisi }} divisi</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="j in pd.isi.tampilan.jaringan" :key="j.kunci">
                    <th scope="row">{{ j.label }}</th>
                    <td class="num">{{ angka(j.divisi?.kerapatanDalam) }}</td>
                    <td class="num">{{ angka(j.medianKerapatan) }}</td>
                    <td class="num">{{ angka1(j.divisi?.keLuarPerAnggota) }}</td>
                    <td class="num">{{ angka1(j.medianKeLuar) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="flex flex-col gap-2">
              <span class="b2s">Temuan untuk divisi ini</span>
              <ul v-if="pd.isi.temuan.length" class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
                <TerbitTemuan v-for="t in pd.isi.temuan" :key="t.kode" :t="t" lengkap />
              </ul>
              <p v-else class="b2 muted m-0">Tidak ada temuan khusus untuk divisi ini. Kepala divisi tetap melihat angka divisinya dan pembanding median {{ jumlahDivisi }} divisi.</p>
            </div>
            <p class="b2 flex items-start gap-2 m-0">
              <i class="ri-eye-off-line" aria-hidden="true" style="font-size: 20px"></i>
              <span>Hanya Divisi {{ pd.isi.divisi }}. Divisi lain hanya muncul sebagai "median {{ jumlahDivisi }} divisi", tanpa nama divisi dan tanpa nama orang. Temuan lintas divisi menyamarkan divisi atau departemen pasangannya.</span>
            </p>
          </template>
        </template>

        <!-- Admin perusahaan -->
        <template v-else-if="pa">
          <div class="section flex items-start gap-3" style="background: var(--bg-light)">
            <i class="ri-eye-off-line" aria-hidden="true" style="font-size: 24px"></i>
            <span class="flex flex-col gap-1">
              <span class="b2s">Tidak melihat hasil</span>
              <span class="b2">
                Layanan dengan tim analis: admin perusahaan tidak membuka angka, temuan, atau laporan PDF. Ia menerima pemberitahuan bahwa hasil sudah terbit, dan berandanya menampilkan tahap "Hasil terbit · Versi {{ pa.versi.versi }}" beserta tingkat respons.
              </span>
            </span>
          </div>
          <div class="section flex flex-col gap-2">
            <span class="b3s muted">Contoh email{{ nama('company_admin') ? ` untuk ${nama('company_admin')}` : '' }}</span>
            <span class="b2s">{{ pa.email.subjek }}</span>
            <p v-for="(p, i) in pa.email.isi" :key="i" class="b2 m-0">{{ p }}</p>
          </div>
        </template>

        <p class="b3 muted m-0">{{ kaki }}</p>
      </template>
    </div>
  </section>
</template>
