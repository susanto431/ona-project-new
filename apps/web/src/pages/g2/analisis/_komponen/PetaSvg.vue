<script setup lang="ts">
/**
 * E4 · Gambar peta jaringan (SVG). Kelompok per divisi dalam grid 3 kolom, titik disusun pola bunga matahari
 * (yang paling banyak rekan di tengah). Tata letak dihitung sekali per data (computed), bukan setiap render;
 * sorotan orang terpilih dan hasil cari dihitung terpisah.
 * Gambar bersifat role="img" dengan ringkasan di aria-label; jalur keyboard lewat "Cari orang" dan "Lihat sebagai tabel".
 */
import { computed } from 'vue';
import { bentukPeran, gayaPeran, type OrangPeta } from './PetaBentuk';

const props = defineProps<{
  orang: OrangPeta[];
  garis: [number, number][];
  /** Kunci jaringan aktif (untuk peran per orang). */
  kunci: string;
  /** Urutan kelompok divisi (dari ringkasan); divisi lain menyusul. */
  urutDivisi: { id: string; nama: string }[];
  terpilih: number | null;
  cocok: number[];
  ringkasan: string;
}>();
const emit = defineEmits<{ pilih: [i: number] }>();

const KOLOM = 3;
const LEBAR = 300;
const TINGGI = 260;
const RX = 128;
const RY = 106;
const r1 = (n: number) => Math.round(n * 10) / 10;

const tata = computed(() => {
  const kelompok = new Map<string, { id: string; nama: string; anggota: OrangPeta[] }>();
  for (const u of props.urutDivisi) kelompok.set(u.id, { id: u.id, nama: u.nama, anggota: [] });
  for (const o of props.orang) {
    const id = o.divisiId ?? '_tanpa';
    let g = kelompok.get(id);
    if (!g) {
      g = { id, nama: o.divisi, anggota: [] };
      kelompok.set(id, g);
    }
    g.anggota.push(o);
  }
  const grup = [...kelompok.values()].filter((g) => g.anggota.length);
  const kolom = Math.min(KOLOM, Math.max(1, grup.length));
  const baris = Math.max(1, Math.ceil(grup.length / KOLOM));
  const pos = new Map<number, { x: number; y: number; cx: number }>();
  const kel = grup.map((g, gi) => {
    const cx = (gi % KOLOM) * LEBAR + LEBAR / 2;
    const cy = Math.floor(gi / KOLOM) * TINGGI + TINGGI / 2 + 14;
    const urut = [...g.anggota].sort((a, b) => b.rekan - a.rekan || a.nama.localeCompare(b.nama, 'id'));
    const c = Math.min(16, 92 / Math.sqrt(Math.max(1, urut.length)));
    urut.forEach((o, k) => {
      const r = c * Math.sqrt(k + 0.5);
      const a = k * 2.39996 + gi * 0.7;
      pos.set(o.i, { x: r1(cx + r * Math.cos(a)), y: r1(cy + r * Math.sin(a) * 0.85), cx });
    });
    return { id: g.id, nama: g.nama, n: g.anggota.length, cx, cy };
  });
  const titik = props.orang
    .filter((o) => pos.has(o.i))
    .map((o) => {
      const p = pos.get(o.i)!;
      const peran = o.peran[props.kunci] ?? 'tanpa_peran';
      return { i: o.i, nama: o.nama, x: p.x, y: p.y, d: bentukPeran(peran, p.x, p.y), gaya: gayaPeran(peran) };
    });
  let garisD = '';
  for (const [a, b] of props.garis) {
    const A = pos.get(a);
    const B = pos.get(b);
    if (A && B) garisD += `M${A.x} ${A.y}L${B.x} ${B.y}`;
  }
  return { kel, titik, pos, garisD, w: kolom * LEBAR, h: baris * TINGGI + 8 };
});

const garisTerpilih = computed(() => {
  const s = props.terpilih;
  if (s === null) return '';
  const pos = tata.value.pos;
  let d = '';
  for (const [a, b] of props.garis) {
    if (a !== s && b !== s) continue;
    const A = pos.get(a);
    const B = pos.get(b);
    if (A && B) d += `M${A.x} ${A.y}L${B.x} ${B.y}`;
  }
  return d;
});
const cocokSet = computed(() => new Set(props.cocok));
const nama = computed(() => new Map(props.orang.map((o) => [o.i, o.nama])));
const label = computed(() => {
  const ids = [...(props.terpilih !== null ? [props.terpilih] : []), ...props.cocok.filter((i) => i !== props.terpilih).slice(0, 6)];
  return ids
    .map((i) => {
      const p = tata.value.pos.get(i);
      if (!p) return null;
      const kanan = p.x >= p.cx;
      return { i, x: kanan ? p.x + 10 : p.x - 10, y: p.y + 4, anchor: kanan ? 'start' : 'end', t: nama.value.get(i) ?? '', tebal: i === props.terpilih };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
});
const cincin = computed(() =>
  [...props.cocok.filter((i) => i !== props.terpilih), ...(props.terpilih !== null ? [props.terpilih] : [])]
    .map((i) => ({ i, p: tata.value.pos.get(i), tebal: i === props.terpilih }))
    .filter((c) => !!c.p),
);
const redup = (i: number) => cocokSet.value.size > 0 && !cocokSet.value.has(i) && i !== props.terpilih;
</script>

<template>
  <svg :viewBox="`0 0 ${tata.w} ${tata.h}`" role="img" :aria-label="props.ringkasan" style="width: 100%; height: auto; display: block">
    <g v-for="k in tata.kel" :key="k.id">
      <ellipse :cx="k.cx" :cy="k.cy" :rx="RX" :ry="RY" fill="none" stroke-dasharray="4 4" style="stroke: var(--line-grey)" />
      <text :x="k.cx" :y="k.cy - RY - 8" text-anchor="middle" font-size="13" font-weight="600" style="fill: var(--text-black)">{{ k.nama }} · {{ k.n }}</text>
    </g>
    <path :d="tata.garisD" fill="none" stroke-width="0.6" opacity="0.45" style="stroke: var(--color-monochrome-500)" />
    <path v-if="garisTerpilih" :d="garisTerpilih" fill="none" stroke-width="1.6" style="stroke: var(--action)" />
    <path
      v-for="t in tata.titik"
      :key="t.i"
      :d="t.d"
      :style="{ fill: t.gaya.fill, stroke: t.gaya.stroke, strokeWidth: t.gaya.strokeWidth, opacity: redup(t.i) ? 0.3 : 1, cursor: 'pointer' }"
      @click="emit('pilih', t.i)"
    >
      <title>{{ t.nama }}</title>
    </path>
    <circle
      v-for="c in cincin"
      :key="`c${c.i}`"
      :cx="c.p?.x"
      :cy="c.p?.y"
      :r="c.tebal ? 11 : 9"
      fill="none"
      :stroke-width="c.tebal ? 2.5 : 2"
      :style="{ stroke: c.tebal ? 'var(--text-black)' : 'var(--status-info-text)', pointerEvents: 'none' }"
    />
    <text
      v-for="l in label"
      :key="`t${l.i}`"
      :x="l.x"
      :y="l.y"
      :text-anchor="l.anchor"
      font-size="12"
      :font-weight="l.tebal ? 600 : 400"
      paint-order="stroke"
      stroke-width="3"
      style="fill: var(--text-black); stroke: var(--bg-light); pointer-events: none"
    >
      {{ l.t }}
    </text>
  </svg>
</template>
