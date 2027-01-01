<script setup lang="ts">
/** A2 · Data pegawai (desain MVP-A2): unggah → periksa & perbaiki → simpan; daftar; pimpinan unit; dikeluarkan. */
import { computed, reactive, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { api, ApiError, get, patch, post, put } from '@/lib/api';
import { CHANNEL_LABEL, fmtDateShort, fmtNum } from '@/lib/format';
import { useToast } from '@/stores/toast';
import contohCsv from '../../../../../docs/contoh/pegawai-contoh-nusantara.csv?raw';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import Dikeluarkan from './_komponen/Dikeluarkan.vue';
import { CHANNEL_ICON, errFields, errMsg, useLoad } from './_komponen/useLoad';

type Emp = {
  id: string; code: string; name: string; position: string; level: string | null; divisionId: string | null; division: string;
  departmentId: string | null; department: string; section: string | null; branch: string | null; email: string | null; whatsapp: string | null; joinedAt: string | null;
  channel: 'email' | 'whatsapp' | 'account'; pegawaiBaru: boolean;
};
type Div = { id: string; name: string; count: number; head: { employeeId: string; name: string; code: string; hasEmail: boolean } | null };
type ListRes = {
  pegawaiBaru: { jumlah: number; tanpaTanggal: number; batasBulan: number; acuan: string; acuanJadwal: boolean };
  unitHeadTitle: string; companyName: string; waveStatus: string; canReplace: boolean; missingHeads: string[]; branches: string[]; tanpaDivisi?: number; divisions: Div[]; employees: Emp[] };
type RowIn = { name: string; position: string; department: string; division: string; section: string; branch: string; email: string; whatsapp: string; level: string; joinedAt: string };
type Issue = { field: keyof RowIn | '_'; message: string; level: 'error' | 'warning' };
type Row = RowIn & { row: number; issues: Issue[] };
type Preview = { fileName: string; total: number; ready: number; errorRows: number; divisions: string[]; rows: Row[]; sifatKerja?: { divisi: string; nilai: SifatNilai }[] | null };
/** G2-2: sifat kerja per divisi dari lembar "Divisi" (pilihan dan arti sama dengan MVP-E3). */
type SifatNilai = 'mandiri' | 'saling' | 'melayani' | 'tidak_tahu';
const SIFAT_OPSI: [SifatNilai, string, string][] = [
  ['mandiri', 'Sebagian besar kerja mandiri di dalam divisi', 'Pekerjaan utama selesai di dalam divisi; hubungan ke divisi lain hanya sesekali.'],
  ['saling', 'Saling bergantung dengan divisi lain', 'Divisi ini rutin membutuhkan hasil kerja divisi lain, atau hasil kerjanya rutin dibutuhkan divisi lain.'],
  ['melayani', 'Melayani banyak divisi', 'Divisi pendukung yang menerima permintaan dari banyak divisi, misalnya layanan teknologi atau SDM.'],
  ['tidak_tahu', 'Tidak tahu', 'Pilih bila Anda tidak yakin. Kepala divisi yang mengisinya saat konfirmasi.'],
];

const toast = useToast();
const { data, loading, error, load } = useLoad(() => get<ListRes>('/admin/pegawai'));

// ---------- Unggah & pratinjau ----------
const fileInput = ref<HTMLInputElement | null>(null);
const checking = ref(false);
const fileErr = ref('');
const preview = ref<Preview | null>(null);
const edits = reactive<Record<number, Partial<RowIn>>>({});
const fixed = reactive<Record<number, boolean>>({});
const fixErr = reactive<Record<number, string>>({});
const allowNew = ref<string[]>([]);
const tried = ref(false);
const saving = ref(false);
const saveErr = ref('');
const savedNotice = ref('');

function pickFile() {
  fileInput.value?.click();
}
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  fileErr.value = '';
  savedNotice.value = '';
  if (/\.xlsm$/i.test(f.name)) {
    fileErr.value = 'Berkas .xlsm (berisi makro) tidak diterima. Simpan ulang sebagai .xlsx atau .csv.';
    return;
  }
  if (!/\.(xlsx|csv)$/i.test(f.name)) {
    fileErr.value = 'Format berkas harus .xlsx atau .csv.';
    return;
  }
  if (f.size > 5 * 1024 * 1024) {
    fileErr.value = 'Berkas lebih dari 5 MB.';
    return;
  }
  checking.value = true;
  try {
    const fd = new FormData();
    fd.append('file', f);
    setPreview(await api<Preview>('/admin/pegawai/pratinjau', { method: 'POST', body: fd }));
  } catch (err) {
    fileErr.value = errMsg(err);
  } finally {
    checking.value = false;
  }
}
function setPreview(p: Preview) {
  preview.value = p;
  for (const k of Object.keys(edits)) delete edits[Number(k)];
  for (const k of Object.keys(fixed)) delete fixed[Number(k)];
  for (const k of Object.keys(fixErr)) delete fixErr[Number(k)];
  for (const k of Object.keys(origDiv)) delete origDiv[Number(k)];
  for (const k of Object.keys(sifat)) delete sifat[k];
  for (const k of Object.keys(sifatBerkas)) delete sifatBerkas[k];
  for (const x of p.sifatKerja ?? []) {
    const nama = p.divisions.find((d) => d.toLowerCase() === x.divisi.toLowerCase()) ?? x.divisi;
    sifatBerkas[nama] = x.nilai;
  }
  for (const r of p.rows) origDiv[r.row] = r.division;
  tried.value = false;
  saveErr.value = '';
  for (const r of p.rows) {
    if (r.issues.length) edits[r.row] = Object.fromEntries(r.issues.filter((i) => i.field !== '_').map((i) => [i.field, r[i.field as keyof RowIn]]));
  }
}
const problemRows = computed(() => preview.value?.rows.filter((r) => r.issues.length) ?? []);
const errorRowsLeft = computed(() => problemRows.value.filter((r) => r.issues.some((i) => i.level === 'error') && !fixed[r.row]).length);
const readyCount = computed(() => (preview.value ? preview.value.total - errorRowsLeft.value : 0));

