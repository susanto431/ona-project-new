<script setup lang="ts">
/**
 * A4 langkah 3 · Kalimat pengantar (disetujui 28 Des 2026): pesan pembuka undangan dan pengingat (email + WhatsApp),
 * kata pengantar di halaman sambutan survei, dan penanda tangan opsional. Kosong = teks bawaan.
 * Sapaan, tautan pribadi, batas waktu, dan kalimat privasi selalu ditambahkan otomatis oleh server.
 * Kunci: undangan/halaman/penanda tangan setelah undangan pertama terkirim; pengingat sampai survei ditutup.
 */
import { computed, onMounted, reactive, ref } from 'vue';
import { get, put } from '@/lib/api';
import { fmtTglJam } from '@/lib/format';
import { useToast } from '@/stores/toast';
import Notice from './Notice.vue';
import { errFields, errMsg } from './useLoad';

type Data = {
  perusahaan: string;
  undangan: string;
  pengingat: string;
  halaman: string;
  nama: string;
  jabatan: string;
  bawaan: { undangan: string; pengingat: string; halaman: string };
  batas: { undangan: number; pengingat: number; halaman: number; nama: number; jabatan: number };
  menit: number | null;
  endsAt: string | null;
  kunci: { undangan: boolean; pengingat: boolean };
  terkirimPertama: string | null;
};
type Kunci = 'undangan' | 'pengingat' | 'halaman' | 'nama' | 'jabatan';

const toast = useToast();
const data = ref<Data | null>(null);
const loadErr = ref<string | null>(null);
const f = reactive({ undangan: '', pengingat: '', halaman: '', nama: '', jabatan: '' });
const coba = ref(false);
const serverErr = ref<Record<string, string>>({});
const serverMsg = ref('');
const sibuk = ref(false);
const tab = ref<'undangan' | 'pengingat' | 'wa' | 'halaman'>('undangan');

function isi(d: Data) {
  data.value = d;
  Object.assign(f, { undangan: d.undangan, pengingat: d.pengingat, halaman: d.halaman, nama: d.nama, jabatan: d.jabatan });
}
async function load() {
  loadErr.value = null;
  try {
    isi(await get<Data>('/admin/pengantar'));
  } catch (e) {
    loadErr.value = errMsg(e);
  }
}
onMounted(load);

const perusahaan = computed(() => data.value?.perusahaan ?? '');
const CONTOH = computed(() => ({
  undangan: `Tahun ini ${perusahaan.value} ingin memahami bagaimana kerja sama antardivisi berjalan, supaya koordinasi makin lancar dan beban kerja lebih merata.\n\nKami mengajak Anda mengisi survei singkat tentang dengan siapa Anda biasa bekerja sama, berbagi informasi, dan meminta saran.`,
  pengingat: 'Terima kasih kepada rekan-rekan yang sudah mengisi. Bila Anda belum sempat, masih ada waktu sampai batas di bawah. Setiap jawaban membuat peta kerja sama kita lebih lengkap.',
  halaman: `Rekan-rekan, survei ini membantu kami melihat bagaimana informasi dan kerja sama mengalir di ${perusahaan.value}. Hasilnya dipakai untuk memperbaiki cara kerja antardivisi, bukan untuk menilai siapa pun.\n\nMohon isi sesuai pengalaman Anda sehari-hari. Terima kasih atas waktunya.`,
}));

const kunciField = (k: Kunci) => (k === 'pengingat' ? !!data.value?.kunci.pengingat : !!data.value?.kunci.undangan);
const semuaTerkunci = computed(() => !!data.value?.kunci.undangan && !!data.value?.kunci.pengingat);
const dirty = computed(() => !!data.value && (['undangan', 'pengingat', 'halaman', 'nama', 'jabatan'] as Kunci[]).some((k) => f[k].trim() !== (data.value![k] ?? '').trim()));

