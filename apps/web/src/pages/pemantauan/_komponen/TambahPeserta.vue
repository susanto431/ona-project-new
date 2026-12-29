<script setup lang="ts">
/** MVP-C6 · Tambah peserta saat pengumpulan dijadwalkan/berjalan: isi data → periksa → hasil (undangan langsung). */
import { computed, reactive, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, post } from '@/lib/api';
import { jam, salin as salinTeks, tglPanjang } from './tipe';

type Divisi = { id: string; nama: string; departemen: { id: string; nama: string }[] };
type Hasil = {
  id: string;
  kode: string;
  nama: string;
  kanal: 'email' | 'whatsapp' | 'account';
  dijadwalkan: boolean;
  mulai: string | null;
  kirim: { status: string; waUrl: string | null } | null;
  akun: { username: string; kataSandi: string; berlakuSampai: string; tautanMasuk: string } | null;
  waktu: string;
};

const props = defineProps<{ open: boolean; selesai: number; belumSelesai: number }>();
const emit = defineEmits<{ close: []; ditambahkan: [] }>();

const unitQ = useQuery({ queryKey: ['pemantauan', 'unit-pilihan'], queryFn: () => get<{ divisi: Divisi[] }>('/admin/pemantauan/unit-pilihan'), enabled: computed(() => props.open) });
const divisi = computed(() => unitQ.data.value?.divisi ?? []);

const kosong = () => ({ nama: '', jabatan: '', divisiId: '', departemenId: '', section: '', cabang: '', email: '', whatsapp: '', level: '', tanggalMasuk: '' });
const f = reactive(kosong());
const langkah = ref<'isi' | 'periksa' | 'hasil'>('isi');
const fields = ref<Record<string, string>>({});
const pesan = ref('');
const proses = ref(false);
const hasil = ref<Hasil | null>(null);
const disalin = ref(false);

watch(
  () => props.open,
  (o) => {
    if (!o) return;
    Object.assign(f, kosong());
    langkah.value = 'isi';
    fields.value = {};
    pesan.value = '';
    hasil.value = null;
    disalin.value = false;
  },
);
watch(
  () => f.divisiId,
  () => (f.departemenId = ''),
);

const dipilih = computed(() => divisi.value.find((d) => d.id === f.divisiId) ?? null);
const departemen = computed(() => dipilih.value?.departemen ?? []);
const unitTeks = computed(() => [dipilih.value?.nama, departemen.value.find((d) => d.id === f.departemenId)?.nama, f.section.trim()].filter(Boolean).join(' · '));
const kanal = computed<'email' | 'whatsapp' | 'account'>(() => (f.email.trim() ? 'email' : f.whatsapp.trim() ? 'whatsapp' : 'account'));
const kanalTeks = computed(() =>
  kanal.value === 'email' ? 'Undangan dikirim lewat email.' : kanal.value === 'whatsapp' ? 'Undangan dikirim lewat WhatsApp Anda (antrean).' : 'Tanpa email dan WhatsApp: masuk lewat akun.',
);
const kanalIkon = computed(() => (kanal.value === 'email' ? 'ri-mail-line' : kanal.value === 'whatsapp' ? 'ri-whatsapp-line' : 'ri-key-2-line'));
const kontakTeks = computed(() => (kanal.value === 'email' ? f.email.trim() : kanal.value === 'whatsapp' ? `WhatsApp ${f.whatsapp.trim()}` : 'Tanpa email dan WhatsApp (lewat akun)'));
const undanganTeks = computed(() =>
  kanal.value === 'email'
    ? `Undangan email dengan tautan pribadi dikirim ke ${f.email.trim()}.`
    : kanal.value === 'whatsapp'
      ? 'Tautan pribadi siap dikirim lewat WhatsApp Anda.'
      : 'Username dan kata sandi awal tampil sekali setelah disimpan, untuk diberikan langsung.',
);
const LABEL: Record<string, string> = { nama: 'Nama', jabatan: 'Jabatan', divisiId: 'Divisi', departemenId: 'Departemen', email: 'Email', whatsapp: 'WhatsApp', tanggalMasuk: 'Tanggal masuk' };

function periksa() {
  const e: Record<string, string> = {};
  if (!f.nama.trim()) e.nama = 'Isi nama lengkap.';
  if (!f.jabatan.trim()) e.jabatan = 'Isi jabatan.';
  if (!f.divisiId) e.divisiId = 'Pilih divisi.';
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e.email = 'Tulis email lengkap, contoh nama@perusahaan.co.id.';
  fields.value = e;
  pesan.value = '';
  if (!Object.keys(e).length) langkah.value = 'periksa';
}

