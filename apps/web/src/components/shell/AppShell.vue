<script setup lang="ts">
/**
 * App shell bersama (BRIEF-BERSAMA §6): menu samping per peran, header dengan perusahaan aktif,
 * dan menu profil berisi pengalih peran ("Masuk sebagai"). Menu yang bukan hak peran tidak ditampilkan.
 * Mode admin platform (MVP-D1/D2): menu Perusahaan + Admin platform, penanda "Admin platform · HCC" di header.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuth, type Choice } from '@/stores/auth';
import { ROLE_LABEL, initials } from '@/lib/format';
import LogoCapture from '@/components/LogoCapture.vue';

const props = defineProps<{ breadcrumb?: { label: string; to?: string }[] }>();
const auth = useAuth();
const route = useRoute();
const router = useRouter();
const profileOpen = ref(false);
const profileRef = ref<HTMLElement | null>(null);
// Layar kecil (< 1024 px): menu samping dilipat di balik tombol "Menu".
const navOpen = ref(false);
watch(() => route.fullPath, () => (navOpen.value = false));

/**
 * Menu per peran (G2-SPESIFIKASI "Menu per peran" dan papan E1–E15). Kelompok bisa punya judul kecil ("Langkah analisis")
 * dan garis pemisah. `step` = nomor langkah analisis (status langkah diisi pembangun E1 bila perlu).
 */
type Item = { label: string; to?: string; icon?: string; note?: string; step?: number };
type Group = { title?: string; divider?: boolean; items: Item[] };
const BANTUAN: Item = { label: 'Bantuan', to: '/bantuan', icon: 'question' };
/** Keputusan PO 31 Des: "Perbandingan antargelombang" hanya tampil bila ukur ulang sudah dijadwalkan (flag dari /auth/me). */
const PERBANDINGAN = '/hasil/perbandingan';
const menu = computed<{ groups: Group[]; settings: Item[] }>(() => {
  const m = menuPeran.value;
  if (auth.me?.ukurUlangTerjadwal) return m;
  return { ...m, groups: m.groups.map((g) => ({ ...g, items: g.items.filter((i) => i.to !== PERBANDINGAN) })) };
});
const menuPeran = computed<{ groups: Group[]; settings: Item[] }>(() => {
  if (auth.platformMode) {
    return {
      groups: [{ items: [{ label: 'Perusahaan', to: '/platform', icon: 'building-2' }, { label: 'Admin platform', to: '/platform/admin', icon: 'shield-user' }] }],
      settings: [],
    };
  }
  switch (auth.role) {
    case 'company_admin':
      return {
        groups: [
          {
            items: [
              { label: 'Beranda', to: '/admin', icon: 'home' },
              { label: 'Data pegawai', to: '/admin/pegawai', icon: 'team' },
              { label: 'Kuesioner', to: '/admin/kuesioner', icon: 'survey' },
              { label: 'Jadwal & akses', to: '/admin/jadwal', icon: 'calendar' },
              { label: 'Pemantauan', to: '/admin/pemantauan', icon: 'bar-chart-box' },
              { label: 'Ukur ulang', to: '/admin/ukur-ulang', icon: 'loop-right' },
            ],
          },
        ],
        settings: [
          { label: 'Pengguna & peran', to: '/admin/pengguna', icon: 'user-settings' },
          { label: 'Sifat kerja tim', to: '/admin/sifat-kerja', icon: 'team' },
          { label: 'Riwayat akses data dengan identitas peserta', to: '/admin/riwayat-akses', icon: 'shield-user' },
          { label: 'Riwayat perubahan', to: '/admin/riwayat', icon: 'history' },
          BANTUAN,
        ],
      };
    case 'analyst':
      return {
        groups: [
          { items: [{ label: 'Ruang analisis', to: '/analisis', icon: 'dashboard' }] },
          {
            title: 'Langkah analisis',
            items: [
              { label: 'Uji kualitas data', to: '/analisis/uji-kualitas', step: 1 },
              { label: 'Sifat kerja tim', to: '/analisis/sifat-kerja', step: 2 },
              { label: 'Peta dan pola', to: '/analisis/peta', step: 3 },
              { label: 'Validasi temuan', to: '/analisis/temuan', step: 4 },
              { label: 'Terbitkan', to: '/analisis/terbitkan', step: 5 },
            ],
          },
          { title: 'Opsional · tidak menahan Terbitkan', items: [{ label: 'Triangulasi data tambahan', to: '/analisis/triangulasi', icon: 'stack' }] },
          { items: [{ label: 'Program tindak lanjut', to: '/program', icon: 'flag' }] },
          {
            title: 'Lainnya',
            divider: true,
            items: [
              { label: 'Kuesioner', to: '/admin/kuesioner', icon: 'survey' },
              { label: 'Pemantauan', to: '/admin/pemantauan', icon: 'bar-chart-box' },
              { label: 'Parameter', to: '/analisis/parameter', icon: 'settings-3' },
              BANTUAN,
            ],
          },
        ],
        settings: [],
      };
    case 'hr_manager':
      return {
        groups: [
          {
            items: [
              { label: 'Hasil survei', to: '/hasil', icon: 'pie-chart' },
              { label: 'Perbandingan antargelombang', to: '/hasil/perbandingan', icon: 'line-chart' },
              { label: 'Data dengan identitas peserta', to: '/hr/data-identitas', icon: 'user-search' },
              { label: 'Program tindak lanjut', to: '/program', icon: 'flag' },
              { label: 'Tindak lanjut individu', to: '/hr/tindak-lanjut', icon: 'user-heart' },
              { label: 'Laporan', to: '/hasil/laporan', icon: 'file-text' },
            ],
          },
          { divider: true, items: [{ label: 'Pemantauan', to: '/admin/pemantauan', icon: 'bar-chart-box' }, BANTUAN] },
        ],
        settings: [],
      };
    case 'management':
      return {
        groups: [
          {
            items: [
              { label: 'Hasil survei', to: '/hasil', icon: 'pie-chart' },
              { label: 'Perbandingan antargelombang', to: '/hasil/perbandingan', icon: 'line-chart' },
              { label: 'Program tindak lanjut', to: '/program', icon: 'flag' },
              { label: 'Laporan', to: '/hasil/laporan', icon: 'file-text' },
            ],
          },
          { divider: true, items: [BANTUAN] },
        ],
        settings: [],
      };
    case 'unit_head':
      return {
        groups: [
          {
            items: [
              { label: 'Hasil divisi', to: '/unit/hasil', icon: 'pie-chart' },
              { label: 'Perbandingan antargelombang', to: '/hasil/perbandingan', icon: 'line-chart' },
              { label: 'Program tindak lanjut', to: '/unit/program', icon: 'flag' },
              { label: 'Sifat kerja divisi', to: '/unit/sifat-kerja', icon: 'team' },
              { label: 'Laporan divisi', to: '/unit/laporan', icon: 'file-text' },
              { label: 'Pengisian survei', to: '/unit', icon: 'home' },
            ],
          },
          { divider: true, items: [BANTUAN] },
        ],
        settings: [],
      };
    default:
      return { groups: [{ items: [{ label: 'Beranda', to: '/admin', icon: 'home' }] }], settings: [] };
  }
});

