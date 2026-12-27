<script setup lang="ts">
/**
 * MVP-D1 · Admin platform: daftar perusahaan klien, daftarkan perusahaan + admin, kirim ulang undangan, ganti admin.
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
import {
  EMAIL_RE, LABEL_STATUS, LABEL_SURVEI, buatSlug, errMsg, pesanKirim, subStatus,
  type HasilKirim, type InfoUndangan, type Pemberitahuan as Pesan,
} from './_komponen/undangan';

type Admin = InfoUndangan & { roleId: string; nama: string; email: string; menggantikan: string | null };
type Baris = { id: string; nama: string; kode: string; dibuatPada: string; dibuatOleh: string; survei: string | null; admin: Admin | null; adminLain: number };

const { data, loading, error, load } = useLoad(() => get<{ items: Baris[]; namaSurveiBaru: string }>('/platform/perusahaan'));
const pesan = ref<Pesan | null>(null);
const items = computed(() => data.value?.items ?? []);

// ---------- Ringkasan & pencarian ----------
const heroStatus = computed(() => {
  const s = items.value;
  if (!s.length) return 'Belum ada perusahaan terdaftar.';
  const n = (st: string) => s.filter((p) => p.admin?.status === st).length;
  const bagian = [n('terkirim') ? `${n('terkirim')} undangan admin menunggu dibuka` : 'Tidak ada undangan menunggu dibuka'];
  if (n('kedaluwarsa')) bagian.push(`${n('kedaluwarsa')} kedaluwarsa`);
  if (n('gagal')) bagian.push(`${n('gagal')} email gagal terkirim`);
  return `${s.length} perusahaan. ${bagian.join(', ')}.`;
});
const cari = ref('');
const cariEl = ref<HTMLInputElement | null>(null);
const tampil = computed(() => {
  const q = cari.value.trim().toLowerCase();
  if (!q) return items.value;
  return items.value.filter((p) => `${p.nama} ${p.kode} ${p.admin?.nama ?? ''} ${p.admin?.email ?? ''}`.toLowerCase().includes(q));
});
function hapusCari() {
  cari.value = '';
  cariEl.value?.focus();
}

// ---------- Kirim ulang ----------
const mengirim = ref<string | null>(null);
async function kirimUlang(p: Baris) {
  if (mengirim.value) return;
  mengirim.value = p.id;
  try {
    const h = await post<HasilKirim>(`/platform/perusahaan/${p.id}/kirim-ulang`);
    pesan.value = h.emailTerkirim && !h.sudahDikirim
      ? { kind: 'good', text: `Undangan baru dikirim ke ${h.email}${h.berlakuSampai ? `, berlaku sampai ${fmtTglJamPendek(h.berlakuSampai)}` : ''}. Tautan lama tidak berlaku lagi.` }
      : pesanKirim(h, `Tautan undangan baru untuk ${p.nama} sudah dibuat`);
    await load(true);
  } catch (e) {
    pesan.value = { kind: 'warn', text: errMsg(e) };
  } finally {
    mengirim.value = null;
  }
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

// ---------- Ganti admin ----------
const gt = reactive({ baris: null as Baris | null, nama: '', email: '', cabut: true });
const gtCoba = ref(false);
const gtServer = ref<Record<string, string>>({});
const gtMsg = ref('');
const gtBusy = ref(false);
const gtRingkas = ref<InstanceType<typeof RingkasanSalah> | null>(null);
const LABEL_GANTI: Record<string, string> = { nama: 'Nama admin baru', email: 'Email kerja admin baru' };
const gtLama = computed(() => gt.baris?.admin ?? null);
const gtDirty = computed(() => !!(gt.nama.trim() || gt.email.trim()));
const gtSalah = computed(() => {
  const e: Record<string, string> = {};
  if (gtCoba.value) {
    if (!gt.nama.trim()) e.nama = 'Isi nama admin baru.';
    if (!EMAIL_RE.test(gt.email.trim())) e.email = 'Masukkan email yang valid.';
    else if (gtLama.value && gt.email.trim().toLowerCase() === gtLama.value.email) e.email = `${gtLama.value.nama} sudah admin perusahaan ini. Masukkan email admin baru.`;
  }
  return { ...gtServer.value, ...e };
});
function bukaGanti(p: Baris) {
  Object.assign(gt, { baris: p, nama: '', email: '', cabut: true });
  gtCoba.value = false;
  gtServer.value = {};
  gtMsg.value = '';
}
const gtModal = ref<InstanceType<typeof ModalDialog> | null>(null);
/** Admin aktif yang aksesnya bisa dicabut setelah admin baru menerima: admin sekarang, atau admin asli yang sedang digantikan. */
const gtCabutNama = computed(() => (gtLama.value?.status === 'aktif' ? gtLama.value.nama : (gtLama.value?.menggantikan ?? null)));
function tutupGanti() {
  gt.baris = null;
}
async function kirimGanti() {
  if (gtBusy.value || !gt.baris) return;
  gtCoba.value = true;
  gtServer.value = {};
  gtMsg.value = '';
  if (Object.keys(gtSalah.value).length) {
    await nextTick();
    gtRingkas.value?.focus();
    return;
  }
  gtBusy.value = true;
  const p = gt.baris;
  try {
    const r = await post<HasilKirim & { perusahaan: string; dibatalkan: string | null; akanDicabut: string | null }>(`/platform/perusahaan/${p.id}/ganti-admin`, {
      nama: gt.nama.trim(), email: gt.email.trim(), cabutLama: gtCabutNama.value ? gt.cabut : true,
    });
    gt.baris = null;
    const ekor = `${r.akanDicabut ? ` Akses ${r.akanDicabut} dicabut setelah admin baru menerima undangan.` : ''}${r.dibatalkan ? ` Undangan untuk ${r.dibatalkan} dibatalkan.` : ''}`;
    const m = r.emailTerkirim && !r.sudahDikirim ? { kind: 'good' as const, text: `Undangan terkirim ke ${r.email} sebagai admin ${r.perusahaan}.` } : pesanKirim(r, `${r.nama} ditambahkan sebagai admin ${r.perusahaan}`);
    m.text += ekor;
    pesan.value = m;
    await load(true);
  } catch (e) {
    gtServer.value = e instanceof ApiError ? e.fields : {};
    gtMsg.value = errMsg(e);
    await nextTick();
    gtRingkas.value?.focus();
  } finally {
    gtBusy.value = false;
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
          <p class="b2 muted m-0" style="max-width: 440px">Daftarkan klien pertama. Admin perusahaannya langsung menerima undangan untuk membuat kata sandi.</p>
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
                <th scope="col" style="width: 21%">Perusahaan</th>
                <th scope="col" style="width: 22%">Admin perusahaan</th>
                <th scope="col" style="width: 19%">Undangan admin</th>
                <th scope="col" style="width: 9%">Survei</th>
                <th scope="col" style="width: 15%">Didaftarkan</th>
                <th scope="col" style="width: 14%">Aksi</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in tampil" :key="p.id">
                <td class="k-nama"><div class="b2s">{{ p.nama }}</div><div class="b3 muted">Kode: {{ p.kode }}</div></td>
                <td data-label="Admin perusahaan">
                  <template v-if="p.admin">
                    <div class="b2">{{ p.admin.nama }}</div>
                    <div class="b3 muted" style="overflow-wrap: anywhere">{{ p.admin.email }}</div>
                    <div v-if="p.admin.menggantikan" class="b3 muted">Menggantikan {{ p.admin.menggantikan }} setelah diterima</div>
                  </template>
                  <span v-else class="b2 muted">Belum ada admin aktif</span>
                </td>
                <td class="k-status" data-label="Undangan admin">
                  <template v-if="p.admin">
                    <span class="pill" :class="LABEL_STATUS[p.admin.status].cls">{{ LABEL_STATUS[p.admin.status].label }}</span>
                    <div v-if="subStatus(p.admin)" class="b3 muted tnum" style="margin-top: 4px">{{ subStatus(p.admin) }}</div>
                  </template>
                  <span v-else class="b2 muted">—</span>
                </td>
                <td class="b2" data-label="Survei">{{ p.survei ? LABEL_SURVEI[p.survei] ?? p.survei : '—' }}</td>
                <td data-label="Didaftarkan"><div class="b2 tnum" style="white-space: nowrap">{{ fmtDateShort(p.dibuatPada) }}</div><div class="b3 muted">oleh {{ p.dibuatOleh }}</div></td>
                <td class="k-aksi">
                  <div class="p-aksi">
                    <button
                      v-if="p.admin && p.admin.status !== 'aktif'"
                      class="btn btn-ghost"
                      type="button"
                      :disabled="mengirim === p.id"
                      :aria-label="`Kirim ulang undangan ke ${p.admin.nama}`"
                      @click="kirimUlang(p)"
                    >
                      {{ mengirim === p.id ? 'Mengirim…' : 'Kirim ulang' }}
                    </button>
                    <button class="btn btn-ghost" type="button" :aria-label="p.admin ? `Ganti admin ${p.nama}` : `Undang admin ${p.nama}`" @click="bukaGanti(p)">
                      {{ p.admin ? 'Ganti admin' : 'Undang admin' }}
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
          Yang terlihat hanya nama perusahaan, admin, status undangan, dan status survei. Data pegawai, jawaban, dan hasil hanya dibuka peran di perusahaan itu. Bila tim HCC
          juga menjadi analis untuk klien, aksesnya diberikan admin perusahaan lewat Pengguna &amp; peran.
        </p>
      </div>
    </section>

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

    <!-- Ganti admin -->
    <ModalDialog
      :open="!!gt.baris"
      :title="gtLama ? `Ganti admin ${gt.baris?.nama ?? ''}` : `Undang admin ${gt.baris?.nama ?? ''}`"
      trap
      :dirty="gtDirty"
      initial-focus="#d1-g-nama"
      ref="gtModal"
      @close="tutupGanti"
    >
      <div v-if="gtLama" class="section flex flex-col" style="gap: 2px">
        <span class="b3 muted">Admin sekarang</span>
        <span class="b2s">{{ gtLama.nama }}</span>
        <span class="b3 muted" style="overflow-wrap: anywhere">{{ gtLama.email }}</span>
        <span class="b3 muted">{{ LABEL_STATUS[gtLama.status].label }}</span>
      </div>
      <RingkasanSalah
        v-if="gtCoba && (Object.keys(gtSalah).length || gtMsg)"
        ref="gtRingkas"
        prefix="d1-g-"
        :message="Object.keys(gtSalah).length ? `${Object.keys(gtSalah).length} isian perlu diperbaiki sebelum undangan dikirim.` : gtMsg"
        :fields="gtSalah"
        :labels="LABEL_GANTI"
      />
      <form id="d1-g-form" class="flex flex-col gap-4" novalidate @submit.prevent="kirimGanti">
        <Isian id="d1-g-nama" v-model="gt.nama" label="Nama admin baru" :error="gtSalah.nama" />
        <Isian id="d1-g-email" v-model="gt.email" label="Email kerja admin baru" type="email" :error="gtSalah.email" help="Undangan dikirim ke email ini dan berlaku 72 jam." />
        <div v-if="gtLama && gtLama.status !== 'aktif'" class="section flex items-start gap-3">
          <i class="ri-information-line" style="font-size: 20px; color: var(--status-info-text); flex: none" aria-hidden="true"></i>
          <span class="b2">{{ gtLama.nama }} belum menerima undangan. Undangannya langsung dibatalkan saat Anda mengirim undangan ke admin baru.</span>
        </div>
        <div v-if="gtCabutNama">
          <label class="b2 flex items-center gap-3" style="min-height: 44px; cursor: pointer">
            <input v-model="gt.cabut" class="check" type="checkbox" style="flex: none" aria-describedby="d1-g-cabut-h" />
            <span class="b2s">Cabut akses {{ gtCabutNama }} setelah admin baru menerima undangan</span>
          </label>
          <div id="d1-g-cabut-h" class="help" style="padding-left: 32px; margin-top: 0">
            Sampai admin baru menerima undangan, {{ gtCabutNama }} tetap bisa bekerja. Setelah itu ia langsung keluar dan tidak bisa masuk lagi sebagai admin perusahaan ini. Pekerjaannya tetap tersimpan.
          </div>
        </div>
      </form>
      <template #actions>
        <button class="btn btn-secondary p-btn" type="button" @click="gtModal?.requestClose()">Batal</button>
        <button class="btn btn-primary p-btn" type="submit" form="d1-g-form" :disabled="gtBusy" :aria-busy="gtBusy">
          <i class="ri-send-plane-line" aria-hidden="true"></i>{{ gtBusy ? 'Mengirim…' : 'Kirim undangan ke admin baru' }}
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
</style>
