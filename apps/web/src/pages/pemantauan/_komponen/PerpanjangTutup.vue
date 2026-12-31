<script setup lang="ts">
/**
 * C4 · Tutup pengumpulan (pemicu sekunder → modal → konfirmasi akhir btn-danger). "Perpanjang saja" membuka jendela
 * Ubah jadwal yang sama dengan Jadwal & akses (keputusan A3, 31 Des 2026; MVP-A4c) lewat event `ubah`.
 */
import { computed, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { angka1, gabungNama, jam, tglPanjang, type Ringkasan } from './tipe';

const props = defineProps<{ open: boolean; mode: 'perpanjang' | 'tutup'; rk: Ringkasan }>();
const emit = defineEmits<{ close: []; selesai: []; ubah: [] }>();
const toast = useToast();

const m = ref<'bawah' | 'final'>('final');
const pilihan = ref<'ext' | 'close' | null>(null);
const alasan = ref('');
const fields = ref<Record<string, string>>({});
const pesan = ref('');
const proses = ref(false);

const diBawah = computed(() => props.rk.ambang.perlu > 0 || props.rk.ambang.divisiDiBawah.length > 0);
const tutupSekarang = computed(() => props.rk.gelombang.tutup);
const jamTutup = computed(() => jam(tutupSekarang.value)); // "17.00"
watch(
  () => props.open,
  (o) => {
    if (!o) return;
    m.value = diBawah.value ? 'bawah' : 'final';
    pilihan.value = null;
    alasan.value = '';
    fields.value = {};
    pesan.value = '';
  },
  { immediate: true },
);

const divBawah = computed(() => props.rk.perDivisi.filter((d) => !d.tercapai));
const divAtas = computed(() => props.rk.perDivisi.filter((d) => d.tercapai));
const rentangAtas = computed(() => {
  const ps = divAtas.value.map((d) => d.persen);
  if (!ps.length) return '';
  const lo = Math.min(...ps);
  const hi = Math.max(...ps);
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`;
});
const judulTutup = computed(() => (props.rk.gelombang.sisaHari > 0 ? 'Tutup pengumpulan lebih awal?' : 'Tutup pengumpulan?'));
const subJadwal = computed(
  () => `Hari ke-${props.rk.gelombang.hariKe} dari ${props.rk.gelombang.totalHari} · jadwal tutup ${tglPanjang(tutupSekarang.value)} pukul ${jamTutup.value} WIB.`,
);
const teksKunci = computed(() =>
  props.rk.angka.sebagian
    ? `Tidak ada yang bisa mengisi atau mengubah jawaban lagi, termasuk ${props.rk.angka.sebagian} orang yang baru mengisi sebagian.`
    : 'Tidak ada yang bisa mengisi atau mengubah jawaban lagi.',
);
const analisTeks = computed(() => (props.rk.analis.length ? `Tim analis, ${gabungNama(props.rk.analis)}, diberi tahu untuk mulai analisis.` : 'Tim analis diberi tahu untuk mulai analisis.'));

function keKonfirmasi() {
  fields.value = {};
  pesan.value = '';
  const f: Record<string, string> = {};
  if (!pilihan.value) f.langkah = 'Pilih salah satu langkah.';
  if (pilihan.value === 'close' && alasan.value.trim().length < 10) f.alasan = alasan.value.trim() ? 'Tulis alasan minimal 10 karakter. Alasan ini masuk laporan.' : 'Tulis alasannya. Alasan ini masuk laporan.';
  if (Object.keys(f).length) {
    fields.value = f;
    pesan.value = `Ada ${Object.keys(f).length} hal yang perlu diperbaiki`;
    return;
  }
  m.value = 'final';
}

async function tutup() {
  proses.value = true;
  pesan.value = '';
  try {
    const r = await post<{ ditutupPada: string; analis: string[] }>('/admin/pemantauan/tutup', { alasan: diBawah.value ? alasan.value.trim() : undefined, konfirmasi: true });
    toast.show(
      `Pengumpulan ditutup · ${tglPanjang(r.ditutupPada)}, ${jam(r.ditutupPada)} WIB. Semua tautan dan pengisian sudah dimatikan.${r.analis.length ? ` ${gabungNama(r.analis)} sudah diberi tahu.` : ''}`,
      8000,
    );
    emit('selesai');
    emit('close');
  } catch (e) {
    if (e instanceof ApiError && e.fields.alasan) {
      fields.value = { alasan: e.fields.alasan };
      pesan.value = 'Ada 1 hal yang perlu diperbaiki';
      m.value = 'bawah';
      pilihan.value = 'close';
    } else pesan.value = e instanceof ApiError ? e.message : 'Pengumpulan belum ditutup. Coba lagi.';
  } finally {
    proses.value = false;
  }
}
</script>

<template>
  <ModalDialog
    :open="open"
    :title="m === 'bawah' ? judulTutup : 'Tutup pengumpulan sekarang?'"
    :width="640"
    @close="emit('close')"
  >
    <!-- ============ TUTUP · DI BAWAH AMBANG ============ -->
    <template v-if="m === 'bawah'">
      <p class="b2 muted tnum m-0">{{ subJadwal }}</p>
      <ErrorSummary :message="pesan" :fields="fields" :labels="{ langkah: 'Langkah', alasan: 'Alasan' }" />
      <div class="info flex items-start gap-2" role="note" style="background: var(--status-warn-bg)">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
        <span class="b2"
          ><span class="b2s">Belum mencapai batas minimal pengisian.</span>
          <template v-if="divBawah.length"> Hasil {{ gabungNama(divBawah.map((d) => d.nama)) }} bisa kurang mewakili.</template> Catatan ini akan muncul di laporan.</span
        >
      </div>
      <div class="table-scroll" role="region" aria-label="Keadaan terhadap ambang" tabindex="0">
        <table class="t" style="min-width: 560px">
          <thead>
            <tr><th scope="col">Bagian</th><th scope="col" class="num">Selesai</th><th scope="col" class="num">Orang</th><th scope="col" class="num">Ambang</th><th scope="col">Keadaan</th></tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" class="b2">Seluruh perusahaan</th>
              <td class="num">{{ angka1(rk.angka.persen) }}%</td>
              <td class="num">{{ rk.angka.selesai }} dari {{ rk.angka.diundang }}</td>
              <td class="num">{{ rk.ambang.total }}%</td>
              <td><span class="pill" :class="rk.ambang.perlu ? 'pill-warn' : 'pill-good'">{{ rk.ambang.perlu ? `Perlu ${rk.ambang.perlu} lagi` : 'Tercapai' }}</span></td>
            </tr>
            <tr v-for="d in divBawah" :key="d.nama">
              <th scope="row" class="b2">{{ d.nama }}</th>
              <td class="num">{{ d.persen }}%</td>
              <td class="num">{{ d.selesai }} dari {{ d.diundang }}</td>
              <td class="num">{{ rk.ambang.unit }}%</td>
              <td><span class="pill pill-warn">Perlu {{ d.perlu }} lagi</span></td>
            </tr>
            <tr v-if="divAtas.length">
              <th scope="row" class="b2">{{ divAtas.length }} divisi lainnya</th>
              <td class="num">{{ rentangAtas }}</td>
              <td class="num">{{ divAtas.reduce((a, d) => a + d.selesai, 0) }} dari {{ divAtas.reduce((a, d) => a + d.diundang, 0) }}</td>
              <td class="num">{{ rk.ambang.unit }}%</td>
              <td><span class="pill pill-good">Tercapai</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <fieldset id="f-langkah" class="m-0 p-0 flex flex-col gap-2" style="border: 0">
        <legend class="label">Pilih langkah Anda <span class="b3 muted">(wajib)</span></legend>
        <label class="section flex items-start gap-3" style="cursor: pointer" :style="pilihan === 'ext' ? 'border-color: var(--action); background: var(--action-soft)' : ''">
          <input v-model="pilihan" type="radio" name="langkah" value="ext" class="check" style="margin-top: 2px" @change="fields = {}; pesan = ''" />
          <span class="flex flex-col"><span class="b2s">Perpanjang saja</span><span class="b3 muted">Pengumpulan tetap terbuka sampai tanggal baru.</span></span>
        </label>
        <label class="section flex items-start gap-3" style="cursor: pointer" :style="pilihan === 'close' ? 'border-color: var(--action); background: var(--action-soft)' : ''">
          <input v-model="pilihan" type="radio" name="langkah" value="close" class="check" style="margin-top: 2px" @change="fields = {}; pesan = ''" />
          <span class="flex flex-col"><span class="b2s">Tetap tutup dengan catatan</span><span class="b3 muted">Alasan Anda masuk laporan sebagai catatan.</span></span>
        </label>
        <p v-if="fields.langkah" class="error-text">{{ fields.langkah }}</p>
      </fieldset>
      <div v-if="pilihan === 'close'">
        <label class="label" for="f-alasan">Alasan menutup di bawah ambang <span class="b3 muted">(wajib)</span></label>
        <textarea
          id="f-alasan"
          v-model="alasan"
          class="field"
          :class="{ 'field-error': fields.alasan }"
          rows="3"
          maxlength="300"
          placeholder="Contoh: Analisis harus mulai 13 Jan karena rapat direksi 25 Jan tidak bisa diundur."
          :aria-invalid="!!fields.alasan"
          aria-describedby="bantu-alasan"
        ></textarea>
        <p v-if="fields.alasan" class="error-text">{{ fields.alasan }}</p>
        <p id="bantu-alasan" class="help tnum">{{ alasan.length }}/300 karakter · dibaca tim analis dan tercantum di laporan.</p>
      </div>
    </template>

    <!-- ============ KONFIRMASI AKHIR ============ -->
    <template v-else>
      <p class="b2 muted tnum m-0">
        {{ diBawah ? `Di bawah ambang · ${angka1(rk.angka.persen)}% selesai (${rk.angka.selesai} dari ${rk.angka.diundang}).` : subJadwal }}
      </p>
      <p v-if="pesan" class="error-text" role="alert">{{ pesan }}</p>
      <div v-if="!diBawah" class="section flex flex-wrap items-center justify-between gap-2">
        <span class="b2 tnum"><span class="b2s">{{ angka1(rk.angka.persen) }}% selesai</span> · {{ rk.angka.selesai }} dari {{ rk.angka.diundang }} · semua divisi {{ rk.ambang.unit }}% atau lebih</span>
        <span class="pill pill-good">Ambang tercapai</span>
      </div>
      <div id="dampak-akhir" class="flex flex-col gap-2">
        <span class="b2s">Yang terjadi saat ditutup</span>
        <ul class="b2 m-0 p-0 flex flex-col gap-2" style="list-style: none">
          <li class="flex items-start gap-2"><i class="ri-link-unlink" aria-hidden="true" style="font-size: 20px"></i><span>Semua tautan pribadi dan tautan masuk akun langsung dimatikan.</span></li>
          <li class="flex items-start gap-2">
            <i class="ri-lock-line" aria-hidden="true" style="font-size: 20px"></i
            ><span class="tnum">{{ teksKunci }}</span>
          </li>
          <li class="flex items-start gap-2"><i class="ri-alarm-line" aria-hidden="true" style="font-size: 20px"></i><span>Email otomatis dan antrean WhatsApp berhenti.</span></li>
          <li class="flex items-start gap-2"><i class="ri-notification-3-line" aria-hidden="true" style="font-size: 20px"></i><span>{{ analisTeks }}</span></li>
        </ul>
      </div>
      <div v-if="diBawah" class="section flex flex-col gap-1">
        <span class="b3 muted">Catatan di laporan</span>
        <span class="b2">"{{ alasan.trim() }}"</span>
      </div>
      <p class="b2s m-0">Ini tidak bisa dibatalkan.</p>
    </template>

    <template #actions>
      <template v-if="m === 'bawah'">
        <span class="b3 muted mr-auto self-center">Langkah berikutnya: konfirmasi akhir.</span>
        <button class="btn btn-secondary" type="button" @click="emit('close')">Batal</button>
        <button v-if="pilihan === 'ext'" class="btn btn-primary" type="button" @click="emit('ubah')">
          <i class="ri-calendar-line" aria-hidden="true"></i>Lanjut ubah jadwal
        </button>
        <button v-else class="btn btn-secondary" type="button" @click="keKonfirmasi">Lanjut ke konfirmasi<i class="ri-arrow-right-line" aria-hidden="true"></i></button>
      </template>
      <template v-else>
        <button v-if="diBawah" class="btn btn-secondary" type="button" @click="m = 'bawah'">Kembali</button>
        <button v-else class="btn btn-secondary" type="button" @click="emit('close')">Batal</button>
        <button class="btn btn-danger" type="button" @click="tutup"><i class="ri-lock-line" aria-hidden="true"></i>{{ proses ? 'Menutup…' : 'Ya, tutup pengumpulan' }}</button>
      </template>
    </template>
  </ModalDialog>
</template>