const knownDivs = computed(() => {
  const existing = (data.value?.divisions ?? []).map((d) => d.name);
  return existing.length ? existing : preview.value?.divisions ?? [];
});
function divOptions(r: Row) {
  const own = (origDiv[r.row] ?? r.division).toLowerCase();
  return knownDivs.value.filter((d) => d.toLowerCase() !== own);
}
/** Contoh pencarian dari data perusahaan aktif sendiri. */
const searchHint = computed(() => {
  const e = data.value?.employees?.[0];
  return e ? `mis. ${e.name.split(' ')[0]} atau ${e.code}` : 'Cari nama atau ID';
});
const NEW = '__baru__';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function waOk(v: string) {
  const t = v.trim();
  if (!/^[+\d][\d\s().-]*$/.test(t)) return false;
  const d = t.replace(/\D/g, '');
  const n = d.startsWith('62') ? d : d.startsWith('0') ? `62${d.slice(1)}` : '';
  return /^628\d{7,12}$/.test(n);
}
/** US-63: panel "Cara membaca" untuk penanda pegawai baru. */
const infoBaru = ref(false);
const FIELD_LABEL: Record<string, string> = { section: 'Section', name: 'Nama', email: 'Email', whatsapp: 'Nomor WhatsApp', division: 'Divisi', joinedAt: 'Tanggal masuk', position: 'Posisi', department: 'Departemen', branch: 'Cabang', level: 'Level' };

/** Divisi asli dari berkas per baris (opsi "tetap sebagai divisi baru" hanya untuk nama ini). */
const origDiv = reactive<Record<number, string>>({});

/** Sifat kerja per divisi (lembar "Divisi"): nilai dari berkas dan nilai di layar. */
const sifatBerkas = reactive<Record<string, SifatNilai>>({});
const sifat = reactive<Record<string, SifatNilai>>({});
const sifatRows = computed(() => {
  const p = preview.value;
  if (!p) return [];
  const n = new Map<string, number>();
  for (const r of p.rows) if (r.division) n.set(r.division, (n.get(r.division) ?? 0) + 1);
  return [...n.entries()].map(([nama, jumlah]) => {
    const v = sifat[nama] ?? sifatBerkas[nama] ?? 'tidak_tahu';
    const ket = v === 'tidak_tahu' ? 'Ditanyakan ke kepala divisi selama pengumpulan.' : v !== (sifatBerkas[nama] ?? 'tidak_tahu') ? 'Diubah di layar.' : 'Dari berkas.';
    return { nama, jumlah, ket };
  });
});
// Divisi baru dari perbaikan baris ikut mendapat nilai awal (dari berkas, atau "Tidak tahu").
watch(sifatRows, (rs) => {
  for (const d of rs) if (!(d.nama in sifat)) sifat[d.nama] = sifatBerkas[d.nama] ?? 'tidak_tahu';
}, { immediate: true });

function applyFix(r: Row) {
  const e = edits[r.row] ?? {};
  const all = preview.value!.rows;
  const next = { ...r, ...e };
  if (e.division === NEW) next.division = origDiv[r.row] ?? r.division;
  let msg = '';
  if ('name' in e && !next.name.trim()) msg = 'Nama wajib diisi.';
  if (!msg && 'position' in e && !next.position.trim()) msg = 'Posisi wajib diisi.';
  if (!msg && 'email' in e && next.email.trim()) {
    const v = next.email.trim().toLowerCase();
    const other = all.find((x) => x.row !== r.row && x.email.trim().toLowerCase() === v);
    if (!EMAIL_RE.test(v)) msg = 'Format email belum benar, mis. nama@perusahaan.co.id.';
    else if (other) msg = `Email ini milik ${other.name}. Isi email ${r.name.split(' ')[0]} sendiri, atau kosongkan.`;
  }
  if (!msg && 'whatsapp' in e && next.whatsapp.trim() && !waOk(next.whatsapp)) msg = 'Nomor WhatsApp tidak valid, mis. 0812-3456-7890.';
  if (!msg && 'division' in e && (!e.division || e.division === r.division)) msg = 'Pilih salah satu divisi.';
  if (msg) {
    fixErr[r.row] = msg;
    return;
  }
  delete fixErr[r.row];
  if (e.division === NEW) {
    const d = origDiv[r.row] ?? r.division;
    if (!allowNew.value.includes(d)) allowNew.value.push(d);
    Object.assign(r, { ...e, division: d, email: (next.email ?? '').trim().toLowerCase() });
  } else {
    const d = origDiv[r.row];
    // Divisi baru yang tadinya diizinkan tidak lagi dipakai baris lain → cabut izinnya.
    if (d && 'division' in e && !preview.value!.rows.some((x) => x.row !== r.row && x.division === d)) allowNew.value = allowNew.value.filter((x) => x !== d);
    Object.assign(r, { ...e, email: (next.email ?? '').trim().toLowerCase() });
  }
  fixed[r.row] = true;
}

