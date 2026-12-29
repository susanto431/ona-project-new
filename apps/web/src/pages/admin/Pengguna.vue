<script setup lang="ts">
/** A6 · Pengguna & peran (desain MVP-A6): daftar pengguna platform, undang, kirim ulang, nonaktifkan. */
import { computed, reactive, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, get, post } from '@/lib/api';
import { fmtDateShort } from '@/lib/format';
import { useToast } from '@/stores/toast';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import { errMsg, useLoad } from './_komponen/useLoad';

type Role = 'company_admin' | 'analyst' | 'hr_manager' | 'unit_head' | 'management';
type Item = {
  roleId: string; userId: string; name: string; email: string; role: Role; roleLabel: string; unit: string | null; position: string | null; isPartner: boolean;
  expiresAt: string | null; invitedAt: string | null; deactivatedAt: string | null; status: 'active' | 'invited' | 'not_invited' | 'inactive' | 'expired'; mfa: string; isSelf: boolean;
  /** US-64: hanya untuk peran yang ditambahkan sesudah survei dibuka. */
  persetujuanPeserta: { setuju: number; tolak: number; belum: number } | null;
};
type Res = {
  companyName: string; unitHeadTitle: string; items: Item[]; hr: { used: number; max: number }; divisions: { id: string; name: string }[];
  /** G2: Manajemen perusahaan, maks. 5 orang per perusahaan. */
  management: { used: number; max: number };
  headsWithoutAccount: { unitId: string; unit: string; employeeId: string; name: string; email: string | null; position: string }[];
  /** US-64: survei sudah dibuka dan belum ada HR manager → peserta perlu dimintai persetujuan. */
  hrPerluPersetujuan: boolean;
};
type HasilUndang = { roleId: string; permintaanAkses: { peserta: number; email: number; tanpaEmail: number } | null };

const toast = useToast();
const { data, loading, error, load } = useLoad(() => get<Res>('/admin/pengguna'));
const notice = ref('');

const STATUS: Record<Item['status'], { cls: string; label: (i: Item) => string }> = {
  active: { cls: 'pill-good', label: () => 'Aktif' },
  invited: { cls: 'pill-info', label: (i) => `Undangan terkirim · ${fmtDateShort(i.invitedAt)}` },
  not_invited: { cls: 'pill-warn', label: () => 'Belum diundang' },
  inactive: { cls: 'pill-neutral', label: () => 'Nonaktif' },
  expired: { cls: 'pill-neutral', label: () => 'Berakhir' },
};
const roleSub = (i: Item) =>
  i.role === 'unit_head'
    ? 'Dari Data pegawai'
    : i.role === 'analyst' && i.isPartner
      ? `Mitra${i.expiresAt ? ` · berakhir ${fmtDateShort(i.expiresAt)}` : ''}`
      : i.role === 'analyst'
        ? 'Karyawan perusahaan'
        : i.position ?? '';

const counts = computed(() => {
  const d = data.value;
  if (!d) return { users: 0, notInvited: 0 };
  const active = d.items.filter((i) => i.status !== 'inactive' && i.status !== 'expired');
  const users = new Set(active.map((i) => i.userId)).size + d.headsWithoutAccount.length;
  const notInvited = d.items.filter((i) => i.role === 'unit_head' && i.status === 'not_invited').length + d.headsWithoutAccount.length;
  return { users, notInvited };
});
const heroStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  const t = d.unitHeadTitle.toLowerCase();
  return `${counts.value.users} pengguna. ${counts.value.notInvited ? `${counts.value.notInvited} ${t} belum diundang. ` : `Semua ${t} sudah diundang. `}${d.hr.used ? `${d.hr.used} dari maks. ${d.hr.max} HR manager.` : `HR manager belum ada (maks. ${d.hr.max} orang).`}`;
});

// ---------- Kirim (ulang) undangan ----------
const busy = ref<string | null>(null);
async function resend(i: Item) {
  busy.value = i.roleId;
  try {
    const r = await post<{ email: string; first: boolean }>(`/admin/pengguna/${i.roleId}/kirim-ulang`);
    notice.value = `Undangan ${r.first ? 'terkirim' : 'dikirim ulang'} ke ${r.email}. Tercatat di riwayat perubahan.`;
    await load(true);
  } catch (e) {
    toast.show(errMsg(e));
  } finally {
    busy.value = null;
  }
}