async function simpan() {
  proses.value = true;
  pesan.value = '';
  const win = kanal.value === 'whatsapp' ? window.open('', '_blank') : null;
  try {
    const r = await post<Hasil>('/admin/pemantauan/peserta', {
      nama: f.nama,
      jabatan: f.jabatan,
      divisiId: f.divisiId,
      departemenId: f.departemenId || null,
      section: f.section || null,
      cabang: f.cabang || null,
      email: f.email || null,
      whatsapp: f.whatsapp || null,
      level: f.level || null,
      tanggalMasuk: f.tanggalMasuk || null,
    });
    hasil.value = r;
    langkah.value = 'hasil';
    if (win && r.kirim?.waUrl) win.location.href = r.kirim.waUrl;
    else win?.close();
    emit('ditambahkan');
  } catch (e) {
    win?.close();
    if (e instanceof ApiError && Object.keys(e.fields).length) {
      fields.value = e.fields;
      langkah.value = 'isi';
    } else pesan.value = e instanceof ApiError ? e.message : 'Peserta belum tersimpan. Coba lagi.';
  } finally {
    proses.value = false;
  }
}

const hasilSub = computed(() => {
  const h = hasil.value;
  if (!h) return '';
  if (h.dijadwalkan) return `Undangan ikut terkirim saat survei dibuka${h.mulai ? `, ${tglPanjang(h.mulai)} pukul ${jam(h.mulai)} WIB` : ''}.`;
  if (h.kanal === 'email') return h.kirim?.status === 'email_failed' ? 'Email undangan gagal terkirim; dicoba lagi otomatis.' : `Undangan email terkirim · ${jam(h.waktu)}`;
  if (h.kanal === 'whatsapp') return 'Masuk antrean WhatsApp. Kirim lewat WhatsApp Anda, lalu tandai terkirim di Detail responden.';
  return 'Akun dibuat. Berikan langsung ke orangnya.';
});

async function salin() {
  const a = hasil.value?.akun;
  if (!a) return;
  disalin.value = await salinTeks(
    `Username: ${a.username}\nKata sandi awal: ${a.kataSandi}\nMasuk di: ${a.tautanMasuk}\nKata sandi ini berlaku sampai ${tglPanjang(a.berlakuSampai)} pukul ${jam(a.berlakuSampai)} dan wajib diganti saat pertama masuk.`,
  );
}
function lagi() {
  Object.assign(f, kosong());
  fields.value = {};
  pesan.value = '';
  hasil.value = null;
  disalin.value = false;
  langkah.value = 'isi';
}
</script>

