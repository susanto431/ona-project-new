<script setup lang="ts">
/**
 * MVP-D2 · Admin platform: akun tim HCC (hanya email @hcc.co.id), undang, kirim ulang, batalkan undangan,
 * nonaktifkan, undang lagi. Server menjaga: tidak menonaktifkan diri sendiri, minimal 1 admin aktif.
 */
import { computed, nextTick, reactive, ref } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import PageHero from '@/pages/admin/_komponen/PageHero.vue';
import { useLoad } from '@/pages/admin/_komponen/useLoad';
import { ApiError, get, post } from '@/lib/api';
import { fmtTglJam } from '@/lib/format';
import Pemberitahuan from './_komponen/Pemberitahuan.vue';
import TabelGulir from './_komponen/TabelGulir.vue';
import Isian from './_komponen/Isian.vue';
import RingkasanSalah from './_komponen/RingkasanSalah.vue';
import { EMAIL_RE, LABEL_STATUS, errMsg, pesanKirim, subStatus, type HasilKirim, type InfoUndangan, type Pemberitahuan as Pesan } from './_komponen/undangan';

type Baris = InfoUndangan & {
  id: string; userId: string; nama: string; email: string; nonaktifPada: string | null; terakhirMasuk: string | null;
  ditambahkanPada: string; ditambahkanOleh: string | null; diriSendiri: boolean;
};
const { data, loading, error, load } = useLoad(() => get<{ items: Baris[]; domain: string }>('/platform/admin'));
const pesan = ref<Pesan | null>(null);
const items = computed(() => data.value?.items ?? []);
const domain = computed(() => data.value?.domain ?? 'hcc.co.id');
const aktif = computed(() => items.value.filter((a) => a.status === 'aktif').length);
const MENUNGGU = ['terkirim', 'gagal', 'kedaluwarsa'];
const heroStatus = computed(() => {
  const m = items.value.filter((a) => MENUNGGU.includes(a.status)).length;
  return `${aktif.value} admin platform aktif${m ? `, ${m} undangan menunggu diterima` : ''}. Semua wajib memasukkan kode dari email saat masuk dari perangkat baru.`;
});

// ---------- Kirim ulang ----------
const mengirim = ref<string | null>(null);
async function kirimUlang(a: Baris) {
  if (mengirim.value) return;
  mengirim.value = a.id;
  try {
    const h = await post<HasilKirim>(`/platform/admin/${a.id}/kirim-ulang`);
    pesan.value = h.emailTerkirim && !h.sudahDikirim
      ? { kind: 'good', text: `Undangan baru dikirim ke ${h.email}. Tautan lama tidak berlaku lagi.` }
      : pesanKirim(h, `Tautan undangan baru untuk ${a.nama} sudah dibuat`);
    await load(true);
  } catch (e) {
    pesan.value = { kind: 'warn', text: errMsg(e) };
  } finally {
    mengirim.value = null;
  }
}