// ---------- Nonaktifkan ----------
const deact = ref<Item | null>(null);
const deactErr = ref('');
const deactBusy = ref(false);
async function confirmDeact() {
  if (!deact.value) return;
  deactBusy.value = true;
  deactErr.value = '';
  try {
    await post(`/admin/pengguna/${deact.value.roleId}/nonaktifkan`);
    notice.value = `${deact.value.name} dinonaktifkan sebagai ${deact.value.roleLabel}. Tercatat di riwayat perubahan.`;
    deact.value = null;
    await load(true);
  } catch (e) {
    deactErr.value = errMsg(e);
  } finally {
    deactBusy.value = false;
  }
}

// ---------- Undang ----------
const ROLES: { key: Role; label: string; desc: string }[] = [
  { key: 'analyst', label: 'Tim analis', desc: 'Menyusun kuesioner dan membaca jawaban dengan identitas peserta.' },
  { key: 'hr_manager', label: 'HR manager', desc: 'Membaca jawaban dengan identitas peserta dan hasil analisis. Maks. 2 orang.' },
  { key: 'management', label: 'Manajemen perusahaan', desc: 'Membaca hasil survei, laporan, dan program tindak lanjut seluruh perusahaan, tanpa nama peserta. Maks. 5 orang.' },
  { key: 'company_admin', label: 'Admin perusahaan', desc: 'Mengelola data pegawai, jadwal, dan pemantauan. Tidak melihat jawaban.' },
  { key: 'unit_head', label: 'Kepala unit', desc: 'Melihat persentase pengisian unitnya, tanpa nama.' },
];
const inv = reactive({ open: false, email: '', name: '', role: '' as Role | '', partner: true, end: '', unitId: '', ack: false, alasan: '' });
/** US-64: HR manager pertama sesudah survei dibuka → wajib alasan, peserta dimintai persetujuan. */
const perluAlasan = computed(() => inv.role === 'hr_manager' && !!data.value?.hrPerluPersetujuan);
const tried = ref(false);
const invBusy = ref(false);
const invMsg = ref('');
const serverFields = ref<Record<string, string>>({});
const dual = ref<{ name: string; unit: string | null } | null>(null);
function openInvite(role: Role | '' = '') {
  Object.assign(inv, { open: true, email: '', name: '', role, partner: true, end: '', unitId: '', ack: false, alasan: '' });
  tried.value = false;
  invMsg.value = '';
  serverFields.value = {};
  dual.value = null;
}
/** Kolom yang baru muncul (tanggal berakhir, unit) tidak langsung merah: galatnya tampil setelah disentuh atau dikirim ulang. */
const armed = reactive({ expiresAt: false, unitId: false });
watch(
  () => [inv.role, inv.partner],
  () => Object.assign(armed, { expiresAt: false, unitId: false }),
);
const emailBad = computed(() => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(inv.email.trim()));
const errs = computed(() => {
  const e: Record<string, string> = {};
  if (tried.value) {
    if (emailBad.value) e.email = 'Masukkan email yang valid, contoh nama@perusahaan.co.id.';
    if (!inv.name.trim()) e.name = 'Isi nama.';
    if (!inv.role) e.role = 'Pilih satu peran.';
    if (armed.expiresAt && inv.role === 'analyst' && inv.partner && !inv.end) e.expiresAt = 'Isi tanggal akses berakhir untuk mitra.';
    if (armed.unitId && inv.role === 'unit_head' && !inv.unitId) e.unitId = 'Pilih divisi.';
    if (perluAlasan.value && inv.alasan.trim().length < 10) e.alasan = 'Tulis alasan minimal 10 karakter. Alasan ini dibaca peserta di email.';
    if (dual.value && !inv.ack) e.ack = 'Centang pernyataan ini untuk melanjutkan, atau pilih orang lain.';
  }
  return { ...serverFields.value, ...e };
});
const LABELS: Record<string, string> = { email: 'Email kerja', name: 'Nama', role: 'Peran', expiresAt: 'Akses berakhir', unitId: 'Unit', alasan: 'Alasan untuk peserta', ack: 'Peran ganda' };
async function submitInvite() {
  tried.value = true;
  Object.assign(armed, { expiresAt: true, unitId: true });
  serverFields.value = {};
  invMsg.value = '';
  if (Object.keys(errs.value).length) return;
  invBusy.value = true;
  try {
    const hasil = await post<HasilUndang>('/admin/pengguna/undang', {
      email: inv.email.trim(),
      name: inv.name.trim(),
      role: inv.role,
      unitId: inv.role === 'unit_head' ? inv.unitId : null,
      isPartner: inv.role === 'analyst' ? inv.partner : false,
      expiresAt: inv.role === 'analyst' && inv.partner ? inv.end : null,
      confirmDual: !!dual.value && inv.ack,
      alasan: perluAlasan.value ? inv.alasan.trim() : null,
    });
    const pa = hasil.permintaanAkses;
    const minta = !pa
      ? ''
      : !pa.peserta
        ? ' Belum ada peserta yang mengisi, jadi tidak ada yang perlu dimintai persetujuan.'
        : ` Permintaan persetujuan dikirim ke ${pa.peserta} peserta${pa.tanpaEmail ? ` (${pa.email} lewat email, ${pa.tanpaEmail} tanpa email melihatnya di halaman Data saya)` : ''}. Data peserta yang belum setuju tetap tersembunyi dari HR manager.`;
    notice.value = `Undangan terkirim ke ${inv.email.trim().toLowerCase()} sebagai ${ROLES.find((r) => r.key === inv.role)?.label}.${minta} Tercatat di riwayat perubahan.`;
    inv.open = false;
    await load(true);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'dual_role') {
      dual.value = { name: String(e.data.name ?? inv.name), unit: (e.data.unit as string | null) ?? null };
      tried.value = false;
      return;
    }
    serverFields.value = e instanceof ApiError ? e.fields : {};
    invMsg.value = errMsg(e);
  } finally {
    invBusy.value = false;
  }
}
const today = new Date().toISOString().slice(0, 10);
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Pengaturan' }, { label: 'Pengguna & peran' }]">
    <LoadState :loading="loading" :error="error ? `Daftar pengguna belum bisa dimuat. ${error}` : null" @retry="load()">
      <template v-if="data">
        <PageHero id="a6-h" title="Pengguna & peran" :status="heroStatus">
          <template #actions>
            <button class="btn btn-primary" type="button" @click="openInvite()"><i class="ri-user-add-line" aria-hidden="true"></i>Undang pengguna</button>
          </template>
        </PageHero>

        <Notice v-if="notice" kind="good"><span>{{ notice }}</span></Notice>

        <section class="card flex flex-col gap-4" aria-labelledby="a6-list">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="a6-list" class="h2">Pengguna platform</h2>
              <p class="b2 muted m-0">Orang yang masuk ke Capture Network untuk mengelola atau membaca hasil. Responden tidak tercantum di sini.</p>
            </div>
            <span class="b3 muted tnum">{{ counts.users }} pengguna · {{ data.hr.max - data.hr.used }} slot HR manager kosong</span>
          </div>
          <div class="table-scroll relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">Nama</th>
                  <th scope="col">Peran</th>
                  <th scope="col">Unit</th>
                  <th scope="col">Verifikasi dua langkah</th>
                  <th scope="col">Status</th>
                  <th scope="col">Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="i in data.items" :key="i.roleId">
                  <td><div class="b2s">{{ i.name }}</div><div class="b3 muted">{{ i.email }}</div></td>
                  <td><div class="b2">{{ i.role === 'unit_head' ? `Kepala unit` : i.roleLabel }}</div><div class="b3 muted">{{ roleSub(i) }}</div></td>
                  <td class="b2">{{ i.unit ?? 'Semua divisi' }}</td>
                  <td class="b2">{{ i.mfa }}</td>
                  <td>
                    <span class="pill" :class="STATUS[i.status].cls">{{ STATUS[i.status].label(i) }}</span>
                    <div v-if="i.persetujuanPeserta && i.persetujuanPeserta.setuju + i.persetujuanPeserta.tolak + i.persetujuanPeserta.belum" class="b3 muted tnum" style="margin-top: 4px">
                      Persetujuan peserta: {{ i.persetujuanPeserta.setuju }} setuju · {{ i.persetujuanPeserta.tolak }} menolak · {{ i.persetujuanPeserta.belum }} belum menjawab
                    </div>
                  </td>
                  <td>
                    <span v-if="i.isSelf" class="b3 muted">Akun Anda</span>
                    <span v-else-if="i.status === 'inactive'" class="b3 muted">Dinonaktifkan {{ fmtDateShort(i.deactivatedAt) }}</span>
                    <span v-else-if="i.status === 'expired'" class="b3 muted">Undang lagi untuk memperpanjang</span>
                    <div v-else class="flex flex-wrap gap-1">
                      <button
                        v-if="i.status === 'not_invited' || i.status === 'invited'"
                        class="btn btn-ghost btn-sm"
                        type="button"
                        :aria-label="`${i.status === 'invited' ? 'Kirim ulang undangan ke' : 'Kirim undangan ke'} ${i.name}`"
                        @click="resend(i)"
                      >
                        {{ busy === i.roleId ? 'Mengirim…' : i.status === 'invited' ? 'Kirim ulang undangan' : 'Kirim undangan' }}
                      </button>
                      <button v-if="i.role !== 'unit_head'" class="btn btn-ghost btn-sm" type="button" :aria-label="`Nonaktifkan ${i.name}`" @click="(deact = i), (deactErr = '')">Nonaktifkan</button>
                      <span v-if="i.role === 'unit_head' && i.status === 'active'" class="b3 muted">Ganti lewat Data pegawai</span>
                    </div>
                  </td>
                </tr>
                <tr v-for="h in data.headsWithoutAccount" :key="h.unitId">
                  <td><div class="b2s">{{ h.name }}</div><div class="b3 muted">{{ h.email ?? 'Belum ada email' }}</div></td>
                  <td><div class="b2">Kepala unit</div><div class="b3 muted">Dari Data pegawai</div></td>
                  <td class="b2">{{ h.unit }}</td>
                  <td class="b2">Tidak wajib</td>
                  <td><span class="pill pill-warn">Belum diundang</span></td>
                  <td><RouterLink class="btn btn-ghost btn-sm" to="/admin/pegawai">Isi email di Data pegawai</RouterLink></td>
                </tr>
                <tr v-for="n in Math.max(0, data.hr.max - data.hr.used)" :key="`hr-${n}`">
                  <td><div class="b2s">{{ data.hr.used + n === 1 ? 'Belum ada HR manager' : 'Slot HR manager kedua' }}</div><div class="b3 muted">Maks. {{ data.hr.max }} orang</div></td>
                  <td><div class="b2">HR manager</div></td>
                  <td class="b2">—</td>
                  <td class="b2">Wajib</td>
                  <td><span class="pill pill-neutral">Kosong</span></td>
                  <td><button class="btn btn-ghost btn-sm" type="button" @click="openInvite('hr_manager')">Undang HR manager</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="section flex flex-wrap items-center gap-3">
            <i class="ri-information-line" style="font-size: 20px" aria-hidden="true"></i>
            <span class="b2" style="flex: 1 1 320px">
              Kepala unit ditambahkan otomatis dari pimpinan unit di Data pegawai (sebutan di perusahaan ini: {{ data.unitHeadTitle }}). Untuk mengganti orangnya, ubah di sana; akses yang lama langsung dicabut.
            </span>
            <RouterLink class="btn btn-ghost btn-sm" to="/admin/pegawai">Buka Data pegawai</RouterLink>
          </div>
        </section>

        <section class="card flex flex-col gap-4" aria-labelledby="a6-peran">
          <h2 id="a6-peran" class="h2">Yang bisa dilihat setiap peran</h2>
          <div class="table-scroll relative">
            <table class="t">
              <thead>
                <tr><th scope="col">Peran</th><th scope="col">Melihat</th><th scope="col">Verifikasi dua langkah</th><th scope="col">Jumlah</th></tr>
              </thead>
              <tbody>
                <tr><td class="b2s">Admin perusahaan</td><td class="b2">Data pegawai, jadwal, dan siapa yang sudah selesai. Tidak melihat jawaban.</td><td class="b2">Tidak wajib</td><td class="b2">Tanpa batas</td></tr>
                <tr><td class="b2s">Kepala unit</td><td class="b2">Persentase pengisian unitnya, tanpa nama. Diperbarui setiap hari pukul 18.00.</td><td class="b2">Tidak wajib</td><td class="b2">1 per unit</td></tr>
                <tr><td class="b2s">Tim analis</td><td class="b2">Jawaban dengan identitas peserta untuk analisis. Mitra memakai tanggal akses berakhir.</td><td class="b2">Wajib, kode lewat email</td><td class="b2">Tanpa batas</td></tr>
                <tr><td class="b2s">HR manager</td><td class="b2">Jawaban dengan identitas peserta dan hasil analisis. Bila ditambahkan sesudah survei dibuka, hanya melihat peserta yang menyetujui lewat email atau Data saya.</td><td class="b2">Wajib, kode lewat email</td><td class="b2 tnum">Maks. 2 orang</td></tr>
                <tr><td class="b2s">Manajemen perusahaan</td><td class="b2">Hasil survei, laporan, dan program tindak lanjut seluruh perusahaan setelah hasil terbit. Tanpa nama peserta.</td><td class="b2">Tidak wajib</td><td class="b2 tnum">Maks. {{ data.management.max }} orang</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </LoadState>

    <ModalDialog :open="inv.open" title="Undang pengguna" :width="600" @close="inv.open = false">
      <ErrorSummary v-if="tried && (Object.keys(errs).length || invMsg)" :message="invMsg || `${Object.keys(errs).length} isian perlu diperbaiki.`" :fields="errs" :labels="LABELS" />
      <div>
        <label class="label" for="f-email">Email kerja</label>
        <input id="f-email" v-model="inv.email" class="field" :class="{ 'field-error': errs.email }" type="email" autocomplete="off" @input="dual = null" />
        <div v-if="errs.email" class="error-text">{{ errs.email }}</div>
        <div v-else class="help">Undangan berisi tautan untuk membuat kata sandi (berlaku 72 jam).</div>
      </div>
      <div>
        <label class="label" for="f-name">Nama</label>
        <input id="f-name" v-model="inv.name" class="field" :class="{ 'field-error': errs.name }" type="text" autocomplete="off" />
        <div v-if="errs.name" class="error-text">{{ errs.name }}</div>
      </div>
      <fieldset id="f-role" class="flex flex-col gap-2 m-0 p-0" style="border: 0">
        <legend class="label">Peran</legend>
        <label
          v-for="r in ROLES"
          :key="r.key"
          class="flex items-start gap-3"
          :style="{ padding: '10px 12px', borderRadius: '8px', cursor: 'pointer', border: `1px solid ${inv.role === r.key ? 'var(--action)' : 'var(--line-grey)'}`, background: inv.role === r.key ? 'var(--action-soft)' : 'var(--bg-light)' }"
        >
          <input v-model="inv.role" class="check" type="radio" name="f-role" :value="r.key" style="margin-top: 2px" @change="dual = null" />
          <span><span class="b2s">{{ r.label }}</span><br /><span class="b3 muted">{{ r.desc }}</span></span>
        </label>
        <div v-if="errs.role" class="error-text">{{ errs.role }}</div>
      </fieldset>
      <div v-if="inv.role === 'analyst'" class="flex flex-col gap-3">
        <fieldset class="flex flex-wrap gap-x-6 gap-y-2 m-0 p-0" style="border: 0">
          <legend class="label">Asal</legend>
          <label class="b2 flex items-center gap-2" style="min-height: 44px"><input v-model="inv.partner" class="check" type="radio" name="f-asal" :value="false" />Karyawan perusahaan</label>
          <label class="b2 flex items-center gap-2" style="min-height: 44px"><input v-model="inv.partner" class="check" type="radio" name="f-asal" :value="true" />Mitra dari luar</label>
        </fieldset>
        <div v-if="inv.partner">
          <label class="label" for="f-expiresAt">Akses berakhir</label>
          <input id="f-expiresAt" v-model="inv.end" class="field" @blur="armed.expiresAt = true" :class="{ 'field-error': errs.expiresAt }" type="date" :min="today" />
          <div v-if="errs.expiresAt" class="error-text">{{ errs.expiresAt }}</div>
          <div v-else class="help">Setelah tanggal ini akun tidak bisa masuk.</div>
        </div>
      </div>
      <div v-if="inv.role === 'unit_head'">
        <label class="label" for="f-unitId">Unit</label>
        <select id="f-unitId" v-model="inv.unitId" class="field" @blur="armed.unitId = true" :class="{ 'field-error': errs.unitId }">
          <option value="">Pilih divisi</option>
          <option v-for="d in data?.divisions ?? []" :key="d.id" :value="d.id">{{ d.name }}</option>
        </select>
        <div v-if="errs.unitId" class="error-text">{{ errs.unitId }}</div>
        <div v-else class="help">Biasanya tidak perlu: kepala unit masuk otomatis dari Data pegawai. Email harus sama dengan di Data pegawai.</div>
      </div>
      <div v-if="perluAlasan" class="section flex flex-col gap-3" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
        <div class="flex items-start gap-2">
          <i class="ri-mail-send-line" style="font-size: 20px; color: var(--status-warn-text)" aria-hidden="true"></i>
          <span class="b2">
            <span class="b2s">Survei sudah dibuka, jadi peserta perlu dimintai persetujuan.</span><br />
            Peserta yang sudah mengisi belum diberi tahu soal HR manager. Mereka akan menerima email berisi alasan di bawah, dan data mereka baru terlihat oleh HR manager setelah mereka setuju.
          </span>
        </div>
        <div>
          <label class="label" for="f-alasan">Alasan untuk peserta <span aria-hidden="true">*</span></label>
          <textarea id="f-alasan" v-model="inv.alasan" class="field" :class="{ 'field-error': errs.alasan }" rows="3" maxlength="300" style="min-height: 88px; resize: vertical"></textarea>
          <div v-if="errs.alasan" class="error-text">{{ errs.alasan }}</div>
          <div class="help flex justify-between gap-3"><span>Contoh: HR manager baru akan memakai peta jaringan untuk menyusun program pengembangan pemimpin.</span><span class="tnum" style="flex: none">{{ inv.alasan.length }}/300</span></div>
        </div>
      </div>
      <div v-if="inv.role === 'analyst' || inv.role === 'hr_manager'" class="b3 muted flex items-center gap-2">
        <i class="ri-shield-keyhole-line" style="font-size: 16px" aria-hidden="true"></i>Peran ini membuka jawaban dengan identitas peserta, jadi saat masuk dari perangkat baru wajib memasukkan kode dari email.
      </div>
      <div v-if="dual" id="f-ack" class="section flex flex-col gap-2" role="alert" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
        <div class="flex items-start gap-2">
          <i class="ri-alert-line" style="font-size: 20px; color: var(--status-warn-text)" aria-hidden="true"></i>
          <span class="b2">
            <span class="b2s">Kepala unit ini akan bisa melihat jawaban dengan identitas peserta. Lanjutkan?</span><br />
            {{ dual.name }} adalah {{ data?.unitHeadTitle }}{{ dual.unit ? ` ${dual.unit}` : '' }}. Sebagai HR manager, ia bisa membaca jawaban dengan identitas peserta, termasuk dari anggota unitnya sendiri.
          </span>
        </div>
        <label class="b2 flex items-center gap-2" style="min-height: 44px"><input v-model="inv.ack" class="check" type="checkbox" />Saya paham dan tetap memberi peran ini</label>
        <div v-if="errs.ack" class="error-text">{{ errs.ack }}</div>
      </div>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="inv.open = false">Batal</button>
        <button class="btn btn-primary" type="button" @click="submitInvite"><i class="ri-send-plane-line" aria-hidden="true"></i>{{ invBusy ? 'Mengirim…' : 'Kirim undangan' }}</button>
      </template>
    </ModalDialog>

    <ModalDialog :open="!!deact" :title="`Nonaktifkan ${deact?.name ?? ''}?`" @close="deact = null">
      <ul class="b2 flex flex-col gap-1 m-0 pl-5" style="list-style: disc">
        <li>{{ deact?.name }} langsung keluar dari peran {{ deact?.roleLabel }} dan tidak bisa memakainya lagi.</li>
        <li>Pekerjaan yang sudah dibuat tetap tersimpan.</li>
        <li>Bisa diundang lagi nanti dengan email yang sama.</li>
      </ul>
      <div v-if="deactErr" class="error-summary b2" role="alert">{{ deactErr }}</div>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="deact = null">Batal</button>
        <button class="btn btn-danger" type="button" @click="confirmDeact">{{ deactBusy ? 'Memproses…' : 'Nonaktifkan' }}</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
