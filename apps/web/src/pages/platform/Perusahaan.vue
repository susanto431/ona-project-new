<script setup lang="ts">
/**
 * MVP-D1 · Admin platform: daftar perusahaan klien, daftarkan perusahaan + admin, kelola admin perusahaan
 * (lebih dari 1 admin: tambah, kirim ulang, batalkan undangan, cabut akses; minimal 1 admin aktif).
 * Privasi (US-02): hanya nama/kode perusahaan, admin + status undangan, dan status survei (tanpa angka).
 */
import { computed, nextTick, reactive, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import PageHero from '@/pages/admin/_komponen/PageHero.vue';
import { useLoad } from '@/pages/admin/_komponen/useLoad';
import { ApiError, get, post } from '@/lib/api';
import { fmtDateShort, fmtTglJamPendek } from '@/lib/format';
import Pemberitahuan from './_komponen/Pemberitahuan.vue';
import TabelGulir from './_komponen/TabelGulir.vue';
import Isian from './_komponen/Isian.vue';
import RingkasanSalah from './_komponen/RingkasanSalah.vue';
import KoreksiKuesioner from './_komponen/KoreksiKuesioner.vue';
import {
  EMAIL_RE, LABEL_STATUS, LABEL_SURVEI, buatSlug, errMsg, pesanKirim, subStatus,
  type HasilKirim, type InfoUndangan, type Pemberitahuan as Pesan,
} from './_komponen/undangan';

type Admin = InfoUndangan & { roleId: string; nama: string; email: string; menggantikan: string | null };
type Baris = { id: string; nama: string; kode: string; dibuatPada: string; dibuatOleh: string; survei: string | null; admins: Admin[] };

const { data, loading, error, load } = useLoad(() => get<{ items: Baris[]; namaSurveiBaru: string }>('/platform/perusahaan'));
const pesan = ref<Pesan | null>(null);
const items = computed(() => data.value?.items ?? []);
/** A3b 4b: perusahaan yang teks kuesionernya sedang dikoreksi admin HCC. */
const koreksiId = ref<string | null>(null);
const bisaKoreksi = (p: Baris) => !!p.survei && !['closed', 'cancelled'].includes(p.survei);

// ---------- Ringkasan & pencarian ----------
const heroStatus = computed(() => {
  const s = items.value;
  if (!s.length) return 'Belum ada perusahaan terdaftar.';
  const semua = s.flatMap((p) => p.admins);
  const n = (st: string) => semua.filter((a) => a.status === st).length;
  const bagian = [n('terkirim') ? `${n('terkirim')} undangan admin menunggu dibuka` : 'Tidak ada undangan menunggu dibuka'];
  if (n('kedaluwarsa')) bagian.push(`${n('kedaluwarsa')} kedaluwarsa`);
  if (n('gagal')) bagian.push(`${n('gagal')} email gagal terkirim`);
  return `${s.length} perusahaan, ${semua.length} admin. ${bagian.join(', ')}.`;
});
const cari = ref('');
const cariEl = ref<HTMLInputElement | null>(null);
const tampil = computed(() => {
  const q = cari.value.trim().toLowerCase();
  if (!q) return items.value;
  return items.value.filter((p) => `${p.nama} ${p.kode} ${p.admins.map((a) => `${a.nama} ${a.email}`).join(' ')}`.toLowerCase().includes(q));
});
function hapusCari() {
  cari.value = '';
  cariEl.value?.focus();
}

// ---------- Daftarkan perusahaan ----------
const SEBUTAN = ['Kepala divisi', 'Kepala bagian', 'Kepala departemen', 'Manajer'];
const LABEL_DAFTAR: Record<string, string> = { nama: 'Nama perusahaan', kode: 'Kode perusahaan', adminNama: 'Nama lengkap admin', adminEmail: 'Email kerja admin' };
const df = reactive({ open: false, nama: '', kode: '', kodeManual: false, sebutan: 'Kepala divisi', adminNama: '', adminEmail: '' });
const dfCoba = ref(false);
const dfServer = ref<Record<string, string>>({});
const dfMsg = ref('');
const dfBusy = ref(false);
const dfRingkas = ref<InstanceType<typeof RingkasanSalah> | null>(null);
const kodeOtomatis = computed(() => (df.kodeManual ? df.kode : buatSlug(df.nama)));
watch(
  () => df.nama,
  () => {
    if (!df.kodeManual) df.kode = buatSlug(df.nama);
  },
);
function onKode(e: Event) {
  df.kodeManual = true;
  df.kode = (e.target as HTMLInputElement).value.toLowerCase();
}
const dfDirty = computed(() => !!(df.nama.trim() || df.adminNama.trim() || df.adminEmail.trim() || df.kodeManual));
const dfSalah = computed(() => {
  const e: Record<string, string> = {};
  if (!dfCoba.value) return { ...dfServer.value };
  const kode = kodeOtomatis.value;
  if (!df.nama.trim()) e.nama = 'Isi nama perusahaan.';
  if (!kode) e.kode = 'Isi kode perusahaan.';
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(kode)) e.kode = 'Pakai huruf kecil, angka, dan tanda hubung saja.';
  else {
    const dipakai = items.value.find((p) => p.kode === kode);
    if (dipakai) e.kode = `Kode ini sudah dipakai ${dipakai.nama}. Pakai kode lain, misalnya ${kode}-2.`;
  }
  if (!df.adminNama.trim()) e.adminNama = 'Isi nama admin perusahaan.';
  if (!EMAIL_RE.test(df.adminEmail.trim())) e.adminEmail = 'Masukkan email yang valid, contoh nama@contohjaya.co.id.';
  return { ...dfServer.value, ...e };
});
function bukaDaftar() {
  Object.assign(df, { open: true, nama: '', kode: '', kodeManual: false, sebutan: 'Kepala divisi', adminNama: '', adminEmail: '' });
  dfCoba.value = false;
  dfServer.value = {};
  dfMsg.value = '';
}
const dfModal = ref<InstanceType<typeof ModalDialog> | null>(null);
function tutupDaftar() {
  df.open = false;
}
async function kirimDaftar() {
  if (dfBusy.value) return;
  dfCoba.value = true;
  dfServer.value = {};
  dfMsg.value = '';
  if (Object.keys(dfSalah.value).length) {
    await nextTick();
    dfRingkas.value?.focus();
    return;
  }
  dfBusy.value = true;
  try {
    const r = await post<HasilKirim & { nama: string; akunBaru: boolean }>('/platform/perusahaan', {
      nama: df.nama.trim(), kode: kodeOtomatis.value, sebutan: df.sebutan, adminNama: df.adminNama.trim(), adminEmail: df.adminEmail.trim(),
    });
    df.open = false;
    const p = pesanKirim(r, `${r.nama} terdaftar`);
    if (!r.akunBaru) p.text += ' Email ini sudah punya akun, jadi ia menerima tautan masuk, bukan tautan buat kata sandi.';
    pesan.value = p;
    cari.value = '';
    await load(true);
  } catch (e) {
    dfServer.value = e instanceof ApiError ? e.fields : {};
    dfMsg.value = errMsg(e);
    await nextTick();
    dfRingkas.value?.focus();
  } finally {
    dfBusy.value = false;
  }
}