// ---------- Undang ----------
const LABEL: Record<string, string> = { nama: 'Nama lengkap', email: 'Email HCC' };
const ud = reactive({ open: false, nama: '', email: '', awal: '' });
const udCoba = ref(false);
const udServer = ref<Record<string, string>>({});
const udMsg = ref('');
const udBusy = ref(false);
const udRingkas = ref<InstanceType<typeof RingkasanSalah> | null>(null);
const udDirty = computed(() => `${ud.nama}|${ud.email}` !== ud.awal && !!(ud.nama.trim() || ud.email.trim()));
const udSalah = computed(() => {
  const e: Record<string, string> = {};
  if (udCoba.value) {
    const em = ud.email.trim().toLowerCase();
    if (!ud.nama.trim()) e.nama = 'Isi nama lengkap.';
    if (!EMAIL_RE.test(em)) e.email = `Masukkan email yang valid, contoh nama@${domain.value}.`;
    else if (!em.endsWith(`@${domain.value}`)) e.email = `Admin platform hanya untuk tim HCC. Pakai email @${domain.value}.`;
    else {
      const ada = items.value.find((a) => a.email === em && a.status !== 'nonaktif');
      if (ada) e.email = `${ada.nama} sudah menjadi admin platform.`;
    }
  }
  return { ...udServer.value, ...e };
});
function bukaUndang(isi?: Baris) {
  Object.assign(ud, { open: true, nama: isi?.nama ?? '', email: isi?.email ?? '' });
  ud.awal = `${ud.nama}|${ud.email}`;
  udCoba.value = false;
  udServer.value = {};
  udMsg.value = '';
}
function tutupUndang(tanya = true) {
  if (tanya && udDirty.value && !window.confirm('Buang isian? Isian yang sudah diketik tidak disimpan.')) return;
  ud.open = false;
}
async function kirimUndang() {
  if (udBusy.value) return;
  udCoba.value = true;
  udServer.value = {};
  udMsg.value = '';
  if (Object.keys(udSalah.value).length) {
    await nextTick();
    udRingkas.value?.focus();
    return;
  }
  udBusy.value = true;
  try {
    const r = await post<HasilKirim>('/platform/admin', { nama: ud.nama.trim(), email: ud.email.trim() });
    ud.open = false;
    pesan.value = pesanKirim(r, `${r.nama} diundang sebagai admin platform`);
    await load(true);
  } catch (e) {
    udServer.value = e instanceof ApiError ? e.fields : {};
    udMsg.value = errMsg(e);
    await nextTick();
    udRingkas.value?.focus();
  } finally {
    udBusy.value = false;
  }
}

// ---------- Konfirmasi: nonaktifkan / batalkan undangan ----------
const konfirmasi = ref<{ jenis: 'nonaktif' | 'batal'; baris: Baris } | null>(null);
const kfBusy = ref(false);
const kfErr = ref('');
function buka(jenis: 'nonaktif' | 'batal', baris: Baris) {
  konfirmasi.value = { jenis, baris };
  kfErr.value = '';
}
async function setuju() {
  const k = konfirmasi.value;
  if (!k || kfBusy.value) return;
  kfBusy.value = true;
  kfErr.value = '';
  try {
    if (k.jenis === 'nonaktif') {
      await post(`/platform/admin/${k.baris.id}/nonaktif`);
      pesan.value = { kind: 'good', text: `${k.baris.nama} dinonaktifkan dan langsung keluar dari semua perangkat.` };
    } else {
      await post(`/platform/admin/${k.baris.id}/batalkan`);
      pesan.value = { kind: 'good', text: `Undangan untuk ${k.baris.nama} dibatalkan. Tautannya tidak berlaku lagi.` };
    }
    konfirmasi.value = null;
    await load(true);
  } catch (e) {
    kfErr.value = errMsg(e);
  } finally {
    kfBusy.value = false;
  }
}
</script>