<template>
  <ModalDialog
    :open="open"
    :title="langkah === 'isi' ? 'Tambah peserta' : langkah === 'periksa' ? `Tambahkan ${f.nama.trim()}?` : `${hasil?.nama} ditambahkan`"
    :width="langkah === 'isi' ? 800 : 640"
    :dirty="langkah !== 'hasil' && !!(f.nama || f.email || f.jabatan)"
    @close="emit('close')"
  >
    <!-- ============ ISI DATA ============ -->
    <template v-if="langkah === 'isi'">
      <p class="b2 muted m-0">Untuk pegawai yang belum ada di data saat pengumpulan dijadwalkan. Begitu disimpan, orang ini langsung diundang.</p>
      <ErrorSummary :message="pesan" :fields="fields" :labels="LABEL" />
      <div class="r-note flex items-start gap-3" role="note">
        <i class="ri-information-line" aria-hidden="true" style="font-size: 20px"></i>
        <p class="b2 tnum m-0">
          <span class="b2s">{{ selesai }} orang sudah selesai mengisi</span> dan tidak bisa lagi memilih orang ini sebagai rekan kerja. {{ belumSelesai }} orang yang belum selesai masih
          bisa. Tim analis melihat tanda "Peserta susulan" pada orang ini.
        </p>
      </div>

      <section class="flex flex-col gap-4" aria-labelledby="tp-identitas">
        <h3 id="tp-identitas" class="b2s m-0">Identitas dan posisi</h3>
        <div class="tp-grid">
          <div>
            <label class="label" for="f-nama">Nama <span class="req" aria-hidden="true">*</span></label>
            <input id="f-nama" v-model="f.nama" class="field" :class="{ 'field-error': fields.nama }" :aria-invalid="!!fields.nama" maxlength="120" autocomplete="off" />
            <p v-if="fields.nama" class="error-text m-0 mt-1">{{ fields.nama }}</p>
          </div>
          <div>
            <label class="label" for="f-jabatan">Jabatan <span class="req" aria-hidden="true">*</span></label>
            <input id="f-jabatan" v-model="f.jabatan" class="field" :class="{ 'field-error': fields.jabatan }" :aria-invalid="!!fields.jabatan" maxlength="120" placeholder="Contoh: Supervisor" />
            <p v-if="fields.jabatan" class="error-text m-0 mt-1">{{ fields.jabatan }}</p>
          </div>
          <div>
            <label class="label" for="f-divisiId">Divisi <span class="req" aria-hidden="true">*</span></label>
            <select id="f-divisiId" v-model="f.divisiId" class="field" :class="{ 'field-error': fields.divisiId }" :aria-invalid="!!fields.divisiId" aria-describedby="h-divisi">
              <option value="">Pilih divisi</option>
              <option v-for="d in divisi" :key="d.id" :value="d.id">{{ d.nama }}</option>
            </select>
            <p v-if="fields.divisiId" class="error-text m-0 mt-1">{{ fields.divisiId }}</p>
            <p id="h-divisi" class="help m-0 mt-1">Hanya divisi yang sudah ada. Divisi baru tidak bisa dibuat saat pengumpulan berjalan.</p>
          </div>
          <div>
            <label class="label" for="f-departemenId">Departemen <span class="b3 muted">(opsional)</span></label>
            <select id="f-departemenId" v-model="f.departemenId" class="field" :class="{ 'field-error': fields.departemenId }" :disabled="!departemen.length">
              <option value="">{{ !f.divisiId ? 'Pilih divisi dulu' : departemen.length ? 'Tanpa departemen' : 'Divisi ini tidak punya departemen' }}</option>
              <option v-for="d in departemen" :key="d.id" :value="d.id">{{ d.nama }}</option>
            </select>
            <p v-if="fields.departemenId" class="error-text m-0 mt-1">{{ fields.departemenId }}</p>
          </div>
          <div>
            <label class="label" for="f-section">Section <span class="b3 muted">(opsional)</span></label>
            <input id="f-section" v-model="f.section" class="field" maxlength="120" />
          </div>
          <div>
            <label class="label" for="f-cabang">Cabang <span class="b3 muted">(opsional)</span></label>
            <input id="f-cabang" v-model="f.cabang" class="field" maxlength="120" />
          </div>
        </div>
      </section>

      <section class="flex flex-col gap-4" aria-labelledby="tp-kontak">
        <div class="flex flex-col gap-1">
          <h3 id="tp-kontak" class="b2s m-0">Kontak untuk undangan</h3>
          <p class="b3 muted m-0">Isi email atau WhatsApp. Tanpa keduanya, orang ini masuk lewat akun: username dan kata sandi awal tampil setelah disimpan.</p>
        </div>
        <div class="tp-grid">
          <div>
            <label class="label" for="f-email">Email</label>
            <input id="f-email" v-model="f.email" class="field" :class="{ 'field-error': fields.email }" :aria-invalid="!!fields.email" type="email" maxlength="200" autocomplete="off" />
            <p v-if="fields.email" class="error-text m-0 mt-1">{{ fields.email }}</p>
          </div>
          <div>
            <label class="label" for="f-whatsapp">WhatsApp</label>
            <input id="f-whatsapp" v-model="f.whatsapp" class="field" :class="{ 'field-error': fields.whatsapp }" :aria-invalid="!!fields.whatsapp" type="tel" maxlength="30" placeholder="0812…" autocomplete="off" />
            <p v-if="fields.whatsapp" class="error-text m-0 mt-1">{{ fields.whatsapp }}</p>
            <p v-else class="help m-0 mt-1">Dipakai bila email kosong.</p>
          </div>
        </div>
        <p class="b2 m-0 flex items-center gap-2"><i :class="kanalIkon" style="font-size: 20px" aria-hidden="true"></i>{{ kanalTeks }}</p>
      </section>

      <details>
        <summary class="b2s" style="cursor: pointer">Kolom lain (opsional): level, tanggal masuk</summary>
        <div class="tp-grid mt-4">
          <div><label class="label" for="f-level">Level</label><input id="f-level" v-model="f.level" class="field" maxlength="60" /></div>
          <div>
            <label class="label" for="f-tanggalMasuk">Tanggal masuk</label>
            <input id="f-tanggalMasuk" v-model="f.tanggalMasuk" class="field" :class="{ 'field-error': fields.tanggalMasuk }" type="date" />
          </div>
        </div>
      </details>
    </template>

    <!-- ============ PERIKSA ============ -->
    <template v-else-if="langkah === 'periksa'">
      <ErrorSummary :message="pesan" />
      <dl class="tp-kv b2 m-0">
        <dt>Jabatan</dt>
        <dd>{{ f.jabatan.trim() }}</dd>
        <dt>Unit</dt>
        <dd>{{ unitTeks }}</dd>
        <dt>Kontak</dt>
        <dd>{{ kontakTeks }}</dd>
      </dl>
      <ul class="b2 m-0 flex flex-col gap-2 pl-5" style="list-style: disc">
        <li>{{ undanganTeks }}</li>
        <li class="tnum">Muncul di daftar rekan kerja untuk {{ belumSelesai }} orang yang belum selesai. {{ selesai }} orang yang sudah selesai tidak bisa memilihnya.</li>
        <li>Tercatat sebagai <span class="b2s">peserta susulan</span> di riwayat perubahan dan di data untuk tim analis.</li>
      </ul>
      <div class="r-warn flex items-start gap-3" role="note">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px"></i>
        <p class="b2 m-0">Periksa lagi sebelum menyimpan. Penambahan hanya bisa dibatalkan selama tautannya belum dibuka (Hapus dari pengumpulan di Detail responden).</p>
      </div>
    </template>

    <!-- ============ HASIL ============ -->
    <template v-else-if="hasil">
      <p class="b2 muted tnum m-0" role="status">{{ hasilSub }}</p>
      <div v-if="hasil.akun" class="flex flex-col gap-3">
        <p class="b2 m-0">Berikan langsung ke orangnya. <span class="b2s">Kata sandi awal hanya tampil sekali</span>; bila hilang, buat yang baru dari Detail responden.</p>
        <div class="tp-grid" style="gap: 12px">
          <div class="tp-cred"><span class="b3 muted">Username</span><code>{{ hasil.akun.username }}</code></div>
          <div class="tp-cred"><span class="b3 muted">Kata sandi awal · berlaku sampai {{ tglPanjang(hasil.akun.berlakuSampai) }}</span><code>{{ hasil.akun.kataSandi }}</code></div>
        </div>
        <div class="tp-cred"><span class="b3 muted">Tautan masuk perusahaan</span><span class="b2s" style="word-break: break-all">{{ hasil.akun.tautanMasuk }}</span></div>
        <div class="flex flex-wrap items-center gap-2">
          <button class="btn btn-secondary btn-sm" type="button" @click="salin"><i class="ri-file-copy-line" aria-hidden="true"></i>Salin username, kata sandi, dan tautan</button>
          <span v-if="disalin" class="b3s" role="status" style="color: var(--status-good-text)">Disalin</span>
        </div>
      </div>
      <div class="tp-row">
        <div class="flex flex-col" style="min-width: 0">
          <span class="b2s flex flex-wrap items-center gap-2">{{ hasil.nama }}<span class="pill pill-info">Susulan</span></span>
          <span class="b3 muted">{{ hasil.kode }} · {{ unitTeks }} · {{ f.jabatan.trim() }}</span>
        </div>
        <span class="pill pill-neutral">Belum mulai</span>
      </div>
    </template>

    <template #actions>
      <template v-if="langkah === 'isi'">
        <span class="b3 muted mr-auto self-center">ID pegawai dibuat otomatis.</span>
        <button class="btn btn-secondary" type="button" @click="emit('close')">Batal</button>
        <button class="btn btn-primary" type="button" :disabled="unitQ.isPending.value" @click="periksa">Periksa data<i class="ri-arrow-right-line" aria-hidden="true"></i></button>
      </template>
      <template v-else-if="langkah === 'periksa'">
        <button class="btn btn-secondary" type="button" :disabled="proses" @click="langkah = 'isi'"><i class="ri-arrow-left-line" aria-hidden="true"></i>Ubah data</button>
        <button class="btn btn-primary" type="button" :disabled="proses" @click="simpan">
          <i class="ri-user-add-line" aria-hidden="true"></i>{{ proses ? 'Menyimpan…' : 'Tambah dan undang' }}
        </button>
      </template>
      <template v-else>
        <RouterLink v-if="hasil" class="btn btn-ghost btn-sm mr-auto self-center" :to="`/admin/pemantauan/orang/${hasil.id}`" style="padding-left: 0">
          <i class="ri-user-line" aria-hidden="true"></i>Lihat detail responden
        </RouterLink>
        <button class="btn btn-secondary" type="button" @click="lagi"><i class="ri-user-add-line" aria-hidden="true"></i>Tambah orang lain</button>
        <button class="btn btn-primary" type="button" @click="emit('close')">Selesai</button>
      </template>
    </template>
  </ModalDialog>
</template>

<style scoped>
.tp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 16px;
}
.req {
  color: var(--status-alert-text);
}
.tp-kv {
  display: grid;
  grid-template-columns: minmax(100px, 160px) 1fr;
  gap: 8px 16px;
}
.tp-kv dt {
  color: var(--text-black-secondary);
}
.tp-kv dd {
  margin: 0;
}
.tp-cred {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 16px;
  border-radius: 8px;
  background: var(--bg-light-secondary);
}
.tp-cred code {
  font: 600 16px/24px ui-monospace, SFMono-Regular, Menlo, monospace;
}
.tp-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 12px 16px;
  border: 1px solid var(--line-grey);
  border-radius: 8px;
}
.r-note,
.r-warn {
  padding: 12px 16px;
  border-radius: 8px;
  background: var(--status-warn-bg);
  border: 1px solid var(--status-warn-line);
}
</style>