// ---------- Kelola admin (MVP-D1 · lebih dari 1 admin perusahaan) ----------
const kelolaId = ref<string | null>(null);
const kp = computed(() => items.value.find((p) => p.id === kelolaId.value) ?? null);
const kAdmins = computed(() => kp.value?.admins ?? []);
const kAktif = computed(() => kAdmins.value.filter((a) => a.status === 'aktif'));
/** "Gantikan …" hanya ditawarkan bila tinggal 1 admin aktif dan belum ada undangan yang menggantikannya. */
const kSatuAktif = computed(() => (kAktif.value.length === 1 && !kAdmins.value.some((a) => a.menggantikan) ? kAktif.value[0] : null));
const kPesan = ref<Pesan | null>(null);
const kTanya = ref<string | null>(null);
const kSibuk = ref<string | null>(null);
const ta = reactive({ nama: '', email: '', gantikan: false });
const taCoba = ref(false);
const taServer = ref<Record<string, string>>({});
const taMsg = ref('');
const taBusy = ref(false);
const taRingkas = ref<InstanceType<typeof RingkasanSalah> | null>(null);
const kModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const LABEL_TAMBAH: Record<string, string> = { nama: 'Nama lengkap', email: 'Email kerja' };
const taDirty = computed(() => !!(ta.nama.trim() || ta.email.trim()));
const taSalah = computed(() => {
  const e: Record<string, string> = {};
  if (taCoba.value) {
    if (!ta.nama.trim()) e.nama = 'Isi nama admin.';
    const em = ta.email.trim().toLowerCase();
    if (!EMAIL_RE.test(em)) e.email = 'Masukkan email yang valid, contoh nama@perusahaan.co.id.';
    else {
      const sama = kAdmins.value.find((a) => a.email === em);
      if (sama) e.email = `${sama.nama} sudah admin ${kp.value?.nama ?? 'perusahaan ini'}. Masukkan email lain.`;
    }
  }
  return { ...taServer.value, ...e };
});
function bukaKelola(p: Baris) {
  kelolaId.value = p.id;
  Object.assign(ta, { nama: '', email: '', gantikan: false });
  taCoba.value = false;
  taServer.value = {};
  taMsg.value = '';
  kPesan.value = null;
  kTanya.value = null;
  pesan.value = null;
}
function tutupKelola() {
  kelolaId.value = null;
}
async function kirimUlangAdmin(a: Admin) {
  if (kSibuk.value || !kp.value) return;
  kSibuk.value = a.roleId;
  kTanya.value = null;
  try {
    const h = await post<HasilKirim>(`/platform/perusahaan/${kp.value.id}/admin/${a.roleId}/kirim-ulang`);
    kPesan.value = h.emailTerkirim && !h.sudahDikirim
      ? { kind: 'good', text: `Undangan baru dikirim ke ${h.email}${h.berlakuSampai ? `, berlaku sampai ${fmtTglJamPendek(h.berlakuSampai)}` : ''}. Tautan lama tidak berlaku lagi.` }
      : pesanKirim(h, `Tautan undangan baru untuk ${a.nama} sudah dibuat`);
    await load(true);
  } catch (e) {
    kPesan.value = { kind: 'warn', text: errMsg(e) };
  } finally {
    kSibuk.value = null;
  }
}
async function cabutAdmin(a: Admin) {
  if (kSibuk.value || !kp.value) return;
  kSibuk.value = a.roleId;
  try {
    const r = await post<{ nama: string; dibatalkan: boolean }>(`/platform/perusahaan/${kp.value.id}/admin/${a.roleId}/cabut`);
    kTanya.value = null;
    kPesan.value = { kind: 'good', text: `${r.dibatalkan ? `Undangan ${r.nama} dibatalkan.` : `Akses ${r.nama} dicabut.`} Tercatat di Riwayat platform.` };
    await load(true);
  } catch (e) {
    kTanya.value = null;
    kPesan.value = { kind: 'warn', text: errMsg(e) };
    await load(true);
  } finally {
    kSibuk.value = null;
  }
}
async function kirimTambah() {
  if (taBusy.value || !kp.value) return;
  taCoba.value = true;
  taServer.value = {};
  taMsg.value = '';
  kTanya.value = null;
  if (Object.keys(taSalah.value).length) {
    await nextTick();
    taRingkas.value?.focus();
    return;
  }
  taBusy.value = true;
  const p = kp.value;
  try {
    const r = await post<HasilKirim & { perusahaan: string; akanDicabut: string | null }>(`/platform/perusahaan/${p.id}/admin`, {
      nama: ta.nama.trim(), email: ta.email.trim(), gantikanRoleId: kSatuAktif.value && ta.gantikan ? kSatuAktif.value.roleId : null,
    });
    const m = r.emailTerkirim && !r.sudahDikirim
      ? { kind: 'good' as const, text: `Undangan terkirim ke ${r.email}${r.berlakuSampai ? `, berlaku sampai ${fmtTglJamPendek(r.berlakuSampai)}` : ''}.` }
      : pesanKirim(r, `${r.nama} ditambahkan sebagai admin ${r.perusahaan}`);
    if (r.akanDicabut) m.text += ` Akses ${r.akanDicabut} dicabut setelah undangan diterima.`;
    kPesan.value = m;
    Object.assign(ta, { nama: '', email: '', gantikan: false });
    taCoba.value = false;
    await load(true);
  } catch (e) {
    taServer.value = e instanceof ApiError ? e.fields : {};
    taMsg.value = errMsg(e);
    await nextTick();
    taRingkas.value?.focus();
  } finally {
    taBusy.value = false;
  }
}
</script>