<template>
  <AppShell>
    <PageHero id="d2-h" title="Admin platform" :status="loading || error ? '' : heroStatus">
      <template #actions>
        <button class="btn btn-primary p-btn" type="button" @click="bukaUndang()"><i class="ri-user-add-line" aria-hidden="true"></i>Undang admin platform</button>
      </template>
    </PageHero>

    <Pemberitahuan :value="pesan" @close="pesan = null" />

    <LoadState :loading="loading" :error="error ? `Daftar admin platform belum bisa dimuat. Periksa koneksi lalu coba lagi. ${error}` : null" @retry="load()">
      <section class="card flex flex-col gap-4" aria-labelledby="d2-daftar">
        <div>
          <h2 id="d2-daftar" class="h2">Akun tim HCC</h2>
          <p class="b2 muted m-0" style="margin-top: 4px">Orang yang bisa mendaftarkan klien dan mengundang admin platform lain.</p>
        </div>
        <TabelGulir labelledby="d2-daftar">
          <table class="t p-tabel" style="min-width: 880px">
            <thead>
              <tr>
                <th scope="col" style="width: 28%">Nama</th>
                <th scope="col" style="width: 20%">Status</th>
                <th scope="col" style="width: 16%">Terakhir masuk</th>
                <th scope="col" style="width: 16%">Ditambahkan</th>
                <th scope="col" style="width: 20%">Aksi</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in items" :key="a.id">
                <td class="k-nama"><div class="b2s">{{ a.nama }}</div><div class="b3 muted" style="overflow-wrap: anywhere">{{ a.email }}</div></td>
                <td class="k-status" data-label="Status">
                  <span class="pill" :class="LABEL_STATUS[a.status].cls">{{ LABEL_STATUS[a.status].label }}</span>
                  <div v-if="subStatus(a, a.nonaktifPada, false)" class="b3 muted tnum" style="margin-top: 4px">{{ subStatus(a, a.nonaktifPada, false) }}</div>
                </td>
                <td class="b2 tnum" data-label="Terakhir masuk">{{ a.terakhirMasuk ? fmtTglJam(a.terakhirMasuk) : 'Belum pernah' }}</td>
                <td data-label="Ditambahkan">
                  <div class="b2 tnum" style="white-space: nowrap">{{ fmtTglJam(a.ditambahkanPada) }}</div>
                  <div class="b3 muted">{{ a.ditambahkanOleh ? `oleh ${a.ditambahkanOleh}` : 'Akun pertama' }}</div>
                </td>
                <td class="k-aksi">
                  <div class="p-aksi">
                    <span v-if="a.diriSendiri" class="b3 muted">Akun Anda</span>
                    <template v-else-if="a.status === 'aktif'">
                      <span v-if="aktif <= 1" class="b3 muted">Admin aktif terakhir</span>
                      <button v-else class="btn btn-ghost" type="button" :aria-label="`Nonaktifkan ${a.nama}`" @click="buka('nonaktif', a)">Nonaktifkan</button>
                    </template>
                    <button v-else-if="a.status === 'nonaktif'" class="btn btn-ghost" type="button" :aria-label="`Undang lagi ${a.nama}`" @click="bukaUndang(a)">Undang lagi</button>
                    <template v-else>
                      <button class="btn btn-ghost" type="button" :disabled="mengirim === a.id" :aria-label="`Kirim ulang undangan ke ${a.nama}`" @click="kirimUlang(a)">
                        {{ mengirim === a.id ? 'Mengirim…' : 'Kirim ulang' }}
                      </button>
                      <button class="btn btn-ghost" type="button" :aria-label="`Batalkan undangan untuk ${a.nama}`" @click="buka('batal', a)">Batalkan undangan</button>
                    </template>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </TabelGulir>
      </section>
    </LoadState>

    <section class="card flex flex-col gap-4" aria-labelledby="d2-hak">
      <h2 id="d2-hak" class="h2">Yang bisa dilakukan admin platform</h2>
      <div class="p-hak">
        <ul class="p-daftar" aria-label="Bisa">
          <li><i class="ri-checkbox-circle-line" style="color: var(--status-good-text)" aria-hidden="true"></i><span class="b2"><span class="sr-only">Bisa: </span>Mendaftarkan perusahaan klien dan mengundang admin perusahaannya</span></li>
          <li><i class="ri-checkbox-circle-line" style="color: var(--status-good-text)" aria-hidden="true"></i><span class="b2"><span class="sr-only">Bisa: </span>Mengirim ulang undangan dan mengganti admin perusahaan</span></li>
          <li><i class="ri-checkbox-circle-line" style="color: var(--status-good-text)" aria-hidden="true"></i><span class="b2"><span class="sr-only">Bisa: </span>Mengundang dan menonaktifkan admin platform lain</span></li>
        </ul>
        <ul class="p-daftar" aria-label="Tidak bisa">
          <li><i class="ri-close-circle-line" style="color: var(--text-error)" aria-hidden="true"></i><span class="b2"><span class="sr-only">Tidak bisa: </span>Membuka data pegawai, jawaban, atau hasil survei klien</span></li>
          <li><i class="ri-close-circle-line" style="color: var(--text-error)" aria-hidden="true"></i><span class="b2"><span class="sr-only">Tidak bisa: </span>Mengubah kuesioner, jadwal, atau peserta klien</span></li>
          <li><i class="ri-shield-keyhole-line" style="color: var(--text-black-secondary)" aria-hidden="true"></i><span class="b2">Wajib memasukkan kode dari email saat masuk dari perangkat baru</span></li>
        </ul>
      </div>
    </section>

    <!-- Undang admin platform -->
    <ModalDialog :open="ud.open" title="Undang admin platform" trap :dirty="udDirty" initial-focus="#d2-nama" @close="tutupUndang(false)">
      <RingkasanSalah
        v-if="udCoba && (Object.keys(udSalah).length || udMsg)"
        ref="udRingkas"
        prefix="d2-"
        :message="Object.keys(udSalah).length ? `${Object.keys(udSalah).length} isian perlu diperbaiki sebelum undangan dikirim.` : udMsg"
        :fields="udSalah"
        :labels="LABEL"
      />
      <form id="d2-form" class="flex flex-col gap-4" novalidate @submit.prevent="kirimUndang">
        <Isian id="d2-nama" v-model="ud.nama" label="Nama lengkap" :error="udSalah.nama" />
        <Isian
          id="d2-email"
          v-model="ud.email"
          label="Email HCC"
          type="email"
          :placeholder="`nama@${domain}`"
          :error="udSalah.email"
          :help="`Hanya email @${domain}. Undangan berlaku 72 jam.`"
        />
        <div class="section flex items-start gap-3">
          <i class="ri-shield-keyhole-line" style="font-size: 20px; color: var(--text-black-secondary); flex: none" aria-hidden="true"></i>
          <span class="b2">Admin platform bisa mendaftarkan klien dan mengundang admin platform lain, tetapi tidak bisa membuka data survei klien.</span>
        </div>
      </form>
      <template #actions>
        <button class="btn btn-secondary p-btn" type="button" @click="tutupUndang()">Batal</button>
        <button class="btn btn-primary p-btn" type="submit" form="d2-form" :disabled="udBusy" :aria-busy="udBusy">
          <i class="ri-send-plane-line" aria-hidden="true"></i>{{ udBusy ? 'Mengirim…' : 'Kirim undangan' }}
        </button>
      </template>
    </ModalDialog>

    <!-- Konfirmasi -->
    <ModalDialog
      :open="!!konfirmasi"
      :title="konfirmasi?.jenis === 'batal' ? `Batalkan undangan untuk ${konfirmasi?.baris.nama ?? ''}?` : `Nonaktifkan ${konfirmasi?.baris.nama ?? ''}?`"
      :width="520"
      trap
      alert
      describedby="d2-k-isi"
      initial-focus="[data-batal]"
      @close="konfirmasi = null"
    >
      <ul v-if="konfirmasi?.jenis === 'nonaktif'" id="d2-k-isi" class="b2 m-0 flex flex-col gap-2" style="padding-left: 20px; list-style: disc">
        <li>{{ konfirmasi.baris.nama }} langsung keluar dan tidak bisa masuk lagi sebagai admin platform.</li>
        <li>Perusahaan yang ia daftarkan tetap berjalan seperti biasa.</li>
        <li>Bisa diundang lagi nanti dengan email yang sama.</li>
      </ul>
      <ul v-else id="d2-k-isi" class="b2 m-0 flex flex-col gap-2" style="padding-left: 20px; list-style: disc">
        <li>Tautan undangan ke {{ konfirmasi?.baris.email }} langsung tidak berlaku.</li>
        <li>{{ konfirmasi?.baris.nama }} hilang dari daftar ini.</li>
        <li>Bisa diundang lagi nanti dengan email yang sama.</li>
      </ul>
      <div v-if="kfErr" class="error-summary b2" role="alert">{{ kfErr }}</div>
      <template #actions>
        <button class="btn btn-secondary p-btn" type="button" data-batal @click="konfirmasi = null">Batal</button>
        <button class="btn btn-danger p-btn" type="button" :disabled="kfBusy" :aria-busy="kfBusy" @click="setuju">
          {{ kfBusy ? 'Memproses…' : konfirmasi?.jenis === 'batal' ? 'Batalkan undangan' : 'Nonaktifkan' }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style>
.p-hak { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr)); gap: 16px 32px; }
.p-daftar { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.p-daftar li { display: flex; gap: 12px; align-items: flex-start; }
.p-daftar i { font-size: 20px; line-height: 24px; flex: none; }
</style>