async function save() {
  tried.value = true;
  saveErr.value = '';
  if (errorRowsLeft.value > 0) return;
  saving.value = true;
  try {
    const rows = preview.value!.rows.map(({ issues: _i, ...rest }) => rest);
    const sifatKerja = sifatRows.value.map((d) => ({ divisi: d.nama, nilai: sifat[d.nama] ?? 'tidak_tahu' }));
    const r = await post<{ saved: number; divisions: number; autoHeads: string[] }>('/admin/pegawai/terapkan', { rows, allowNewDivisions: allowNew.value, sifatKerja });
    preview.value = null;
    allowNew.value = [];
    savedNotice.value = `${fmtNum(r.saved)} pegawai tersimpan di ${r.divisions} divisi.${r.autoHeads.length ? ` Pimpinan ditetapkan otomatis dari posisi: ${r.autoHeads.join('; ')}.` : ''}`;
    await load(true);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'rows_invalid' && Array.isArray((e.data as { rows?: unknown }).rows)) {
      setPreview(e.data as unknown as Preview);
      tried.value = true;
    }
    saveErr.value = errMsg(e);
  } finally {
    saving.value = false;
  }
}
function cancelPreview() {
  preview.value = null;
  allowNew.value = [];
}

function download(name: string, text: string) {
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/**
 * Templat (keputusan PO 28 Des 2026). Wajib: Name, Email, Position (Email boleh kosong bila WhatsApp diisi).
 * No hanya nomor urut; ID pegawai dibuat aplikasi. Tiga kolom terakhir opsional tambahan.
 */
const TEMPLATE = 'No,Name,Email,Position,Division,Department,Section,Cabang,WhatsApp,Level,Tanggal masuk\n1,Nama Lengkap,nama@perusahaan.co.id,Staf,Divisi,Departemen,Section,Jakarta,0812-3456-7890,Staf,2024-01-15\n';
/** Filter divisi: pegawai tanpa divisi. */
const TANPA_DIV = '__tanpa__';

// ---------- Daftar ----------
const q = ref('');
const fDiv = ref('');
const fCab = ref('');
const page = ref(1);
const PER = 20;
const words = (t: string) => t.toLowerCase().split(/[\s.\-_/]+/).filter(Boolean);
const filtered = computed(() => {
  const qs = words(q.value);
  return (data.value?.employees ?? []).filter((e) => {
    if (fDiv.value === TANPA_DIV ? !!e.divisionId : fDiv.value && e.divisionId !== fDiv.value) return false;
    if (fCab.value && e.branch !== fCab.value) return false;
    if (!qs.length) return true;
    const ws = [...words(e.name), ...words(e.code)];
    return qs.every((w) => ws.some((x) => x.startsWith(w)));
  });
});
watch([q, fDiv, fCab], () => (page.value = 1));
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / PER)));
const shown = computed(() => filtered.value.slice((page.value - 1) * PER, page.value * PER));
const isFiltered = computed(() => !!(q.value.trim() || fDiv.value || fCab.value));
const exEmployees = computed(() => (data.value?.employees ?? []).map((e) => ({ id: e.id, code: e.code, name: e.name, division: e.division })));

// ---------- Ubah satu pegawai ----------
const edit = ref<Emp | null>(null);
const ef = reactive({ name: '', position: '', section: '', branch: '', email: '', whatsapp: '', level: '' });
const efErr = ref<Record<string, string>>({});
const efMsg = ref('');
const efSaving = ref(false);
function openEdit(e: Emp) {
  edit.value = e;
  Object.assign(ef, { name: e.name, position: e.position, section: e.section ?? '', branch: e.branch ?? '', email: e.email ?? '', whatsapp: e.whatsapp ?? '', level: e.level ?? '' });
  efErr.value = {};
  efMsg.value = '';
}
async function saveEdit() {
  if (!edit.value) return;
  efErr.value = {};
  efMsg.value = '';
  const fe: Record<string, string> = {};
  if (!ef.name.trim()) fe.name = 'Nama wajib diisi.';
  if (!ef.position.trim()) fe.position = 'Posisi wajib diisi.';
  if (ef.email.trim() && !EMAIL_RE.test(ef.email.trim())) fe.email = 'Format email belum benar, mis. nama@perusahaan.co.id.';
  if (ef.whatsapp.trim() && !waOk(ef.whatsapp)) fe.whatsapp = 'Nomor WhatsApp tidak valid, mis. 0812-3456-7890.';
  if (Object.keys(fe).length) {
    efErr.value = fe;
    return;
  }
  efSaving.value = true;
  try {
    await patch(`/admin/pegawai/${edit.value.id}`, {
      name: ef.name.trim(), position: ef.position.trim(), section: ef.section.trim() || null, branch: ef.branch.trim() || null, email: ef.email.trim() || null,
      whatsapp: ef.whatsapp.trim() || null, level: ef.level.trim() || null,
    });
    toast.show(`Data ${ef.name.trim()} tersimpan.`);
    edit.value = null;
    await load(true);
  } catch (e) {
    efErr.value = errFields(e);
    efMsg.value = errMsg(e);
  } finally {
    efSaving.value = false;
  }
}