/** Pemeriksaan cepat di layar; server tetap yang menentukan (deteksi tautan lengkap). */
const TAUTAN = /(https?:\/\/|www\.|wa\.me|bit\.ly|s\.id\/|\.(com|id|co|net|org|ai|dev|click)(\/|\b))/i;
function salah(k: Kunci): string | null {
  const v = f[k].trim();
  const max = data.value?.batas[k] ?? 600;
  if (v.length > max) return `Maksimal ${max} karakter.`;
  if (v && TAUTAN.test(v)) return 'Hapus tautan atau alamat web. Tautan pribadi responden sudah ditambahkan otomatis.';
  if (/anonim/i.test(v)) return 'Survei ini tidak anonim: tim analis melihat nama. Ganti misalnya dengan "nama Anda tidak tampil di laporan untuk manajemen".';
  if (k === 'nama' && !v && f.jabatan.trim()) return 'Isi nama penanda tangan, atau kosongkan jabatan.';
  return null;
}
const galat = computed(() => {
  const e: Record<string, string> = { ...serverErr.value };
  if (coba.value) for (const k of ['undangan', 'pengingat', 'halaman', 'nama', 'jabatan'] as Kunci[]) {
    const m = salah(k);
    if (m) e[k] = m;
  }
  return e;
});
const nGalat = computed(() => Object.keys(galat.value).length);

async function simpan() {
  if (sibuk.value) return;
  coba.value = true;
  serverErr.value = {};
  serverMsg.value = '';
  if (nGalat.value) return;
  sibuk.value = true;
  try {
    isi(await put<Data>('/admin/pengantar', { ...f }));
    coba.value = false;
    toast.show('Kalimat pengantar tersimpan. Tercatat di Riwayat perubahan.');
  } catch (e) {
    serverErr.value = errFields(e);
    serverMsg.value = Object.keys(serverErr.value).length ? '' : errMsg(e);
    if (!Object.keys(serverErr.value).length) await load();
  } finally {
    sibuk.value = false;
  }
}
function batal() {
  if (data.value) isi(data.value);
  coba.value = false;
  serverErr.value = {};
  serverMsg.value = '';
}

// ---------- Pratinjau (cermin teks server; tautan disamarkan) ----------
const par = (v: string) => v.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
const fmtWib = (d: string | null) =>
  d
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(new Date(d))
        .replace(':', '.') + ' WIB'
    : null;
const batasTeks = computed(() => fmtWib(data.value?.endsAt ?? null));
const pembuka = computed(() => ({
  undangan: f.undangan.trim() ? par(f.undangan) : [data.value?.bawaan.undangan ?? ''],
  pengingat: f.pengingat.trim() ? par(f.pengingat) : [data.value?.bawaan.pengingat ?? ''],
  halaman: f.halaman.trim() ? par(f.halaman) : [data.value?.bawaan.halaman ?? ''],
}));
const ttd = computed(() => (f.nama.trim() ? { nama: f.nama.trim(), jabatan: f.jabatan.trim() } : null));
const PRIVASI = 'Ini bukan penilaian kinerja. Atasan, kepala unit, dan admin tidak melihat jawaban Anda.';
const TABS = [
  { k: 'undangan', label: 'Undangan', icon: 'ri-mail-line' },
  { k: 'pengingat', label: 'Pengingat', icon: 'ri-alarm-line' },
  { k: 'wa', label: 'WhatsApp', icon: 'ri-whatsapp-line' },
  { k: 'halaman', label: 'Halaman survei', icon: 'ri-smartphone-line' },
] as const;
</script>

