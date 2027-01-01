<script setup lang="ts">
/** C5 · Beranda kepala divisi: persen selesai unitnya (gambar harian 18.00), tanpa nama, tanpa departemen, tanpa "sebagian". */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import GrafikHarian from '@/pages/pemantauan/_komponen/GrafikHarian.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import { ApiError, get, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { CATATAN_RILIS, KPI_TINGKAT, IKON_TINGKAT, LABEL_TINGKAT, PILL_TINGKAT, hariTglPendek, tingkatDari, jam, salin, tglPanjang, tglPendek, type Tingkat } from '@/pages/pemantauan/_komponen/tipe';

type Unit = {
  unit: string;
  perusahaan: string;
  gelombang: { status: string; mulai: string | null; tutup: string | null; ditutupPada?: string | null; sisaHari: number };
  ambang: number;
  admin: string | null;
  pengingatBerikutnya: string | null;
  anda: { status: 'selesai' | 'belum'; selesaiPada: string | null; tautan: string | null } | null;
  pesanAjakan: string;
  terlaluKecil: boolean;
  keadaan: { hari: string; pukul: string; persen: number; diundang: number; selesai: number; perlu: number; tercapai: boolean } | null;
  seri: { hari: string; persen: number; akhirPekan: boolean }[];
};

const toast = useToast();
const q = useQuery({ queryKey: ['unit', 'ringkasan'], queryFn: () => get<Unit>('/unit/ringkasan'), refetchInterval: 5 * 60_000 });
const u = computed(() => q.data.value);

const tingkat = computed<Tingkat>(() => {
  const k = u.value?.keadaan;
  if (!k || !u.value) return 'baik';
  // Persentase tepat (bukan yang dibulatkan untuk tampilan), sama dengan C1 dan dengan status "tercapai".
  return tingkatDari(k.diundang > 0 ? (k.selesai * 100) / k.diundang : 0, u.value.ambang);
});
const sisaTeks = computed(() => (!u.value ? '' : u.value.gelombang.sisaHari > 0 ? `${u.value.gelombang.sisaHari} hari lagi` : 'hari terakhir'));
const berjalan = computed(() => u.value?.gelombang.status === 'running');
// Ditutup manual: tampilkan waktu tutup sebenarnya (waves.closedAt), bukan jadwal.
const ditutupTeks = computed(() => {
  const g = u.value?.gelombang;
  if (!g || g.status !== 'closed') return '';
  const t = g.ditutupPada ?? g.tutup;
  return t ? `Ditutup ${tglPanjang(t)} pukul ${jam(t)} WIB.` : 'Pengumpulan sudah ditutup.';
});
const keadaanTeks = computed(() => {
  const k = u.value?.keadaan;
  if (!k) return 'Angka pertama tampil setelah pukul 18.00 pada hari pertama pengumpulan · diperbarui sekali sehari pukul 18.00';
  return `Keadaan ${tglPanjang(`${k.hari}T12:00:00+07:00`)} pukul ${k.pukul} WIB · diperbarui sekali sehari pukul 18.00`;
});

type InfoKey = 'selesai' | 'sisa' | 'pengingat';
const info = ref<InfoKey | null>(null);
const infoIsi = computed(() => {
  if (!info.value || !u.value) return null;
  const a = u.value.ambang;
  const M: Record<InfoKey, [string, [string, string][]]> = {
    selesai: [
      'Sudah selesai',
      [
        ['Apa yang diukur', `Persentase anggota Divisi ${u.value.unit} yang sudah menyelesaikan survei, dibulatkan.`],
        ['Batas warna', `Baik: ${a}% atau lebih. Perlu perhatian: ${a - 10}–${a - 1}%. Perlu perhatian utama: di bawah ${a - 10}%.`],
        ['Bukan ukuran kinerja', 'Angka ini hanya kelengkapan data, bukan kinerja Anda atau tim.'],
      ],
    ],
    sisa: [
      'Sisa waktu',
      [
        ['Apa yang diukur', 'Hari kalender sampai survei ditutup.'],
        ['Tanpa warna', 'Tidak ada batas baku. Admin perusahaan bisa memperpanjang jadwal.'],
      ],
    ],
    pengingat: [
      'Pengingat sistem berikutnya',
      [
        ['Apa artinya', 'Email otomatis ke yang belum selesai. WhatsApp dan akun dikirim manual oleh admin.'],
        ['Tanpa warna', 'Hanya informasi jadwal.'],
      ],
    ],
  };
  return M[info.value];
});
const toggleInfo = (k: InfoKey) => (info.value = info.value === k ? null : k);