/** Menu aktif = tujuan yang paling cocok dengan rute (mis. /hasil/laporan tidak ikut menandai /hasil). */
const activeTo = computed(() => {
  const all = [...menu.value.groups.flatMap((g) => g.items), ...menu.value.settings].map((i) => i.to).filter((t): t is string => !!t);
  const p = route.path;
  return all.filter((t) => p === t || p.startsWith(`${t}/`)).sort((a, b) => b.length - a.length)[0] ?? null;
});
const isActive = (to?: string) => !!to && to === activeTo.value;
const ikon = (it: Item) => `ri-${it.icon}-${isActive(it.to) ? 'fill' : 'line'}`;

const otherChoices = computed(() =>
  (auth.me?.choices ?? []).filter((c) => !(c.companyId === auth.me?.active?.companyId && c.role === auth.me?.active?.role)),
);
const companies = computed(() => new Set((auth.me?.choices ?? []).map((c) => c.companyId)).size);

const platformLain = computed(() => !!auth.me?.platform?.available && !auth.platformMode);
async function switchToPlatform() {
  profileOpen.value = false;
  if (!auth.me?.mfa.passed) {
    router.push('/masuk/verifikasi');
    return;
  }
  const me = await auth.selectPlatform();
  router.push(me.home ?? '/platform');
}
async function switchTo(c: Choice) {
  profileOpen.value = false;
  if (c.needsMfa && !auth.me?.mfa.passed) {
    router.push('/masuk/verifikasi');
    return;
  }
  const me = await auth.select(c.companyId, c.role);
  router.push(me.home ?? '/');
}
async function logout() {
  await auth.logout();
  router.push('/masuk');
}
function onDoc(e: MouseEvent) {
  if (profileRef.value && !profileRef.value.contains(e.target as Node)) profileOpen.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') profileOpen.value = false;
}
onMounted(() => {
  document.addEventListener('click', onDoc);
  document.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', onDoc);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="min-h-screen flex flex-wrap" style="background: var(--bg-light-secondary)">
    <a href="#konten" class="sr-only skip-link">Lewati ke konten</a>
    <aside
      aria-label="Menu utama"
      class="shell-aside flex flex-col gap-1 px-3 py-5"
      :class="{ open: navOpen }"
      style="flex: 1 1 248px; max-width: 100%; background: var(--bg-light); border-right: 1px solid var(--line-grey)"
    >
      <div class="shell-brand flex items-center gap-3 px-2 pt-1 pb-5">
        <LogoCapture :size="36" />
        <div style="min-width: 0"><div class="b2s">Capture Network</div><div class="b3 muted">{{ auth.platformMode ? 'Admin platform' : 'Analisis jaringan organisasi' }}</div></div>
        <button
          type="button"
          class="shell-toggle btn btn-secondary btn-sm"
          style="margin-left: auto; min-height: 44px"
          :aria-expanded="navOpen"
          aria-controls="navigasi-utama"
          @click="navOpen = !navOpen"
        >
          <i :class="navOpen ? 'ri-close-line' : 'ri-menu-line'" aria-hidden="true"></i>{{ navOpen ? 'Tutup' : 'Menu' }}
        </button>
      </div>
      <nav id="navigasi-utama" class="shell-nav flex flex-col gap-1" aria-label="Navigasi">
        <template v-for="(g, gi) in menu.groups" :key="gi">
          <div v-if="g.divider" aria-hidden="true" style="height: 1px; background: var(--line-grey); margin: 12px 4px"></div>
          <div v-else-if="gi > 0 && g.title" aria-hidden="true" style="height: 8px"></div>
          <div v-if="g.title" class="b3s muted px-3 pb-1">{{ g.title }}</div>
          <template v-for="it in g.items" :key="it.label">
            <RouterLink v-if="it.to" :to="it.to" class="nav-item" :class="{ active: isActive(it.to) }" :aria-current="isActive(it.to) ? 'page' : undefined">
              <span v-if="it.step" class="nav-step b3s tnum" aria-hidden="true">{{ it.step }}</span>
              <i v-else :class="ikon(it)" aria-hidden="true"></i>
              <span v-if="it.step" class="sr-only">Langkah {{ it.step }}: </span>{{ it.label }}
            </RouterLink>
            <span v-else class="nav-item" style="color: var(--text-black-secondary); cursor: default" :title="it.note">
              <i :class="`ri-${it.icon}-line`" aria-hidden="true"></i>{{ it.label }}
              <span v-if="it.note" class="pill pill-neutral" style="margin-left: auto">{{ it.note }}</span>
            </span>
          </template>
        </template>
        <template v-if="menu.settings.length">
          <div style="height: 1px; background: var(--line-grey); margin: 12px 4px"></div>
          <div class="h3 px-3 pb-1">Pengaturan</div>
          <RouterLink v-for="it in menu.settings" :key="it.label" :to="it.to!" class="nav-item" :class="{ active: isActive(it.to) }" :aria-current="isActive(it.to) ? 'page' : undefined">
            <i :class="ikon(it)" aria-hidden="true"></i>{{ it.label }}
          </RouterLink>
        </template>
      </nav>
    </aside>

    <div class="flex flex-col" style="flex: 999 1 560px; min-width: 0">
      <header
        class="flex flex-wrap items-center justify-between gap-3 px-6 py-3"
        style="background: var(--bg-light); border-bottom: 1px solid var(--line-grey)"
      >
        <div class="flex items-center gap-3 flex-wrap">
          <span v-if="auth.platformMode" class="pill pill-neutral"><i class="ri-shield-user-line" aria-hidden="true"></i>Admin platform · HCC</span>
          <template v-else>
            <span class="b2s flex items-center gap-2"><i class="ri-building-2-line" aria-hidden="true" style="font-size: 20px"></i>{{ auth.companyName }}</span>
            <RouterLink v-if="companies > 1" to="/masuk/pilih-perusahaan" class="link b2">Ganti perusahaan</RouterLink>
          </template>
          <slot name="header-extra" />
        </div>
        <div ref="profileRef" class="relative">
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            :aria-expanded="profileOpen"
            aria-haspopup="menu"
            style="min-height: 44px"
            @click.stop="profileOpen = !profileOpen"
          >
            <span
              class="b3s"
              style="width: 28px; height: 28px; border-radius: 50%; background: var(--action-soft); color: var(--action); display: inline-flex; align-items: center; justify-content: center"
              >{{ initials(auth.me?.user.name ?? '') }}</span
            >
            <span v-if="auth.platformMode" class="b2" style="color: var(--text-black)">{{ auth.me?.user.name }}</span>
            <span v-else class="b2" style="color: var(--text-black)">Masuk sebagai: <strong>{{ ROLE_LABEL[auth.role ?? ''] }}</strong></span>
            <i class="ri-arrow-down-s-line" aria-hidden="true"></i>
          </button>
          <div
            v-if="profileOpen"
            role="menu"
            class="modal absolute right-0 mt-2 p-2 flex flex-col gap-1"
            style="width: 300px; z-index: 40; max-height: none"
          >
            <div class="px-3 py-2">
              <div class="b2s">{{ auth.me?.user.name }}</div>
              <div class="b3 muted">{{ auth.me?.user.email }}</div>
            </div>
            <template v-if="otherChoices.length || platformLain">
              <div class="b3s muted px-3 pt-2">Masuk sebagai peran lain</div>
              <button
                v-if="platformLain"
                role="menuitem"
                type="button"
                class="nav-item"
                style="border: 0; background: transparent; text-align: left; cursor: pointer; width: 100%"
                @click="switchToPlatform"
              >
                <i class="ri-shield-user-line" aria-hidden="true"></i>
                <span>Admin platform · HCC</span>
              </button>
              <button
                v-for="c in otherChoices"
                :key="c.companyId + c.role"
                role="menuitem"
                type="button"
                class="nav-item"
                style="border: 0; background: transparent; text-align: left; cursor: pointer; width: 100%"
                @click="switchTo(c)"
              >
                <i class="ri-user-shared-line" aria-hidden="true"></i>
                <span>{{ ROLE_LABEL[c.role] }}<span v-if="companies > 1" class="b3 muted"> · {{ c.companyName }}</span></span>
              </button>
            </template>
            <div style="height: 1px; background: var(--line-grey); margin: 4px 0"></div>
            <button role="menuitem" type="button" class="nav-item" style="border: 0; background: transparent; cursor: pointer; width: 100%" @click="logout">
              <i class="ri-logout-box-r-line" aria-hidden="true"></i>Keluar
            </button>
          </div>
        </div>
      </header>
      <main id="konten" class="shell-main w-full mx-auto flex flex-col gap-6 p-6" style="max-width: 1360px">
        <nav v-if="props.breadcrumb?.length" aria-label="Breadcrumb" class="b3 muted">
          <template v-for="(b, i) in props.breadcrumb" :key="i">
            <RouterLink v-if="b.to" :to="b.to" class="muted" style="text-decoration: none">{{ b.label }}</RouterLink>
            <span v-else class="b3s" style="color: var(--text-black)">{{ b.label }}</span>
            <span v-if="i < props.breadcrumb.length - 1"> / </span>
          </template>
        </nav>
        <slot />
      </main>
    </div>
  </div>
</template>

<style scoped>
.nav-step {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--color-monochrome-050);
  color: var(--text-black-secondary);
}
.nav-item.active .nav-step {
  background: var(--action);
  color: var(--text-light);
}
@media (min-width: 1024px) {
  .shell-toggle {
    display: none !important;
  }
}
@media (max-width: 1023.98px) {
  .shell-aside {
    flex-basis: 100% !important;
    padding-top: 8px !important;
    padding-bottom: 8px !important;
    border-right: 0 !important;
    border-bottom: 1px solid var(--line-grey);
  }
  .shell-brand {
    padding-bottom: 0 !important;
  }
  .shell-nav {
    display: none !important;
  }
  .shell-aside.open .shell-nav {
    display: flex !important;
    padding-top: 12px;
    padding-bottom: 8px;
  }
  .shell-main {
    padding: 16px !important;
  }
}
</style>