<template>
  <section id="pengantar" class="section flex flex-col gap-4" aria-labelledby="a4-pengantar-h">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 id="a4-pengantar-h" class="h3 m-0">Kalimat pengantar</h3>
        <p class="b3 muted m-0">Tulis sendiri pembuka pesan dan kata pengantar survei. Kosong = teks bawaan.</p>
      </div>
      <span class="pill" :class="dirty ? 'pill-warn' : data && (data.undangan || data.pengingat || data.halaman || data.nama) ? 'pill-info' : 'pill-neutral'">
        {{ dirty ? 'Belum disimpan' : data && (data.undangan || data.pengingat || data.halaman || data.nama) ? 'Sudah diubah' : 'Teks bawaan' }}
      </span>
    </div>

    <Notice v-if="loadErr" kind="alert"><span>{{ loadErr }}</span><button class="btn btn-secondary btn-sm" type="button" @click="load">Coba lagi</button></Notice>
    <template v-else-if="data">
      <Notice v-if="semuaTerkunci" kind="info"><span>Survei sudah ditutup. Kalimat pengantar tidak bisa diubah lagi.</span></Notice>
      <Notice v-else-if="data.kunci.undangan" kind="info">
        <span>Undangan pertama terkirim {{ data.terkirimPertama ? fmtTglJam(data.terkirimPertama) : '' }}. Pesan undangan, kata pengantar, dan penanda tangan terkunci supaya semua responden membaca teks yang sama. Pesan pengingat masih bisa diubah.</span>
      </Notice>
      <Notice v-if="coba && nGalat" kind="alert"><span class="b2s tnum">{{ nGalat }} isian perlu diperbaiki sebelum disimpan.</span></Notice>
      <Notice v-else-if="serverMsg" kind="alert"><span>{{ serverMsg }}</span></Notice>

      <div class="flex flex-wrap items-start gap-6">
        <div class="flex flex-col gap-4" style="flex: 1 1 380px; min-width: 0">
          <div v-for="k in (['undangan', 'pengingat', 'halaman'] as const)" :key="k" class="flex flex-col gap-1">
            <div class="flex flex-wrap items-end justify-between gap-2">
              <label class="label m-0" :for="`a4-p-${k}`">{{ k === 'undangan' ? 'Pesan pembuka undangan' : k === 'pengingat' ? 'Pesan pembuka pengingat' : 'Kata pengantar di halaman survei' }}</label>
              <span v-if="!kunciField(k)" class="flex gap-1">
                <button class="btn btn-ghost btn-sm" type="button" @click="f[k] = CONTOH[k]">Isi dengan contoh</button>
                <button class="btn btn-ghost btn-sm" type="button" @click="f[k] = ''">Pakai teks bawaan</button>
              </span>
            </div>
            <textarea
              :id="`a4-p-${k}`"
              v-model="f[k]"
              class="field"
              :class="{ 'field-error': !!galat[k] }"
              :rows="k === 'halaman' ? 5 : 4"
              :maxlength="data.batas[k]"
              :placeholder="data.bawaan[k]"
              :disabled="kunciField(k)"
              :aria-invalid="galat[k] ? 'true' : undefined"
              :aria-describedby="`${galat[k] ? `a4-p-${k}-e ` : ''}a4-p-${k}-h`"
            ></textarea>
            <span v-if="galat[k]" :id="`a4-p-${k}-e`" class="error-text">{{ galat[k] }}</span>
            <span :id="`a4-p-${k}-h`" class="help">
              {{
                k === 'undangan'
                  ? 'Dipakai di email dan WhatsApp undangan. Selalu ditambahkan otomatis: sapaan nama, tautan pribadi, batas waktu, perkiraan waktu, dan kalimat privasi.'
                  : k === 'pengingat'
                    ? 'Dipakai di email dan WhatsApp pengingat. Bisa diubah sampai survei ditutup; berlaku untuk pengingat berikutnya.'
                    : 'Tampil di halaman sambutan, sebelum pemberitahuan peserta (yang tetap utuh). Baris kosong = paragraf baru.'
              }}
              <span class="tnum">{{ f[k].length }} / {{ data.batas[k] }} karakter</span>
            </span>
          </div>
          <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0">
            <legend class="label" style="padding: 0; margin-bottom: 8px">Ditandatangani oleh <span class="b3 muted">(boleh dikosongkan)</span></legend>
            <div class="flex flex-wrap gap-3">
              <div style="flex: 1 1 180px; min-width: 0">
                <label class="b3 muted" for="a4-p-nama">Nama</label>
                <input id="a4-p-nama" v-model="f.nama" class="field" :class="{ 'field-error': !!galat.nama }" :maxlength="data.batas.nama" :disabled="kunciField('nama')" :aria-invalid="galat.nama ? 'true' : undefined" />
                <span v-if="galat.nama" class="error-text">{{ galat.nama }}</span>
              </div>
              <div style="flex: 1 1 180px; min-width: 0">
                <label class="b3 muted" for="a4-p-jabatan">Jabatan</label>
                <input id="a4-p-jabatan" v-model="f.jabatan" class="field" :class="{ 'field-error': !!galat.jabatan }" :maxlength="data.batas.jabatan" placeholder="Contoh: Direktur Utama" :disabled="kunciField('jabatan')" />
                <span v-if="galat.jabatan" class="error-text">{{ galat.jabatan }}</span>
              </div>
            </div>
            <span class="help">Tampil di akhir email/WhatsApp undangan dan pengingat, serta di halaman sambutan. Pesan dari pimpinan biasanya menaikkan jumlah pengisi.</span>
          </fieldset>
          <div v-if="!semuaTerkunci" class="flex flex-wrap justify-end gap-3">
            <button class="btn btn-secondary" type="button" :disabled="!dirty || sibuk" @click="batal">Batal</button>
            <button class="btn btn-primary" type="button" :disabled="!dirty || sibuk" :aria-busy="sibuk" @click="simpan">{{ sibuk ? 'Menyimpan…' : 'Simpan kalimat pengantar' }}</button>
          </div>
        </div>

        <div class="flex flex-col gap-3" style="flex: 1 1 340px; min-width: 0">
          <span class="b2s">Pratinjau</span>
          <div role="tablist" aria-label="Jenis pratinjau" class="flex flex-wrap gap-2">
            <button
              v-for="t in TABS"
              :key="t.k"
              type="button"
              role="tab"
              :aria-selected="tab === t.k"
              class="btn btn-sm"
              :class="tab === t.k ? 'btn-secondary' : 'btn-ghost'"
              @click="tab = t.k"
            >
              <i :class="t.icon" aria-hidden="true"></i>{{ t.label }}
            </button>
          </div>
          <div role="tabpanel" class="b2 flex flex-col gap-2" style="padding: 16px; border: 1px solid var(--line-grey); border-radius: 8px; background: var(--bg-light)">
            <template v-if="tab === 'undangan' || tab === 'pengingat'">
              <span class="b3 muted">Subjek: {{ tab === 'undangan' ? `Undangan survei jaringan kerja ${perusahaan}` : `Pengingat: survei jaringan kerja ${perusahaan}` }}</span>
              <span class="muted">Halo [nama pegawai],</span>
              <div class="a4-mine"><p v-for="(x, i) in pembuka[tab]" :key="i" class="m-0">{{ x }}</p></div>
              <span v-if="tab === 'pengingat'" class="muted">Jawaban yang sudah tersimpan tidak hilang.</span>
              <span class="muted">Tautan pribadi Anda (jangan diteruskan ke orang lain): …/r/••••••</span>
              <span class="muted tnum">{{ batasTeks ? `Bisa diisi sampai ${batasTeks}.` : 'Batas waktu mengikuti jadwal.' }}{{ tab === 'undangan' && data.menit ? ` Perkiraan waktu ±${data.menit} menit.` : '' }}</span>
              <span class="muted">{{ PRIVASI }}</span>
              <div v-if="ttd" class="a4-mine"><p class="m-0">Salam,<br /><span class="b2s">{{ ttd.nama }}</span><br />{{ ttd.jabatan ? `${ttd.jabatan}, ${perusahaan}` : perusahaan }}</p></div>
            </template>
            <template v-else-if="tab === 'wa'">
              <span class="muted">Halo [nama depan],</span>
              <div class="a4-mine"><p v-for="(x, i) in pembuka.undangan" :key="i" class="m-0">{{ x }}</p></div>
              <span class="muted">Tautan pribadi Anda (jangan dibagikan): …/r/••••••</span>
              <span class="muted tnum">{{ batasTeks ? `Bisa diisi sampai ${batasTeks}.` : '' }}{{ data.menit ? ` Perkiraan waktu ±${data.menit} menit.` : '' }}</span>
              <span class="muted">{{ PRIVASI }}</span>
              <div v-if="ttd" class="a4-mine">{{ ttd.jabatan ? `${ttd.nama}, ${ttd.jabatan}` : ttd.nama }}</div>
              <span class="b3 muted">Contoh WhatsApp undangan. Pengingat WhatsApp memakai pesan pembuka pengingat.</span>
            </template>
            <template v-else>
              <span class="h3 m-0">Halo, [nama depan]</span>
              <div class="a4-mine"><p v-for="(x, i) in pembuka.halaman" :key="i" class="m-0">{{ x }}</p>
                <p v-if="ttd" class="m-0"><span class="b2s">{{ ttd.nama }}</span><br /><span class="b3 muted">{{ ttd.jabatan ? `${ttd.jabatan}, ${perusahaan}` : perusahaan }}</span></p>
              </div>
              <span class="muted">Jumlah pertanyaan, batas waktu, dan "Siapa yang melihat jawaban Anda" tampil otomatis di bawahnya. Pemberitahuan peserta tetap utuh di langkah berikutnya.</span>
            </template>
          </div>
          <span class="b3 muted">Bagian berlatar hijau muda adalah tulisan Anda; sisanya otomatis.</span>
        </div>
      </div>
    </template>
    <span v-else class="b2 muted">Memuat…</span>
  </section>
</template>

<style>
.a4-mine { background: var(--action-soft); border-radius: 6px; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }
</style>