const disalin = ref(false);
async function salinAjakan() {
  if (!u.value) return;
  disalin.value = await salin(u.value.pesanAjakan);
  if (disalin.value) toast.show('Pesan ajakan disalin. Tempel di grup tim Anda.');
}
const meminta = ref(false);
async function mintaPengingat() {
  meminta.value = true;
  try {
    const r = await post<{ admin: string[] }>('/unit/minta-pengingat');
    toast.show(`Permintaan terkirim ke admin perusahaan. ${r.admin.join(', ') || 'Admin'} mendapat notifikasi untuk mengingatkan yang belum selesai di Divisi ${u.value?.unit}.`, 8000);
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Permintaan belum terkirim. Coba lagi.');
  } finally {
    meminta.value = false;
  }
}
const priv = ref(false);
const grafikAria = computed(() => {
  const x = u.value;
  if (!x) return '';
  return `Progres selesai Divisi ${x.unit} pukul 18.00: ${x.seri.map((s) => `${tglPendek(`${s.hari}T12:00:00+07:00`)} ${s.persen}%`).join(', ')}. Batas minimal ${x.ambang}% ${x.keadaan?.tercapai ? 'sudah' : 'belum'} tercapai.`;
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda unit' }]">
    <LoadState v-if="q.isPending.value" loading />
    <div v-else-if="q.isError.value || !u" class="card flex flex-col items-start gap-2" role="alert">
      <span class="b2s flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>Data divisi belum bisa dimuat</span>
      <span class="b2">{{ (q.error.value as Error | null)?.message }} Periksa koneksi Anda, lalu coba lagi.</span>
      <button class="btn btn-secondary btn-sm" type="button" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </div>
    <template v-else>
      <!-- 0. Judul -->
      <div class="flex flex-col gap-1">
        <h1 class="h1">Pengisian survei Divisi {{ u.unit }}</h1>
        <p class="b2 muted m-0 tnum">{{ keadaanTeks }}</p>
      </div>

      <!-- Unit terlalu kecil -->
      <div v-if="u.terlaluKecil" class="card flex flex-col gap-2">
        <span class="b2s flex items-center gap-2"><i class="ri-eye-off-line" aria-hidden="true" style="font-size: 20px"></i>Unit terlalu kecil untuk ditampilkan</span>
        <span class="b2">Persentase tidak ditampilkan agar tidak bisa ditebak siapa yang sudah mengisi.<template v-if="berjalan"> Pesan ajakan tetap bisa Anda salin.</template></span>
      </div>

      <!-- 1. Banner tindakan -->
      <section v-else-if="u.keadaan && berjalan" class="card flex flex-wrap items-center justify-between gap-6" style="padding: 24px" aria-labelledby="judul-banner">
        <div class="flex flex-col gap-2" style="flex: 1 1 360px; min-width: 0">
          <h2 id="judul-banner" class="h2 tnum">
            {{ u.keadaan.tercapai ? `Batas minimal ${u.ambang}% tercapai · ${sisaTeks}` : `Perlu ${u.keadaan.perlu} orang lagi untuk mencapai ${u.ambang}% · ${sisaTeks}` }}
          </h2>
          <p class="b2 m-0">Ajak seluruh tim lewat pesan umum. Anda tidak melihat siapa yang sudah atau belum mengisi.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-secondary" type="button" @click="mintaPengingat"><i class="ri-mail-send-line" aria-hidden="true"></i>{{ meminta ? 'Mengirim…' : 'Minta admin kirim pengingat' }}</button>
          <button class="btn btn-primary" type="button" @click="salinAjakan"><i class="ri-file-copy-line" aria-hidden="true"></i>Salin pesan ajakan untuk tim</button>
        </div>
      </section>
      <div v-else-if="!u.keadaan" class="card flex flex-col gap-2">
        <span class="b2s">{{ berjalan ? 'Angka divisi belum tersedia' : u.gelombang.status === 'closed' ? 'Pengumpulan sudah ditutup' : 'Pengumpulan belum dimulai' }}</span>
        <span class="b2">
          {{
            berjalan
              ? 'Angka pertama tampil setelah pukul 18.00 hari ini. Sementara itu, Anda bisa menyalin pesan ajakan untuk tim.'
              : ditutupTeks
                ? ditutupTeks
                : u.gelombang.mulai
                ? `Pengumpulan dimulai ${tglPanjang(u.gelombang.mulai)} pukul ${jam(u.gelombang.mulai)} WIB.`
                : 'Jadwal pengumpulan belum ditetapkan admin perusahaan.'
          }}
        </span>
      </div>

      <!-- 2. Kartu angka -->
      <section v-if="u.keadaan" aria-label="Ringkasan pengisian divisi" class="flex flex-col gap-3">
        <div class="kpi-row">
          <div class="kpi flex flex-col gap-2" :class="KPI_TINGKAT[tingkat]" style="min-width: 0">
            <span class="b2s">Sudah selesai</span>
            <div class="flex flex-wrap items-center gap-2">
              <span class="h1 tnum">{{ u.keadaan.persen }}%</span>
              <span class="pill" :class="PILL_TINGKAT[tingkat]"><i :class="IKON_TINGKAT[tingkat]" aria-hidden="true"></i>{{ LABEL_TINGKAT[tingkat] }}</span>
            </div>
            <p class="b2 m-0 tnum">{{ u.keadaan.selesai }} dari {{ u.keadaan.diundang }} anggota divisi · batas minimal {{ u.ambang }}%.</p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'selesai'" aria-controls="panel-cara-membaca" @click="toggleInfo('selesai')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Sisa waktu</span>
            <span class="h1 tnum">{{ berjalan ? (u.gelombang.sisaHari > 0 ? `${u.gelombang.sisaHari} hari` : 'Hari terakhir') : 'Ditutup' }}</span>
            <p class="b2 m-0 tnum">
              <template v-if="ditutupTeks">{{ ditutupTeks }}</template>
              <template v-else>Tutup {{ tglPanjang(u.gelombang.tutup) }} pukul {{ jam(u.gelombang.tutup) }} WIB.</template>
            </p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'sisa'" aria-controls="panel-cara-membaca" @click="toggleInfo('sisa')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Pengingat sistem berikutnya</span>
            <span class="h1 tnum">{{ u.pengingatBerikutnya ? hariTglPendek(u.pengingatBerikutnya) : 'Tidak ada' }}</span>
            <p class="b2 m-0 tnum">
              {{
                u.pengingatBerikutnya
                  ? `Pukul ${jam(u.pengingatBerikutnya)} WIB, email otomatis ke yang belum selesai.`
                  : u.gelombang.status === 'closed'
                    ? 'Pengumpulan sudah ditutup.'
                    : 'Tidak ada email otomatis terjadwal sebelum pengumpulan ditutup.'
              }}
            </p>
            <button class="btn btn-ghost btn-sm self-start mt-auto" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="info === 'pengingat'" aria-controls="panel-cara-membaca" @click="toggleInfo('pengingat')">
              <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
            </button>
          </div>
        </div>
        <div v-if="infoIsi" id="panel-cara-membaca" class="card flex flex-col gap-4" role="region" aria-label="Cara membaca angka">
          <div class="flex items-center justify-between gap-3">
            <h2 class="h3 flex items-center gap-2"><i class="ri-information-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Cara membaca: {{ infoIsi[0] }}</h2>
            <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Tutup penjelasan" style="min-height: 44px; width: 44px" @click="info = null"><i class="ri-close-line" aria-hidden="true"></i></button>
          </div>
          <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
            <div v-for="it in infoIsi[1]" :key="it[0]" class="section flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
          </div>
        </div>
        <p class="b3 muted m-0 flex items-center gap-1">
          <i class="ri-information-line" aria-hidden="true" style="font-size: 16px"></i>Batas minimal {{ u.ambang }}% ditetapkan admin perusahaan<template v-if="u.admin">, {{ u.admin }}</template>.
        </p>
      </section>

      <!-- 3. Progres harian + kolom kanan -->
      <div class="flex flex-wrap items-stretch gap-6">
        <section v-if="u.keadaan" class="card flex flex-col gap-4" style="flex: 3 1 520px; min-width: 0" aria-labelledby="judul-progres">
          <div class="flex flex-col gap-1">
            <h2 id="judul-progres" class="h2">Progres harian</h2>
            <p class="b2 muted m-0">Persentase anggota yang sudah selesai, keadaan tiap hari pukul 18.00.</p>
            <CaraMembaca
              judul="Progres harian"
              :isi="[
                ['Apa yang ditampilkan', `Tiap batang = persentase anggota Divisi ${u.unit} yang sudah selesai, keadaan pukul 18.00 hari itu.`],
                ['Garis batas', `Garis putus-putus = batas minimal ${u.ambang}% yang ditetapkan admin perusahaan.`],
                ['Tanpa nama', 'Anda hanya melihat persentase. Siapa yang sudah atau belum mengisi tidak ditampilkan.'],
              ]"
            />
          </div>
          <GrafikHarian
            :items="u.seri.map((s, i) => ({ ...s, sorot: i === u!.seri.length - 1 }))"
            :ambang="u.ambang"
            :ambang-label="`Batas minimal ${u.ambang}%`"
            :keterangan="grafikAria"
          />
          <div class="flex flex-wrap gap-4 b3 muted">
            <span class="inline-flex items-center gap-2"><span aria-hidden="true" style="width: 12px; height: 12px; border-radius: 2px; background: var(--bg-primary)"></span>Hari kerja</span>
            <span class="inline-flex items-center gap-2"><span aria-hidden="true" style="width: 12px; height: 12px; border-radius: 2px; background: var(--action-soft-line)"></span>Akhir pekan</span>
            <span>Angka hari ini tampil setelah pukul 18.00.</span>
          </div>
        </section>
        <div class="flex flex-col gap-6" style="flex: 2 1 320px; min-width: 0">
          <section v-if="u.anda" class="card flex flex-col gap-3" aria-labelledby="judul-anda">
            <h2 id="judul-anda" class="h3">Pengisian Anda</h2>
            <div class="flex flex-wrap items-center gap-3">
              <span v-if="u.anda.status === 'selesai'" class="pill pill-good"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>Sudah selesai · {{ tglPendek(u.anda.selesaiPada) }}</span>
              <span v-else class="pill pill-neutral">Belum selesai</span>
              <a v-if="u.anda.tautan && berjalan" class="btn btn-secondary btn-sm" style="min-height: 44px" :href="u.anda.tautan" target="_blank" rel="noopener noreferrer"
                ><i class="ri-external-link-line" aria-hidden="true"></i>Buka tautan pribadi Anda</a
              >
            </div>
            <p class="b3 muted m-0">Anda juga responden. Jawaban Anda tidak terlihat oleh admin atau atasan.</p>
          </section>
          <section v-if="berjalan" class="card flex flex-col gap-3" aria-labelledby="judul-ajak">
            <h2 id="judul-ajak" class="h3">Pesan ajakan untuk tim</h2>
            <p class="b2 section m-0" style="white-space: pre-line">{{ u.pesanAjakan }}</p>
            <div class="flex flex-wrap items-center gap-3">
              <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="salinAjakan"><i class="ri-file-copy-line" aria-hidden="true"></i>Salin pesan</button>
              <span v-if="disalin" class="b3s inline-flex items-center gap-1" role="status"><i class="ri-check-line" aria-hidden="true" style="font-size: 16px"></i>Pesan disalin</span>
            </div>
          </section>
        </div>
      </div>

      <div class="section flex items-center gap-3" style="background: var(--bg-light)" role="note">
        <i class="ri-pie-chart-2-line" style="font-size: 20px; color: var(--text-black-secondary)" aria-hidden="true"></i>
        <span class="b2">{{ CATATAN_RILIS }}</span>
      </div>

      <!-- 4. Privasi -->
      <div class="info flex flex-col gap-2" role="note">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="b2 inline-flex items-center gap-2"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>Anda hanya melihat persentase Divisi {{ u.unit }}, tanpa nama.</span>
          <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="priv" aria-controls="privasi-lengkap" @click="priv = !priv">
            <i :class="priv ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>Kenapa tidak ada nama?
          </button>
        </div>
        <p v-if="priv" id="privasi-lengkap" class="b2 m-0">
          Siapa yang bisa membuka nama dan pilihan responden mengikuti pengaturan akses {{ u.perusahaan }} untuk survei ini. Atasan, kepala divisi, dan admin tidak melihat jawaban.
          Admin hanya melihat siapa yang sudah selesai mengisi. Kepala divisi hanya melihat persentase pengisian divisinya, tanpa nama.
        </p>
      </div>
    </template>
  </AppShell>
</template>

<style scoped>
.kpi-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 760px) { .kpi-row { grid-template-columns: minmax(0, 1fr); } }
</style>