// ---------- Pimpinan unit ----------
const TITLES = ['Kepala divisi', 'Kepala departemen', 'Head of function'];
const title = ref('');
watch(data, (d) => d && !title.value && (title.value = d.unitHeadTitle), { immediate: true });
const titleSaving = ref(false);
async function saveTitle() {
  titleSaving.value = true;
  try {
    await put('/admin/perusahaan/sebutan', { unitHeadTitle: title.value });
    toast.show(`Sebutan pimpinan unit disimpan: ${title.value}.`);
    await load(true);
  } catch (e) {
    toast.show(errMsg(e));
  } finally {
    titleSaving.value = false;
  }
}
const headFor = ref<Div | null>(null);
const headPick = ref('');
const headErr = ref('');
const headSaving = ref(false);
const headMembers = computed(() => (headFor.value ? (data.value?.employees ?? []).filter((e) => e.divisionId === headFor.value!.id) : []));
function openHead(d: Div) {
  headFor.value = d;
  headPick.value = d.head?.employeeId ?? '';
  headErr.value = '';
}
async function saveHead() {
  if (!headPick.value) {
    headErr.value = `Pilih ${data.value!.unitHeadTitle.toLowerCase()}.`;
    return;
  }
  headSaving.value = true;
  try {
    const r = await put<{ hasEmail: boolean }>(`/admin/unit/${headFor.value!.id}/kepala`, { employeeId: headPick.value });
    const name = headMembers.value.find((m) => m.id === headPick.value)?.name ?? '';
    toast.show(r.hasEmail ? `${name} ditetapkan. Kirim undangan dari Pengguna & peran.` : `${name} ditetapkan. Isi emailnya agar bisa diundang.`);
    headFor.value = null;
    await load(true);
  } catch (e) {
    headErr.value = errFields(e).employeeId ?? errMsg(e);
  } finally {
    headSaving.value = false;
  }
}

const heroStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  if (preview.value) {
    return errorRowsLeft.value
      ? `${fmtNum(preview.value.total)} baris dibaca dari berkas Anda. Perbaiki baris yang bermasalah, lalu simpan.`
      : `${fmtNum(preview.value.total)} baris siap. Simpan untuk menyelesaikan langkah ini.`;
  }
  if (!d.employees.length) return 'Belum ada data pegawai. Unggah berkas .xlsx atau .csv sesuai templat.';
  if (d.missingHeads.length) return `${fmtNum(d.employees.length)} pegawai tersimpan. ${d.missingHeads.length} divisi belum punya ${d.unitHeadTitle.toLowerCase()}: ${d.missingHeads.join(', ')}.`;
  if (!d.canReplace) return `${fmtNum(d.employees.length)} pegawai di ${d.divisions.length} divisi. Survei sudah dijadwalkan, jadi data diambil saat penjadwalan.`;
  return `${fmtNum(d.employees.length)} pegawai di ${d.divisions.length} divisi tersimpan. Langkah berikutnya: jadwal dan akses responden.`;
});
</script>