<template>
  <AppShell>
    <PageHero id="d1-h" title="Perusahaan" :status="loading || error ? '' : heroStatus">
      <template #actions>
        <button class="btn btn-primary p-btn" type="button" @click="bukaDaftar"><i class="ri-add-line" aria-hidden="true"></i>Daftarkan perusahaan</button>
      </template>
    </PageHero>

    <Pemberitahuan :value="pesan" @close="pesan = null" />

    <LoadState :loading="loading" :error="error ? 'Daftar perusahaan belum bisa dimuat. Periksa koneksi lalu coba lagi.' : null" @retry="load()">
      <section class="card flex flex-col gap-4" aria-labelledby="d1-daftar">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="d1-daftar" class="h2">Perusahaan terdaftar</h2>
            <p class="b2 muted m-0" style="margin-top: 4px">Klien yang memakai Capture Network. Data pegawai dan jawaban survei mereka tidak terlihat di sini.</p>
          </div>
          <div v-if="items.length" class="p-cari">
            <label class="sr-only" for="d1-cari">Cari perusahaan atau email admin</label>
            <i class="ri-search-line" aria-hidden="true"></i>
            <input id="d1-cari" ref="cariEl" v-model="cari" class="field" type="search" placeholder="Cari perusahaan atau email admin" autocomplete="off" />
          </div>
        </div>

        <div v-if="!items.length" class="flex flex-col items-center text-center gap-3" style="padding: 48px 16px">
          <div class="p-bulat" aria-hidden="true"><i class="ri-building-2-line"></i></div>
          <h3 class="h3 m-0">Belum ada perusahaan</h3>
          <p class="b2 muted m-0" style="max-width: 440px">Daftarkan perusahaan pertama. Admin perusahaannya langsung menerima undangan untuk membuat kata sandi.</p>
          <button class="btn btn-primary p-btn" type="button" @click="bukaDaftar"><i class="ri-add-line" aria-hidden="true"></i>Daftarkan perusahaan</button>
        </div>

        <div role="status" aria-live="polite">
          <div v-if="items.length && !tampil.length" class="flex flex-wrap items-center gap-3" style="padding: 8px 0">
            <p class="b2 muted m-0">Tidak ada perusahaan atau email admin yang cocok dengan “{{ cari }}”.</p>
            <button class="btn btn-secondary p-btn" type="button" @click="hapusCari">Hapus pencarian</button>
          </div>
        </div>

        <TabelGulir v-if="tampil.length" labelledby="d1-daftar">
          <table class="t p-tabel" style="min-width: 960px">
            <thead>
              <tr>
                <th scope="col" style="width: 24%">Perusahaan</th>
                <th scope="col" style="width: 38%">Admin perusahaan</th>
                <th scope="col" style="width: 11%">Survei</th>
                <th scope="col" style="width: 13%">Didaftarkan</th>
                <th scope="col" style="width: 14%">Aksi</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in tampil" :key="p.id">
                <td class="k-nama"><div class="b2s">{{ p.nama }}</div><div class="b3 muted">Kode: {{ p.kode }}</div></td>
                <td data-label="Admin perusahaan">
                  <ul v-if="p.admins.length" class="p-admins">
                    <li v-for="a in p.admins" :key="a.roleId">
                      <div style="min-width: 0; flex: 1 1 180px">
                        <div class="b2">{{ a.nama }}</div>
                        <div class="b3 muted" style="overflow-wrap: anywhere">{{ a.email }}</div>
                      </div>
                      <div class="p-admin-status">
                        <span class="pill" :class="LABEL_STATUS[a.status].cls">{{ LABEL_STATUS[a.status].label }}</span>
                        <div v-if="subStatus(a)" class="b3 muted tnum" style="margin-top: 4px">{{ subStatus(a) }}</div>
                      </div>
                    </li>
                  </ul>
                  <span v-else class="b2 muted">Belum ada admin aktif</span>
                </td>
                <td class="b2" data-label="Survei">{{ p.survei ? LABEL_SURVEI[p.survei] ?? p.survei : '—' }}</td>
                <td data-label="Didaftarkan"><div class="b2 tnum" style="white-space: nowrap">{{ fmtDateShort(p.dibuatPada) }}</div><div class="b3 muted">oleh {{ p.dibuatOleh }}</div></td>
                <td class="k-aksi">
                  <div class="p-aksi">
                    <button class="btn btn-secondary" type="button" :aria-label="`Kelola admin ${p.nama}`" @click="bukaKelola(p)">
                      <i class="ri-team-line" aria-hidden="true"></i>Kelola admin
                    </button>
                    <button v-if="bisaKoreksi(p)" class="btn btn-ghost" type="button" :aria-label="`Koreksi teks kuesioner ${p.nama}`" @click="koreksiId = p.id">
                      <i class="ri-edit-2-line" aria-hidden="true"></i>Koreksi teks kuesioner
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </TabelGulir>
      </section>
    </LoadState>

    <section class="section flex items-start gap-3" aria-labelledby="d1-batas">
      <i class="ri-lock-line" style="font-size: 20px; color: var(--text-black-secondary); flex: none" aria-hidden="true"></i>
      <div class="flex flex-col gap-1">
        <h2 id="d1-batas" class="b2s m-0">Admin platform tidak membuka isi data perusahaan</h2>
        <p class="b2 m-0">
          Yang terlihat hanya nama perusahaan, admin, status undangan, status survei, dan teks pertanyaan (untuk koreksi salah ketik). Data pegawai, jawaban, dan hasil hanya dibuka peran di perusahaan itu. Bila tim HCC
          juga menjadi analis untuk sebuah perusahaan, aksesnya diberikan admin perusahaan lewat Pengguna &amp; peran.
        </p>
      </div>
    </section>

    <KoreksiKuesioner :company-id="koreksiId" @close="koreksiId = null" @saved="(t) => (pesan = { kind: 'good', text: t })" />

    <!-- Daftarkan perusahaan -->
    <ModalDialog ref="dfModal" :open="df.open" title="Daftarkan perusahaan" :width="600" trap initial-focus="#d1-nama" :dirty="dfDirty" @close="tutupDaftar">
      <p class="b2 muted m-0">Admin perusahaan menerima undangan untuk membuat kata sandi, lalu menyiapkan survei sendiri.</p>
      <RingkasanSalah
        v-if="dfCoba && (Object.keys(dfSalah).length || dfMsg)"
        ref="dfRingkas"
        prefix="d1-"
        :message="Object.keys(dfSalah).length ? `${Object.keys(dfSalah).length} isian perlu diperbaiki sebelum perusahaan didaftarkan.` : dfMsg"
        :fields="dfSalah"
        :labels="LABEL_DAFTAR"
      />
      <form id="d1-form" class="flex flex-col gap-4" novalidate @submit.prevent="kirimDaftar">
        <fieldset class="flex flex-col gap-4 m-0 p-0" style="border: 0; min-width: 0">
          <legend class="b2s" style="padding: 0 0 4px">Perusahaan</legend>
          <Isian id="d1-nama" v-model="df.nama" label="Nama perusahaan" autocomplete="organization" placeholder="PT Contoh Jaya" :error="dfSalah.nama" />
          <div>
            <label class="label" for="d1-kode">Kode perusahaan</label>
            <input
              id="d1-kode"
              class="field"
              :class="{ 'field-error': !!dfSalah.kode }"
              type="text"
              autocomplete="off"
              maxlength="40"
              :value="kodeOtomatis"
              :aria-invalid="dfSalah.kode ? 'true' : undefined"
              :aria-describedby="dfSalah.kode ? 'd1-kode-e d1-kode-h' : 'd1-kode-h'"
              @input="onKode"
            />
            <div v-if="dfSalah.kode" id="d1-kode-e" class="error-text">{{ dfSalah.kode }}</div>
            <div id="d1-kode-h" class="help">Dibuat otomatis dari nama. Dipakai di tautan masuk responden, tidak bisa diubah setelah survei dibuka. Huruf kecil, angka, dan tanda hubung.</div>
          </div>
          <div>
            <label class="label" for="d1-sebutan">Sebutan pimpinan unit</label>
            <select id="d1-sebutan" v-model="df.sebutan" class="field" aria-describedby="d1-sebutan-h">
              <option v-for="s in SEBUTAN" :key="s" :value="s">{{ s }}</option>
            </select>
            <div id="d1-sebutan-h" class="help">Bisa diubah admin perusahaan nanti.</div>
          </div>
        </fieldset>
        <fieldset class="flex flex-col gap-4 m-0" style="border: 0; border-top: 1px solid var(--line-grey); padding: 16px 0 0; min-width: 0">
          <legend class="b2s" style="padding: 0 0 4px; float: left; width: 100%">Admin perusahaan</legend>
          <Isian id="d1-adminNama" v-model="df.adminNama" label="Nama lengkap" :error="dfSalah.adminNama" />
          <Isian
            id="d1-adminEmail"
            v-model="df.adminEmail"
            label="Email kerja"
            type="email"
            placeholder="nama@perusahaan.co.id"
            :error="dfSalah.adminEmail"
            help="Undangan dikirim ke email ini dan berlaku 72 jam."
          />
        </fieldset>
        <div class="section flex items-start gap-3">
          <i class="ri-information-line" style="font-size: 20px; color: var(--status-info-text); flex: none" aria-hidden="true"></i>
          <span class="b2">Survei draf “{{ data?.namaSurveiBaru ?? 'Survei jaringan kerja' }}” dengan kuesioner bawaan dibuat otomatis. Admin perusahaan yang mengisi data pegawai dan jadwal.</span>
        </div>
      </form>
      <template #actions>
        <button class="btn btn-secondary p-btn" type="button" @click="dfModal?.requestClose()">Batal</button>
        <button class="btn btn-primary p-btn" type="submit" form="d1-form" :disabled="dfBusy" :aria-busy="dfBusy">
          <i class="ri-send-plane-line" aria-hidden="true"></i>{{ dfBusy ? 'Mengirim…' : 'Daftarkan dan kirim undangan' }}
        </button>
      </template>
    </ModalDialog>

    <!-- Kelola admin -->
    <ModalDialog ref="kModal" :open="!!kp" :title="`Admin ${kp?.nama ?? ''}`" :width="640" trap :dirty="taDirty" initial-focus="#d1-k-nama" @close="tutupKelola">
      <p class="b2 muted m-0">Semua admin perusahaan punya akses yang sama. Perusahaan harus punya minimal 1 admin aktif.</p>
      <Pemberitahuan :value="kPesan" @close="kPesan = null" />
      <ul class="p-kelola" :aria-label="`Daftar admin ${kp?.nama ?? ''}`">
        <li v-for="a in kAdmins" :key="a.roleId">
          <div class="flex flex-wrap items-start justify-between" style="gap: 8px 16px">
            <div style="min-width: 0; flex: 1 1 220px">
              <div class="b2s">{{ a.nama }}</div>
              <div class="b3 muted" style="overflow-wrap: anywhere">{{ a.email }}</div>
              <div class="flex flex-wrap items-center gap-2" style="margin-top: 4px">
                <span class="pill" :class="LABEL_STATUS[a.status].cls">{{ LABEL_STATUS[a.status].label }}</span>
                <span v-if="subStatus(a)" class="b3 muted tnum">{{ subStatus(a) }}</span>
              </div>
              <div v-if="a.menggantikan" class="b3 muted" style="margin-top: 4px">Akses {{ a.menggantikan }} dicabut setelah undangan ini diterima.</div>
            </div>
            <div class="p-aksi">
              <template v-if="a.status !== 'aktif'">
                <button class="btn btn-ghost" type="button" :disabled="!!kSibuk" :aria-label="`Kirim ulang undangan ke ${a.nama}`" @click="kirimUlangAdmin(a)">
                  {{ kSibuk === a.roleId && kTanya !== a.roleId ? 'Mengirim…' : 'Kirim ulang' }}
                </button>
                <button class="btn btn-ghost" type="button" :disabled="!!kSibuk" :aria-label="`Batalkan undangan ${a.nama}`" :aria-expanded="kTanya === a.roleId" @click="kTanya = a.roleId">Batalkan undangan</button>
              </template>
              <button
                v-else-if="kAktif.length > 1"
                class="btn btn-ghost"
                type="button"
                :disabled="!!kSibuk"
                :aria-label="`Cabut akses ${a.nama}`"
                :aria-expanded="kTanya === a.roleId"
                @click="kTanya = a.roleId"
              >
                Cabut akses
              </button>
              <span v-else class="b3 muted" style="max-width: 220px">Admin aktif terakhir. Undang admin lain dulu untuk menggantikannya.</span>
            </div>
          </div>
          <div v-if="kTanya === a.roleId" class="section flex flex-col gap-3" style="background: var(--status-alert-bg); border-color: var(--status-alert-line)">
            <span class="b2s">{{ a.status === 'aktif' ? `Cabut akses ${a.nama}?` : `Batalkan undangan ${a.nama}?` }}</span>
            <span class="b2">{{
              a.status === 'aktif'
                ? `${a.nama} langsung keluar dan tidak bisa masuk lagi sebagai admin ${kp?.nama ?? ''}. Pekerjaannya tetap tersimpan.`
                : `Tautan undangan ke ${a.email} langsung tidak berlaku.`
            }}</span>
            <div class="flex flex-wrap justify-end gap-3">
              <button class="btn btn-secondary p-btn" type="button" :disabled="!!kSibuk" @click="kTanya = null">Batal</button>
              <button class="btn btn-danger p-btn" type="button" :disabled="!!kSibuk" :aria-busy="kSibuk === a.roleId" @click="cabutAdmin(a)">
                {{ kSibuk === a.roleId ? 'Memproses…' : a.status === 'aktif' ? 'Cabut akses' : 'Batalkan undangan' }}
              </button>
            </div>
          </div>
        </li>
        <li v-if="!kAdmins.length"><span class="b2 muted">Belum ada admin. Tambahkan admin di bawah.</span></li>
      </ul>
      <form id="d1-k-form" class="flex flex-col gap-4" novalidate style="padding-top: 16px; border-top: 1px solid var(--line-grey)" aria-labelledby="d1-k-tambah" @submit.prevent="kirimTambah">
        <h3 id="d1-k-tambah" class="b2s m-0">Tambah admin</h3>
        <RingkasanSalah
          v-if="taCoba && (Object.keys(taSalah).length || taMsg)"
          ref="taRingkas"
          prefix="d1-k-"
          :message="Object.keys(taSalah).length ? `${Object.keys(taSalah).length} isian perlu diperbaiki sebelum undangan dikirim.` : taMsg"
          :fields="taSalah"
          :labels="LABEL_TAMBAH"
        />
        <div class="flex flex-wrap gap-4">
          <Isian id="d1-k-nama" v-model="ta.nama" label="Nama lengkap" :error="taSalah.nama" style="flex: 1 1 220px; min-width: 0" />
          <Isian
            id="d1-k-email"
            v-model="ta.email"
            label="Email kerja"
            type="email"
            placeholder="nama@perusahaan.co.id"
            :error="taSalah.email"
            help="Undangan dikirim ke email ini dan berlaku 72 jam."
            style="flex: 1 1 260px; min-width: 0"
          />
        </div>
        <div v-if="kSatuAktif">
          <label class="b2 flex items-center gap-3" style="min-height: 44px; cursor: pointer">
            <input v-model="ta.gantikan" class="check" type="checkbox" style="flex: none" aria-describedby="d1-k-gantikan-h" />
            <span class="b2s">Gantikan {{ kSatuAktif.nama }}</span>
          </label>
          <div id="d1-k-gantikan-h" class="help" style="padding-left: 32px; margin-top: 0">
            Akses {{ kSatuAktif.nama }} dicabut otomatis setelah admin baru menerima undangan. Sampai saat itu ia tetap bisa bekerja. Pekerjaannya tetap tersimpan.
          </div>
        </div>
      </form>
      <template #actions>
        <button class="btn btn-secondary p-btn" type="button" @click="kModal?.requestClose()">Tutup</button>
        <button class="btn btn-primary p-btn" type="submit" form="d1-k-form" :disabled="taBusy" :aria-busy="taBusy">
          <i class="ri-send-plane-line" aria-hidden="true"></i>{{ taBusy ? 'Mengirim…' : 'Kirim undangan' }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style>
.p-cari { position: relative; flex: 0 1 360px; min-width: 220px; }
.p-cari i { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); font-size: 20px; color: var(--text-black-secondary); pointer-events: none; }
.p-cari .field { padding-left: 40px; min-height: 44px; }
.p-bulat { width: 56px; height: 56px; border-radius: 50%; background: var(--action-soft); color: var(--action); display: flex; align-items: center; justify-content: center; }
.p-bulat i { font-size: 24px; }
@media (max-width: 639.98px) { .p-cari { flex-basis: 100%; min-width: 0; } }
.p-admins { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.p-admins li { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 4px 12px; }
.p-admin-status { text-align: right; }
@media (max-width: 639.98px) { .p-admin-status { text-align: left; } }
.p-kelola { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line-grey); border-radius: 8px; }
.p-kelola li { display: flex; flex-direction: column; gap: 12px; padding: 12px 16px; }
.p-kelola li + li { border-top: 1px solid var(--line-grey); }
</style>
