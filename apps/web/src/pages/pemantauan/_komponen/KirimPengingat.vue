<script setup lang="ts">
/** C2 · Kirim pengingat (modal): email otomatis, antrean WhatsApp manual, akun diberikan langsung. */
import { computed, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import DaftarAntreanWa from './DaftarAntreanWa.vue';
import { ApiError, get, post, put } from '@/lib/api';
import { useToast } from '@/stores/toast';
import {
  adaTautan,
  PESAN_TAUTAN,
  gabungNama,
  hariTglPendek,
  jam,
  kapan,
  salin,
  tglPanjang,
  type Antrean,
  type BarisOrang,
  type DaftarOrang,
  type HasilKirim,
  type Ringkasan,
} from './tipe';

type Sasaran = 'semua' | 'divisi' | 'terpilih';
const props = defineProps<{ open: boolean; rk: Ringkasan; sasaranAwal: Sasaran; divisiAwal?: string | null; terpilih: BarisOrang[]; tampilan?: 'kirim' | 'otomatis' }>();
const emit = defineEmits<{ close: []; selesai: [] }>();
const toast = useToast();

const sasaran = ref<Sasaran>('semua');
const divisiId = ref<string>('');
const emailOn = ref(true);
const catatan = ref('');
const fields = ref<Record<string, string>>({});
const pesanError = ref('');
const mengirim = ref(false);
const hasil = ref<HasilKirim | null>(null);
const view = ref<'kirim' | 'otomatis'>('kirim');
const antrean = ref<Antrean | null>(null);
const akunNama = ref<string[]>([]);
const disalin = ref(false);

const divisiPilihan = computed(() => props.rk.perDivisi.filter((d) => d.id && d.belumSelesai > 0));
const terpilihBelum = computed(() => props.terpilih.filter((b) => b.status !== 'complete'));

async function muatAntrean() {
  try {
    antrean.value = await get<Antrean>('/admin/pemantauan/antrean-wa');
  } catch {
    antrean.value = { baris: [], orang: 0, ditandai: 0, belum: 0, belumAntre: 0 };
  }
}
async function muatAkun() {
  if (sasaran.value === 'terpilih') {
    akunNama.value = terpilihBelum.value.filter((b) => b.kanal === 'account').map((b) => `${b.nama} (${b.divisi}${b.cabang ? `, ${b.cabang}` : ''})`);
    return;
  }
  const div = sasaran.value === 'divisi' && divisiId.value ? `&divisi=${divisiId.value}` : '';
  try {
    const [a, b] = await Promise.all([
      get<DaftarOrang>(`/admin/pemantauan/orang?kanal=account&status=not_started${div}`),
      get<DaftarOrang>(`/admin/pemantauan/orang?kanal=account&status=partial${div}`),
    ]);
    akunNama.value = [...a.baris, ...b.baris].map((x) => x.nama).sort((x, y) => x.localeCompare(y, 'id'));
  } catch {
    akunNama.value = [];
  }
}

watch(
  () => props.open,
  (o) => {
    if (!o) return;
    sasaran.value = props.sasaranAwal;
    divisiId.value = props.divisiAwal ?? divisiPilihan.value[0]?.id ?? '';
    emailOn.value = true;
    catatan.value = '';
    fields.value = {};
    pesanError.value = '';
    hasil.value = null;
    disalin.value = false;
    view.value = props.tampilan ?? 'kirim';
    muatAntrean();
    muatAkun();
    isiOtomatis();
  },
  { immediate: true },
);
watch([sasaran, divisiId], () => props.open && muatAkun());

const hitung = computed(() => {
  if (sasaran.value === 'divisi') {
    const d = props.rk.perDivisi.find((x) => x.id === divisiId.value);
    return { n: d?.belumSelesai ?? 0, e: d?.kanalBelumSelesai.email ?? 0, w: d?.kanalBelumSelesai.whatsapp ?? 0, a: d?.kanalBelumSelesai.akun ?? 0, nama: d?.nama ?? '' };
  }
  if (sasaran.value === 'terpilih') {
    const t = terpilihBelum.value;
    return { n: t.length, e: t.filter((x) => x.kanal === 'email').length, w: t.filter((x) => x.kanal === 'whatsapp').length, a: t.filter((x) => x.kanal === 'account').length, nama: '' };
  }
  const k = props.rk.kanalBelumSelesai;
  return { n: props.rk.angka.belumSelesai, e: k.email, w: k.whatsapp, a: k.akun, nama: '' };
});
const judul = computed(() =>
  sasaran.value === 'divisi'
    ? `Ingatkan ${hitung.value.n} orang di ${hitung.value.nama}`
    : sasaran.value === 'terpilih'
      ? `Ingatkan ${hitung.value.n} orang terpilih`
      : `Ingatkan ${hitung.value.n} orang yang belum selesai`,
);

/** Baris antrean WhatsApp yang relevan dengan penerima terpilih (server hanya mengirim orang WhatsApp yang belum selesai). */
const antreanSasaran = computed(() => {
  const rows = antrean.value?.baris ?? [];
  if (sasaran.value === 'divisi') return rows.filter((r) => r.divisiId === divisiId.value);
  if (sasaran.value === 'terpilih') {
    const ids = new Set(terpilihBelum.value.map((x) => x.id));
    return rows.filter((r) => ids.has(r.respondentId));
  }
  return rows;
});
const waDitandai = computed(() => antreanSasaran.value.filter((r) => r.status === 'marked_sent').length);
const waAntre = computed(() => antreanSasaran.value.filter((r) => r.status === 'queued').length);
/** Satu sumber hitungan: penyebut = orang WhatsApp yang belum selesai pada sasaran ini (sama dengan judul bagian). */
const waTeks = computed(() => {
  const total = hitung.value.w;
  if (!total) return '';
  if (!waDitandai.value && !props.rk.antreanWa.hariPengingat) return waAntre.value ? `${waAntre.value} orang masih di antrean` : '';
  return `${waDitandai.value} dari ${total} ditandai terkirim hari ini`;
});
const emailTerakhirTeks = computed(() => {
  const e = props.rk.emailTerakhir;
  if (!e) return '';
  return `Kiriman email terakhir: ${kapan(e.waktu)} (${e.mode === 'manual' ? 'manual' : 'otomatis'}).`;
});

const akunTeks = computed(() => {
  const xs = akunNama.value;
  if (!xs.length) return hitung.value.a ? `${hitung.value.a} orang.` : 'Tidak ada.';
  if (xs.length <= 3) return `${gabungNama(xs)}. Berikan pesan dan tautan masuk langsung kepada mereka.`;
  return `${xs.slice(0, 2).join(', ')}, dan ${xs.length - 2} orang lainnya. Berikan pesan dan tautan masuk langsung kepada mereka.`;
});

const catatanTautan = computed(() => adaTautan(catatan.value));
// Pratinjau = teks yang benar-benar terkirim (dari server, tautan disamarkan). Diperbarui saat catatan diubah.
type Pratinjau = { email: { subjek: string; teks: string }; whatsapp: { teks: string } };
const pratinjau = ref<Pratinjau | null>(null);
const pratinjauKanal = ref<'email' | 'whatsapp'>('email');
const pratinjauGagal = ref(false);
let tPratinjau: number | undefined;
let nPratinjau = 0;
async function muatPratinjau() {
  if (catatanTautan.value) return; // pertahankan pratinjau terakhir; error tampil di isian
  const n = ++nPratinjau;
  const p = new URLSearchParams({ jenis: 'reminder' });
  if (catatan.value.trim()) p.set('catatan', catatan.value.trim());
  const contoh = sasaran.value === 'terpilih' ? terpilihBelum.value[0]?.id : undefined;
  if (contoh) p.set('contoh', contoh);
  try {
    const r = await get<Pratinjau>(`/admin/pemantauan/pratinjau-pesan?${p.toString()}`);
    if (n === nPratinjau) {
      pratinjau.value = r;
      pratinjauGagal.value = false;
    }
  } catch {
    if (n === nPratinjau) pratinjauGagal.value = true;
  }
}
watch([catatan, sasaran, () => props.open], () => {
  if (!props.open) return;
  window.clearTimeout(tPratinjau);
  tPratinjau = window.setTimeout(muatPratinjau, 400);
});

async function kirim() {
  fields.value = {};
  pesanError.value = '';
  if (catatanTautan.value) {
    fields.value = { catatan: PESAN_TAUTAN };
    pesanError.value = 'Ada 1 hal yang perlu diperbaiki';
    return;
  }
  if (hitung.value.n === 0) {
    pesanError.value = 'Tidak ada orang yang perlu diingatkan.';
    return;
  }
  mengirim.value = true;
  try {
    hasil.value = await post<HasilKirim>('/admin/pemantauan/pengingat', {
      sasaran: sasaran.value,
      divisiId: sasaran.value === 'divisi' ? divisiId.value : undefined,
      respondentIds: sasaran.value === 'terpilih' ? terpilihBelum.value.map((x) => x.id) : undefined,
      catatan: catatan.value.trim() || undefined,
      kirimEmail: emailOn.value,
    });
    await muatAntrean();
    emit('selesai');
  } catch (e) {
    if (e instanceof ApiError) {
      fields.value = e.fields;
      pesanError.value = Object.keys(e.fields).length ? `Ada ${Object.keys(e.fields).length} hal yang perlu diperbaiki` : e.message;
    } else pesanError.value = 'Pengingat belum terkirim. Coba lagi.';
  } finally {
    mengirim.value = false;
  }
}

async function salinUmum() {
  disalin.value = await salin(hasil.value?.pesanUmum ?? props.rk.pesanUmum);
}

// ------- Email otomatis harian -------
const HARI = [
  { v: 1, l: 'Sen' },
  { v: 2, l: 'Sel' },
  { v: 3, l: 'Rab' },
  { v: 4, l: 'Kam' },
  { v: 5, l: 'Jum' },
  { v: 6, l: 'Sab' },
  { v: 7, l: 'Min' },
];
const JAM = ['07:00', '08:00', '09:00', '10:00', '13:00'];
const autoOn = ref(true);
const autoJam = ref('09:00');
const autoHari = ref<number[]>([1, 2, 3, 4, 5]);
const autoErr = ref('');
const menyimpan = ref(false);
function isiOtomatis() {
  autoOn.value = props.rk.otomatis.aktif;
  autoJam.value = props.rk.otomatis.jam;
  autoHari.value = props.rk.otomatis.hari.map((d) => (d === 0 ? 7 : d));
  autoErr.value = '';
}
function toggleHari(v: number) {
  autoHari.value = autoHari.value.includes(v) ? autoHari.value.filter((x) => x !== v) : [...autoHari.value, v].sort();
  autoErr.value = '';
}
async function simpanOtomatis() {
  if (autoOn.value && !autoHari.value.length) {
    autoErr.value = 'Pilih minimal satu hari, atau matikan email otomatis.';
    return;
  }
  menyimpan.value = true;
  try {
    await put('/admin/pemantauan/pengingat-otomatis', { aktif: autoOn.value, jam: autoJam.value, hari: autoHari.value.length ? autoHari.value : undefined });
    toast.show('Pengaturan email otomatis tersimpan. Berlaku mulai pengiriman berikutnya.');
    emit('selesai');
    if (props.tampilan === 'otomatis') emit('close');
    else view.value = 'kirim';
  } catch (e) {
    autoErr.value = e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : 'Pengaturan belum tersimpan. Coba lagi.';
  } finally {
    menyimpan.value = false;
  }
}
const jamLabel = (j: string) => `${j.replace(':', '.')} WIB`;
</script>

<template>
  <ModalDialog :open="open" :title="hasil ? `Pengingat diproses untuk ${hasil.jumlah} orang` : view === 'otomatis' ? 'Email otomatis harian' : judul" :width="720" @close="emit('close')">
    <!-- ============ HASIL ============ -->
    <template v-if="hasil">
      <div class="section flex flex-col gap-1" role="status">
        <span class="b2 tnum">{{ emailOn ? `${hasil.email} email terkirim.` : 'Email tidak dikirim.' }}</span>
        <span v-if="emailOn && hasil.emailGagal" class="b2 tnum error-text m-0">
          {{ hasil.emailGagal }} email gagal terkirim karena ditolak layanan pengiriman email (biasanya kuota harian habis). Coba kirim lagi nanti.
        </span>
        <span v-if="hitung.w" class="b2 tnum">
          WhatsApp: {{ waDitandai }} dari {{ hitung.w }} ditandai terkirim hari ini{{ waAntre ? `, ${waAntre} di antrean belum dikirim.` : '.' }}
          <template v-if="hasil.whatsappSudahHariIni"> {{ hasil.whatsappSudahHariIni }} orang sudah Anda ingatkan lewat WhatsApp hari ini, jadi tidak diantrekan ulang.</template>
        </span>
        <span class="b2 tnum">{{ hasil.akun.length }} pemilik akun perlu Anda temui langsung.</span>
        <span class="b3s">Riwayat tercatat per orang.</span>
      </div>
      <section v-if="antreanSasaran.length" class="flex flex-col gap-2" aria-labelledby="hasil-wa">
        <h3 id="hasil-wa" class="b2s flex items-center gap-2"><i class="ri-whatsapp-line" aria-hidden="true" style="font-size: 20px"></i>Antrean WhatsApp</h3>
        <p class="b3 muted m-0">Tombol membuka WhatsApp Anda dengan pesan dan tautan pribadi orang itu. Setelah terkirim, tekan "Tandai terkirim".</p>
        <DaftarAntreanWa :baris="antreanSasaran" :batas="8" @berubah="muatAntrean(); emit('selesai')" />
      </section>
      <section v-if="hasil.akun.length" class="flex flex-col gap-2" aria-labelledby="hasil-akun">
        <h3 id="hasil-akun" class="b2s flex items-center gap-2"><i class="ri-key-2-line" aria-hidden="true" style="font-size: 20px"></i>Akun · berikan langsung ke orangnya</h3>
        <ul class="b2 m-0 pl-5" style="list-style: disc">
          <li v-for="a in hasil.akun" :key="a.id">{{ a.nama }}<span v-if="a.username" class="muted"> · username {{ a.username }}</span></li>
        </ul>
      </section>
    </template>

    <!-- ============ EMAIL OTOMATIS ============ -->
    <template v-else-if="view === 'otomatis'">
      <p class="b2 muted m-0">Hanya ke yang belum selesai, sampai pengumpulan ditutup.</p>
      <div class="section flex items-center gap-3">
        <input id="auto-on" v-model="autoOn" type="checkbox" class="toggle" />
        <label for="auto-on" class="b2s">{{ autoOn ? 'Aktif' : 'Nonaktif' }}</label>
      </div>
      <template v-if="autoOn">
        <div>
          <label class="label" for="jam">Jam kirim</label>
          <select id="jam" v-model="autoJam" class="field" style="max-width: 200px">
            <option v-for="j in JAM" :key="j" :value="j">{{ jamLabel(j) }}</option>
          </select>
        </div>
        <fieldset class="m-0 p-0" style="border: 0">
          <legend class="label">Hari kirim</legend>
          <div class="flex flex-wrap gap-2">
            <label v-for="h in HARI" :key="h.v" class="section flex items-center gap-2 b2" style="padding: 10px 12px; min-height: 44px; cursor: pointer">
              <input type="checkbox" class="check" :checked="autoHari.includes(h.v)" @change="toggleHari(h.v)" />{{ h.l }}
            </label>
          </div>
          <p v-if="autoErr" class="error-text" role="alert">{{ autoErr }}</p>
        </fieldset>
        <ul class="b2 m-0 pl-5 flex flex-col gap-1" style="list-style: disc">
          <li>Tidak dikirim ke yang sudah selesai atau yang hari itu sudah Anda ingatkan manual.</li>
          <li>WhatsApp: antrean diperbarui pada jam yang sama, lalu Anda mendapat notifikasi.</li>
          <li>Pemilik akun tidak bisa diingatkan otomatis.</li>
        </ul>
        <p class="b2 tnum m-0">
          <span class="b2s">Berikutnya saat ini:</span>
          {{ rk.otomatis.berikutnya ? `${tglPanjang(rk.otomatis.berikutnya)} pukul ${jam(rk.otomatis.berikutnya)} WIB.` : 'belum ada.' }}
        </p>
      </template>
      <p v-else-if="autoErr" class="error-text" role="alert">{{ autoErr }}</p>
    </template>

    <!-- ============ KIRIM ============ -->
    <template v-else>
      <p class="b2 muted m-0">Email terkirim langsung dari sistem. WhatsApp dan akun Anda kirim atau berikan sendiri.</p>
      <ErrorSummary :message="pesanError" :fields="fields" :labels="{ catatan: 'Catatan admin', divisiId: 'Divisi', respondentIds: 'Penerima' }" />
      <fieldset class="m-0 p-0 flex flex-col gap-2" style="border: 0">
        <legend class="label">Penerima</legend>
        <div class="flex flex-col gap-2">
          <label class="section flex items-start gap-3" style="cursor: pointer" :style="sasaran === 'semua' ? 'border-color: var(--action); background: var(--action-soft)' : ''">
            <input v-model="sasaran" type="radio" name="target" value="semua" class="check" style="margin-top: 2px" />
            <span class="flex flex-col"><span class="b2s">Semua yang belum selesai</span><span class="b3 muted tnum">{{ rk.angka.belumSelesai }} orang</span></span>
          </label>
          <label class="section flex items-start gap-3" style="cursor: pointer" :style="sasaran === 'divisi' ? 'border-color: var(--action); background: var(--action-soft)' : ''">
            <input v-model="sasaran" type="radio" name="target" value="divisi" class="check" style="margin-top: 2px" />
            <span class="flex flex-col"><span class="b2s">Satu divisi</span><span class="b3 muted">Yang belum selesai di divisi itu</span></span>
          </label>
          <label v-if="terpilihBelum.length" class="section flex items-start gap-3" style="cursor: pointer" :style="sasaran === 'terpilih' ? 'border-color: var(--action); background: var(--action-soft)' : ''">
            <input v-model="sasaran" type="radio" name="target" value="terpilih" class="check" style="margin-top: 2px" />
            <span class="flex flex-col"><span class="b2s">Orang yang Anda centang</span><span class="b3 muted tnum">{{ terpilihBelum.length }} orang</span></span>
          </label>
        </div>
        <div v-if="sasaran === 'divisi'">
          <label class="label" for="f-divisiId">Divisi</label>
          <select id="f-divisiId" v-model="divisiId" class="field" :class="{ 'field-error': fields.divisiId }">
            <option v-for="d in divisiPilihan" :key="d.id!" :value="d.id">{{ d.nama }} · {{ d.belumSelesai }} belum selesai</option>
          </select>
          <p v-if="fields.divisiId" class="error-text">{{ fields.divisiId }}</p>
        </div>
      </fieldset>

      <section class="section flex flex-col gap-2" aria-labelledby="ch-email">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="ch-email" class="b2s flex items-center gap-2"><i class="ri-mail-line" aria-hidden="true" style="font-size: 20px"></i><span>Email · <span class="tnum">{{ hitung.e }}</span> orang</span></h3>
          <span class="b3 muted">Terkirim langsung saat Anda menekan Kirim pengingat</span>
        </div>
        <div class="flex items-center gap-2">
          <input id="kirim-email" v-model="emailOn" type="checkbox" class="check" />
          <label for="kirim-email" class="b2">Kirim email pengingat sekarang</label>
        </div>
        <p v-if="emailTerakhirTeks" class="b3 muted m-0">{{ emailTerakhirTeks }}</p>
      </section>

      <section class="section flex flex-col gap-2" aria-labelledby="ch-wa">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="ch-wa" class="b2s flex items-center gap-2"><i class="ri-whatsapp-line" aria-hidden="true" style="font-size: 20px"></i><span>Antrean WhatsApp · <span class="tnum">{{ hitung.w }}</span> orang</span></h3>
          <span v-if="waTeks" class="b2s tnum">{{ waTeks }}</span>
        </div>
        <p class="b3 muted m-0">Tombol membuka WhatsApp Anda dengan pesan dan tautan pribadi orang itu. Setelah terkirim, tekan "Tandai terkirim".</p>
        <p v-if="hitung.w && antreanSasaran.length < hitung.w" class="b3 muted m-0">
          Yang belum ada di antrean hari ini ditambahkan saat Anda menekan Kirim pengingat. Yang sudah ditandai terkirim hari ini tidak diantrekan ulang.
        </p>
        <DaftarAntreanWa v-if="antreanSasaran.length" :baris="antreanSasaran" :batas="5" @berubah="muatAntrean(); emit('selesai')" />
      </section>

      <section class="section flex flex-col gap-2" aria-labelledby="ch-akun">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="ch-akun" class="b2s flex items-center gap-2"><i class="ri-key-2-line" aria-hidden="true" style="font-size: 20px"></i><span>Akun · <span class="tnum">{{ hitung.a }}</span> orang</span></h3>
          <span class="b3 muted">Berikan langsung ke orangnya</span>
        </div>
        <p class="b2 m-0">{{ akunTeks }}</p>
        <div class="flex flex-col gap-2" style="background: var(--bg-light); border: 1px solid var(--line-grey); border-radius: 12px; padding: 12px 16px">
          <span class="b2s">Pesan umum tanpa nama, untuk papan pengumuman</span>
          <p class="b2 m-0">{{ rk.pesanUmum }}</p>
          <div class="flex items-center gap-3">
            <button class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="salinUmum"><i class="ri-file-copy-line" aria-hidden="true"></i>Salin pesan umum</button>
            <span v-if="disalin" class="b3s" role="status">Pesan disalin</span>
          </div>
        </div>
      </section>

      <section class="flex flex-col gap-3" aria-labelledby="judul-pesan">
        <h3 id="judul-pesan" class="h3">Isi pesan</h3>
        <div class="section flex flex-col gap-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="b3s muted">Templat tetap · {{ pratinjauKanal === 'email' ? 'email' : 'WhatsApp' }}</span>
            <div role="group" aria-label="Pilih versi pratinjau" class="flex gap-1">
              <button
                v-for="k in (['email', 'whatsapp'] as const)"
                :key="k"
                type="button"
                class="btn btn-sm"
                :class="pratinjauKanal === k ? 'btn-secondary' : 'btn-ghost'"
                style="min-height: 44px"
                :aria-pressed="pratinjauKanal === k"
                @click="pratinjauKanal = k"
              >
                {{ k === 'email' ? 'Email' : 'WhatsApp' }}
              </button>
            </div>
          </div>
          <template v-if="pratinjau">
            <p v-if="pratinjauKanal === 'email'" class="b2s m-0">Subjek: {{ pratinjau.email.subjek }}</p>
            <p class="b2 m-0" style="white-space: pre-line; overflow-wrap: anywhere">{{ pratinjauKanal === 'email' ? pratinjau.email.teks : pratinjau.whatsapp.teks }}</p>
            <p class="b3 muted m-0">Nama diganti otomatis per orang. Tautan pribadi tiap orang ditambahkan otomatis.</p>
          </template>
          <p v-else-if="pratinjauGagal" class="b2 muted m-0">
            Pratinjau belum bisa dimuat. <button type="button" class="link b2" style="background: none; border: 0; cursor: pointer; padding: 0" @click="muatPratinjau">Coba lagi</button>
          </p>
          <div v-else class="skeleton" style="height: 120px" aria-busy="true"><span class="sr-only">Memuat pratinjau…</span></div>
        </div>
        <div>
          <label class="label" for="f-catatan">Catatan admin <span class="b3 muted">(opsional)</span></label>
          <textarea
            id="f-catatan"
            v-model="catatan"
            class="field"
            :class="{ 'field-error': fields.catatan || catatanTautan }"
            rows="3"
            maxlength="300"
            placeholder="Contoh: Terima kasih untuk yang sudah mengisi."
            :aria-invalid="!!fields.catatan || catatanTautan"
            aria-describedby="bantu-catatan"
            @input="fields.catatan && !catatanTautan && (fields = {}, pesanError = '')"
          ></textarea>
          <p v-if="fields.catatan || catatanTautan" class="error-text">{{ fields.catatan || PESAN_TAUTAN }}</p>
          <p id="bantu-catatan" class="help tnum">{{ catatan.length }}/300 karakter · teks biasa, tanpa tautan. Muncul sebelum tautan pribadi.</p>
        </div>
      </section>
      <button class="btn btn-ghost btn-sm self-start" type="button" style="min-height: 44px" @click="view = 'otomatis'">
        <i class="ri-alarm-line" aria-hidden="true"></i>Atur email otomatis harian
      </button>
      <p v-if="rk.otomatis.berikutnya" class="b3 muted m-0 tnum">Email otomatis berikutnya: {{ hariTglPendek(rk.otomatis.berikutnya) }} {{ jam(rk.otomatis.berikutnya) }} WIB.</p>
    </template>

    <template #actions>
      <template v-if="hasil">
        <button class="btn btn-primary" type="button" @click="emit('close')"><i class="ri-check-line" aria-hidden="true"></i>Selesai</button>
      </template>
      <template v-else-if="view === 'otomatis'">
        <span class="b3 muted mr-auto self-center">Perubahan tercatat di riwayat perubahan.</span>
        <button class="btn btn-secondary" type="button" @click="props.tampilan === 'otomatis' ? emit('close') : ((view = 'kirim'), isiOtomatis())">
          {{ props.tampilan === 'otomatis' ? 'Batal' : 'Kembali' }}
        </button>
        <button class="btn btn-primary" type="button" @click="simpanOtomatis"><i class="ri-check-line" aria-hidden="true"></i>{{ menyimpan ? 'Menyimpan…' : 'Simpan pengaturan' }}</button>
      </template>
      <template v-else>
        <span class="b3 muted mr-auto self-center">Tercatat di riwayat tiap orang.</span>
        <button class="btn btn-secondary" type="button" @click="emit('close')">Batal</button>
        <button class="btn btn-primary" type="button" @click="kirim"><i class="ri-send-plane-line" aria-hidden="true"></i>{{ mengirim ? 'Mengirim…' : 'Kirim pengingat' }}</button>
      </template>
    </template>
  </ModalDialog>
</template>