<template>
  <AppShell :breadcrumb="[{ label: 'Beranda', to: '/admin' }, { label: 'Data pegawai' }]">
    <LoadState :loading="loading" :error="error" @retry="load()">
      <template v-if="data">
        <PageHero id="a2-h" eyebrow="Persiapan langkah 1 dari 5" title="Data pegawai" :status="heroStatus">
          <template v-if="!preview && data.employees.length && !data.missingHeads.length && data.canReplace" #actions>
            <RouterLink class="btn btn-primary" to="/admin/jadwal">Lanjutkan ke Jadwal &amp; akses<i class="ri-arrow-right-s-line" aria-hidden="true"></i></RouterLink>
          </template>
        </PageHero>

        <Notice v-if="savedNotice" kind="good"><span>{{ savedNotice }}</span> <span class="muted">Kolom divisi, departemen, posisi, dan cabang kini menjadi filter pencarian rekan bagi responden.</span></Notice>
        <Notice v-if="!data.canReplace" kind="info">
          <span><span class="b2s">Data pegawai terkunci untuk diganti.</span> Survei sudah {{ data.waveStatus === 'scheduled' ? 'dijadwalkan; batalkan jadwal dulu bila perlu mengganti berkas' : 'berjalan; perbaiki kontak per orang dengan tombol Ubah atau dari Pemantauan' }}.</span>
        </Notice>
        <Notice v-if="preview && errorRowsLeft > 0" :kind="tried ? 'alert' : 'warn'">
          <span class="b2s tnum">{{ tried ? `${errorRowsLeft} baris perlu diperbaiki. Data belum disimpan.` : `${errorRowsLeft} baris perlu diperbaiki sebelum disimpan.` }}</span>
          <a class="link b2" href="#a2-masalah">Lihat dan perbaiki</a>
        </Notice>
        <Notice v-if="saveErr && !(preview && errorRowsLeft > 0)" kind="alert"><span>{{ saveErr }}</span></Notice>

        <!-- Unggah -->
        <section v-if="data.canReplace" class="card flex flex-col gap-4" aria-labelledby="a2-unggah">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="a2-unggah" class="h2">{{ data.employees.length ? 'Ganti dengan berkas baru' : 'Unggah berkas pegawai' }}</h2>
              <p class="b3 muted m-0">
                Kolom: No, Name, Email, Position, Division, Department, Section, Cabang, lalu WhatsApp, Level, Tanggal masuk. Wajib diisi: Name, Email, Position;
                Email boleh kosong bila WhatsApp diisi. Kolom lain boleh kosong. No hanya nomor urut; ID pegawai dibuat otomatis. Maks. 5 MB. Berkas tidak disimpan.
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <a class="btn btn-ghost btn-sm" href="/api/admin/pegawai/templat.xlsx" download="templat-data-pegawai.xlsx"><i class="ri-download-2-line" aria-hidden="true"></i>Unduh templat .xlsx</a>
              <button class="btn btn-ghost btn-sm" type="button" @click="download('templat-data-pegawai.csv', TEMPLATE)"><i class="ri-file-text-line" aria-hidden="true"></i>Templat .csv</button>
              <button class="btn btn-ghost btn-sm" type="button" @click="download('contoh-data-pegawai.csv', contohCsv)"><i class="ri-file-list-3-line" aria-hidden="true"></i>Unduh contoh data</button>
            </div>
          </div>
          <input ref="fileInput" type="file" accept=".xlsx,.csv" class="sr-only" aria-label="Pilih berkas pegawai" @change="onFile" />
          <div v-if="checking" class="section flex flex-col gap-2" role="status">
            <span class="b2">Memeriksa berkas…</span>
            <div class="bar"><span style="width: 60%"></span></div>
          </div>
          <div v-else-if="preview" class="section flex flex-wrap items-center gap-3">
            <i class="ri-file-excel-2-line" style="font-size: 24px; color: var(--status-good-text)" aria-hidden="true"></i>
            <div style="flex: 1 1 180px; min-width: 0">
              <div class="b2s">{{ preview.fileName }}</div>
              <div class="b3 muted tnum">{{ fmtNum(preview.total) }} baris · belum disimpan</div>
            </div>
            <button class="btn btn-ghost btn-sm" type="button" @click="pickFile"><i class="ri-upload-2-line" aria-hidden="true"></i>Ganti berkas</button>
            <button class="btn btn-ghost btn-sm" type="button" @click="cancelPreview">Batal</button>
          </div>
          <div v-else class="section flex flex-col items-center gap-2 text-center" style="padding: 24px">
            <i class="ri-upload-2-line" style="font-size: 24px; color: var(--text-black-secondary)" aria-hidden="true"></i>
            <span class="b2">Pilih berkas .xlsx atau .csv dari komputer Anda.</span>
            <button class="btn btn-secondary" type="button" @click="pickFile"><i class="ri-folder-open-line" aria-hidden="true"></i>Pilih berkas</button>
            <span class="b3 muted">Unduh templat dulu bila belum punya.</span>
          </div>
          <div v-if="fileErr" class="error-summary flex flex-wrap items-center gap-3" role="alert">
            <span class="b2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px"></i>{{ fileErr }}</span>
            <button class="btn btn-secondary btn-sm" type="button" @click="pickFile"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
          </div>
        </section>

        <!-- Perbaiki masalah -->
        <section v-if="preview" id="a2-masalah" class="card flex flex-col gap-4" aria-labelledby="a2-periksa">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="a2-periksa" class="h2">{{ problemRows.length ? 'Perbaiki masalah' : 'Hasil pemeriksaan' }}</h2>
            <span class="b2 tnum"><span class="b2s">{{ fmtNum(readyCount) }}</span> siap · <span class="b2s">{{ errorRowsLeft }}</span> perlu diperbaiki</span>
          </div>
          <p v-if="!problemRows.length" class="b2 m-0">Tidak ada masalah. Semua {{ fmtNum(preview.total) }} baris siap disimpan.</p>
          <div v-else class="table-scroll relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">Pegawai</th>
                  <th scope="col">Masalah</th>
                  <th scope="col" style="min-width: 300px">Perbaikan</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in problemRows" :key="r.row">
                  <td>
                    <div class="b2s">{{ r.name || '(tanpa nama)' }}</div>
                    <div class="b3 muted">{{ r.email || r.whatsapp || 'tanpa email' }} · {{ r.division || 'Tanpa divisi' }}{{ r.branch ? ` · ${r.branch}` : '' }} · baris {{ r.row }}</div>
                  </td>
                  <td>
                    <div v-for="(i, k) in r.issues" :key="k" class="b2">{{ i.message }}</div>
                  </td>
                  <td>
                    <div v-if="r.issues.some((i) => i.level === 'error') && fixed[r.row]" class="flex flex-wrap items-center gap-2">
                      <span class="b2">{{ allowNew.includes(r.division) && origDiv[r.row] === r.division ? `Tetap sebagai divisi baru "${r.division}".` : 'Sudah diperbaiki.' }}</span>
                      <button class="btn btn-ghost btn-sm" type="button" @click="fixed[r.row] = false">Ubah lagi</button>
                    </div>
                    <div v-else-if="r.issues.some((i) => i.level === 'error')" class="flex flex-col gap-2">
                      <template v-for="i in r.issues.filter((x) => x.level === 'error' && x.field !== '_')" :key="i.field">
                        <label class="b3s" :for="`a2-fix-${r.row}-${i.field}`">{{ FIELD_LABEL[i.field] }} {{ r.name.split(' ')[0] }}</label>
                        <select
                          v-if="i.field === 'division'"
                          :id="`a2-fix-${r.row}-${i.field}`"
                          v-model="edits[r.row]!.division"
                          class="field"
                          :class="{ 'field-error': fixErr[r.row] }"
                        >
                          <option :value="origDiv[r.row] ?? r.division" disabled>Pilih divisi</option>
                          <option v-for="d in divOptions(r)" :key="d" :value="d">{{ d }}</option>
                          <option :value="NEW">Tetap sebagai divisi baru "{{ origDiv[r.row] ?? r.division }}"</option>
                        </select>
                        <input
                          v-else
                          :id="`a2-fix-${r.row}-${i.field}`"
                          v-model="(edits[r.row] as Record<string, string>)[i.field]"
                          class="field"
                          :class="{ 'field-error': fixErr[r.row] }"
                          :type="i.field === 'email' ? 'email' : 'text'"
                        />
                      </template>
                      <div class="flex flex-wrap items-center gap-2">
                        <button class="btn btn-secondary btn-sm" type="button" @click="applyFix(r)">Terapkan</button>
                      </div>
                      <div v-if="fixErr[r.row]" class="error-text">{{ fixErr[r.row] }}</div>
                      <div v-else-if="r.issues.some((i) => i.field === 'email')" class="help">Kosongkan bila tidak punya email kantor. Ia tetap bisa masuk lewat WhatsApp atau akun.</div>
                    </div>
                    <span v-else class="b3 muted">Tidak perlu tindakan.</span>
                  </td>
                  <td>
                    <span v-if="!r.issues.some((i) => i.level === 'error')" class="pill pill-neutral">Catatan</span>
                    <span v-else-if="fixed[r.row]" class="pill pill-good">Diperbaiki</span>
                    <span v-else class="pill pill-alert">Perlu diperbaiki</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="help m-0"><i class="ri-information-line" aria-hidden="true"></i> Terapkan hanya mengubah data di Capture Network. Berkas Anda tidak berubah.</p>
        </section>

        <!-- Sifat kerja per divisi (lembar "Divisi"; G2-2) -->
        <section v-if="preview && sifatRows.length" id="a2-sifat" class="card flex flex-col gap-4" aria-labelledby="a2-h-sifat">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="a2-h-sifat" class="h2">Sifat kerja per divisi</h2>
            <span class="b3 muted">{{ preview.sifatKerja ? 'Dari lembar "Divisi" di berkas Anda. Bisa diubah di sini.' : 'Lembar "Divisi" tidak ada di berkas: semua "Tidak tahu". Bisa diisi di sini.' }}</span>
          </div>
          <p class="b2 m-0">Kenapa ditanyakan: label "cenderung tertutup ke luar kelompoknya" di hasil survei hanya dipakai bila sifat kerja divisi memang saling bergantung dengan divisi lain.</p>
          <div class="table-scroll relative">
            <table class="t" style="min-width: 760px">
              <thead>
                <tr>
                  <th scope="col" style="width: 22%">Divisi</th>
                  <th scope="col" class="num" style="width: 10%">Pegawai</th>
                  <th scope="col" style="width: 44%">Sifat kerja</th>
                  <th scope="col" style="width: 24%">Keterangan</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(d, i) in sifatRows" :key="d.nama">
                  <th scope="row" class="b2s">{{ d.nama }}</th>
                  <td class="num">{{ fmtNum(d.jumlah) }}</td>
                  <td>
                    <label class="sr-only" :for="`a2-sk-${i}`">Sifat kerja Divisi {{ d.nama }}</label>
                    <select :id="`a2-sk-${i}`" v-model="sifat[d.nama]" class="field">
                      <option v-for="o in SIFAT_OPSI" :key="o[0]" :value="o[0]">{{ o[1] }}</option>
                    </select>
                  </td>
                  <td class="b3">{{ d.ket }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr))">
            <div v-for="o in SIFAT_OPSI" :key="o[0]" class="section flex flex-col gap-1"><span class="b2s">{{ o[1] }}</span><span class="b3">{{ o[2] }}</span></div>
          </div>
          <p class="help m-0">
            Pilih "Tidak tahu" bila Anda tidak yakin. Sel kosong di berkas dibaca sebagai "Tidak tahu". Selama pengumpulan, setiap kepala divisi mengonfirmasi atau mengoreksi sifat kerja divisinya sekali, biasanya di langkah terakhir survei mereka.
          </p>
        </section>

        <div v-if="preview" class="card flex flex-wrap items-center justify-between gap-3">
          <span class="b2 tnum">{{ errorRowsLeft ? `${errorRowsLeft} masalah tersisa · ${fmtNum(readyCount)} dari ${fmtNum(preview.total)} baris siap` : `Semua ${fmtNum(preview.total)} baris siap disimpan.` }}</span>
          <button class="btn btn-primary" type="button" @click="save"><i class="ri-check-line" aria-hidden="true"></i>{{ saving ? 'Menyimpan…' : 'Simpan data pegawai' }}</button>
        </div>

        <!-- Daftar -->
        <section v-if="data.employees.length" class="card flex flex-col gap-4" aria-labelledby="a2-tabel">
          <div>
            <h2 id="a2-tabel" class="h2">Daftar pegawai</h2>
            <span class="b3 muted">Kolom divisi, departemen, posisi, dan cabang menjadi filter pencarian rekan bagi responden.</span>
          </div>
          <!-- Kotak hanya bila ada pegawai baru; bila 0 cukup satu baris kecil agar tidak bersaing dengan filter. -->
          <div :class="data.pegawaiBaru.jumlah ? 'section flex flex-col gap-2' : 'flex flex-col gap-2 b3 muted'" role="region" aria-labelledby="a2-baru">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span id="a2-baru" class="b2 tnum">
                <span class="b2s">{{ fmtNum(data.pegawaiBaru.jumlah) }} pegawai baru</span> (masa kerja kurang dari {{ data.pegawaiBaru.batasBulan }} bulan per
                {{ fmtDateShort(data.pegawaiBaru.acuan) }}{{ data.pegawaiBaru.acuanJadwal ? ', tanggal survei dibuka' : '' }})<template v-if="data.pegawaiBaru.tanpaTanggal">
                  · {{ fmtNum(data.pegawaiBaru.tanpaTanggal) }} tanpa tanggal masuk</template
                >
              </span>
              <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" :aria-expanded="infoBaru" aria-controls="a2-baru-info" @click="infoBaru = !infoBaru">
                <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
              </button>
            </div>
            <div v-if="infoBaru" id="a2-baru-info" class="flex flex-col gap-1">
              <span class="b2">Pegawai baru tetap diundang dan bisa dipilih rekannya. Jaringan kerjanya belum terbentuk, jadi tim analis membacanya terpisah dan tidak memberinya label "sedikit terhubung".</span>
              <span class="b2">Dihitung dari kolom "Tanggal masuk" di berkas pegawai. Kolom ini boleh kosong; pegawai tanpa tanggal tidak ditandai.</span>
              <span class="b3 muted">Batas {{ data.pegawaiBaru.batasBulan }} bulan adalah usulan dan nanti bisa diatur tim analis.</span>
            </div>
          </div>
          <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
            <div>
              <label class="label" for="a2-q">Cari nama atau ID</label>
              <input id="a2-q" v-model="q" class="field" type="search" :placeholder="searchHint" />
            </div>
            <div>
              <label class="label" for="a2-fdiv">Divisi</label>
              <select id="a2-fdiv" v-model="fDiv" class="field">
                <option value="">Semua divisi</option>
                <option v-for="d in data.divisions" :key="d.id" :value="d.id">{{ d.name }}</option>
                <option v-if="data.tanpaDivisi" :value="TANPA_DIV">Tanpa divisi ({{ data.tanpaDivisi }})</option>
              </select>
            </div>
            <div>
              <label class="label" for="a2-fcab">Kantor cabang</label>
              <select id="a2-fcab" v-model="fCab" class="field">
                <option value="">Semua cabang</option>
                <option v-for="b in data.branches" :key="b" :value="b">{{ b }}</option>
              </select>
            </div>
          </div>
          <div class="table-scroll relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Nama</th>
                  <th scope="col">Posisi</th>
                  <th scope="col">Divisi / departemen / section · cabang</th>
                  <th scope="col">Tanggal masuk</th>
                  <th scope="col">Kontak</th>
                  <th scope="col">Cara masuk</th>
                  <th scope="col"><span class="sr-only">Aksi</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="e in shown" :key="e.id">
                  <td class="b3 tnum" style="white-space: nowrap">{{ e.code }}</td>
                  <td class="b2s">{{ e.name }}</td>
                  <td>{{ e.position || '—' }}</td>
                  <td>
                    <span :class="{ muted: !e.division }">{{ e.division || 'Tanpa divisi' }}</span> <span v-if="e.department" class="muted">/ {{ e.department }}</span>
                    <span v-if="e.section" class="muted"> / {{ e.section }}</span>
                    <div v-if="e.branch" class="b3 muted">{{ e.branch }}</div>
                  </td>
                  <td class="tnum">
                    <div style="white-space: nowrap">{{ e.joinedAt ? fmtDateShort(e.joinedAt) : '—' }}</div>
                    <span v-if="e.pegawaiBaru" class="pill pill-info" style="margin-top: 4px">Pegawai baru</span>
                  </td>
                  <!-- Email dipatah hanya sesudah "@" (wbr), tidak di tengah kata. -->
                  <td class="b3 tnum" style="overflow-wrap: break-word; max-width: 220px">
                    <template v-if="e.email">{{ e.email.split('@')[0] }}<wbr />@{{ e.email.split('@').slice(1).join('@') }}</template>
                    <template v-else>{{ e.whatsapp || '—' }}</template>
                  </td>
                  <td><span class="pill pill-neutral"><i :class="CHANNEL_ICON[e.channel]" aria-hidden="true"></i>{{ CHANNEL_LABEL[e.channel] }}</span></td>
                  <td><button class="btn btn-ghost btn-sm" type="button" :aria-label="`Ubah ${e.name}`" @click="openEdit(e)">Ubah</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="!shown.length" class="section" role="status"><span class="b2s">Tidak ada pegawai yang cocok.</span> <span class="b2 muted">Ubah kata kunci atau filter.</span></div>
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="b3 muted tnum">{{ isFiltered ? `${fmtNum(filtered.length)} pegawai cocok` : `Menampilkan ${shown.length} dari ${fmtNum(data.employees.length)} pegawai` }} · halaman {{ page }} dari {{ pages }}</span>
            <div v-if="pages > 1" class="flex gap-2">
              <button class="btn btn-ghost btn-sm" type="button" :disabled="page <= 1" @click="page--"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>Sebelumnya</button>
              <button class="btn btn-ghost btn-sm" type="button" :disabled="page >= pages" @click="page++">Berikutnya<i class="ri-arrow-right-s-line" aria-hidden="true"></i></button>
            </div>
          </div>
        </section>

        <!-- Pimpinan unit -->
        <section v-if="data.divisions.length" id="a2-ku" class="card flex flex-col gap-4" aria-labelledby="a2-ku-h">
          <h2 id="a2-ku-h" class="h2">Pimpinan unit</h2>
          <fieldset class="section flex flex-col gap-3 m-0">
            <legend class="b2s" style="float: left; padding: 0">Sebutan pimpinan unit di perusahaan Anda</legend>
            <div class="flex flex-wrap gap-x-6 gap-y-2" style="clear: both">
              <label v-for="ttl in TITLES" :key="ttl" class="b2 flex items-center gap-2" style="min-height: 44px">
                <input v-model="title" class="check" type="radio" name="a2-sebutan" :value="ttl" />{{ ttl }}
              </label>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-3">
              <span class="b2">Contoh hasil di undangan dan laporan: <span class="b2s">"{{ data.divisions[0]?.head?.name ?? 'Nama' }}, {{ title }} {{ data.divisions[0]?.name }}"</span></span>
              <button class="btn btn-secondary btn-sm" type="button" @click="saveTitle">{{ titleSaving ? 'Menyimpan…' : title === data.unitHeadTitle ? 'Tersimpan' : 'Simpan sebutan' }}</button>
            </div>
          </fieldset>
          <div class="table-scroll relative">
            <table class="t">
              <thead>
                <tr>
                  <th scope="col">Divisi</th>
                  <th scope="col" class="num">Pegawai</th>
                  <th scope="col">{{ data.unitHeadTitle }}</th>
                  <th scope="col"><span class="sr-only">Aksi</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="d in data.divisions" :key="d.id">
                  <td class="b2s">{{ d.name }}</td>
                  <td class="num">{{ d.count }}</td>
                  <td>
                    <template v-if="d.head">{{ d.head.name }} <span v-if="!d.head.hasEmail" class="b3 muted">· tanpa email</span></template>
                    <span v-else class="pill pill-alert"><i class="ri-error-warning-line" aria-hidden="true"></i>Belum ada</span>
                  </td>
                  <td>
                    <button class="btn btn-ghost btn-sm" type="button" :aria-label="`${d.head ? 'Ganti' : 'Tetapkan'} ${data.unitHeadTitle.toLowerCase()} ${d.name}`" @click="openHead(d)">
                      {{ d.head ? 'Ganti' : 'Tetapkan' }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="help m-0">Saat Anda mengganti pimpinan unit, akses kepala divisi yang lama langsung dicabut dan yang baru bisa diundang dari Pengguna &amp; peran.</p>
        </section>

        <section v-if="data.employees.length" id="a2-keluar" class="card" aria-label="Dikeluarkan dari survei">
          <Dikeluarkan :employees="exEmployees" id-prefix="a2" />
        </section>
      </template>
    </LoadState>

    <ModalDialog :open="!!edit" :title="`Ubah data ${edit?.name ?? ''}`" @close="edit = null">
      <ErrorSummary v-if="efMsg" :message="efMsg" />
      <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
        <div>
          <label class="label" for="ef-name">Nama</label>
          <input id="ef-name" v-model="ef.name" class="field" :class="{ 'field-error': efErr.name }" />
          <div v-if="efErr.name" class="error-text">{{ efErr.name }}</div>
        </div>
        <div>
          <label class="label" for="ef-pos">Posisi</label>
          <input id="ef-pos" v-model="ef.position" class="field" :class="{ 'field-error': efErr.position }" />
          <div v-if="efErr.position" class="error-text">{{ efErr.position }}</div>
        </div>
        <div>
          <label class="label" for="ef-email">Email</label>
          <input id="ef-email" v-model="ef.email" class="field" type="email" :class="{ 'field-error': efErr.email }" />
          <div v-if="efErr.email" class="error-text">{{ efErr.email }}</div>
        </div>
        <div>
          <label class="label" for="ef-wa">WhatsApp</label>
          <input id="ef-wa" v-model="ef.whatsapp" class="field" inputmode="tel" :class="{ 'field-error': efErr.whatsapp }" />
          <div v-if="efErr.whatsapp" class="error-text">{{ efErr.whatsapp }}</div>
        </div>
        <div>
          <label class="label" for="ef-sec">Section <span class="b3 muted">(opsional)</span></label>
          <input id="ef-sec" v-model="ef.section" class="field" maxlength="120" />
        </div>
        <div>
          <label class="label" for="ef-cab">Cabang</label>
          <input id="ef-cab" v-model="ef.branch" class="field" />
        </div>
        <div>
          <label class="label" for="ef-lvl">Level</label>
          <input id="ef-lvl" v-model="ef.level" class="field" />
        </div>
      </div>
      <p class="help m-0">Cara masuk mengikuti kontak: punya email → email, hanya WhatsApp → WhatsApp, tanpa keduanya → akun. Perubahan tercatat di riwayat.</p>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="edit = null">Batal</button>
        <button class="btn btn-primary" type="button" @click="saveEdit">{{ efSaving ? 'Menyimpan…' : 'Simpan' }}</button>
      </template>
    </ModalDialog>

    <ModalDialog :open="!!headFor" :title="`${data?.unitHeadTitle ?? 'Kepala divisi'} ${headFor?.name ?? ''}`" @close="headFor = null">
      <div>
        <label class="label" for="a2-head">Pilih pegawai</label>
        <select id="a2-head" v-model="headPick" class="field" :class="{ 'field-error': headErr }">
          <option value="">Pilih pegawai</option>
          <option v-for="m in headMembers" :key="m.id" :value="m.id">{{ m.name }} · {{ m.code }} · {{ m.position }}</option>
        </select>
        <div v-if="headErr" class="error-text">{{ headErr }}</div>
      </div>
      <p v-if="headFor?.head" class="b2 m-0">Akses kepala divisi {{ headFor.head.name }} langsung dicabut saat Anda menyimpan.</p>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="headFor = null">Batal</button>
        <button class="btn btn-primary" type="button" @click="saveHead">{{ headSaving ? 'Menyimpan…' : 'Simpan' }}</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>
