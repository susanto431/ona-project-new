<script setup lang="ts">
/** Tata letak halaman masuk (B6): panel merek di kiri, formulir di kanan. Di ponsel panel merek di atas dan ringkas. */
const tahun = new Date().getFullYear();
</script>

<template>
  <div class="a-wrap">
    <section class="a-brand" aria-label="ONA">
      <div class="flex items-center gap-3">
        <div aria-hidden="true" class="a-logo"><i class="ri-git-merge-line"></i></div>
        <span style="font-size: 18px; line-height: 24px; font-weight: 600">ONA</span>
      </div>
      <div class="flex flex-col gap-4" style="max-width: 420px">
        <p class="a-tagline">Lihat bagaimana tim Anda benar-benar bekerja sama</p>
        <p class="a-sub">Siapa bekerja sama dengan siapa, di mana informasi tersendat, dan tim mana yang perlu didukung.</p>
      </div>
      <div class="a-deco" aria-hidden="true">
        <div class="a-kartu" style="left: 0; top: 32px; width: 300px; transform: rotate(-4deg)">
          <div class="a-garis" style="width: 55%; opacity: 0.55"></div>
          <div class="a-garis" style="width: 85%; opacity: 0.3"></div>
          <div class="a-garis a-garis-brand" style="width: 70%"></div>
        </div>
        <div class="a-kartu" style="left: 220px; top: 0; width: 220px; transform: rotate(3deg)">
          <div class="a-garis" style="width: 65%; opacity: 0.55"></div>
          <div class="a-garis" style="width: 90%; opacity: 0.3"></div>
        </div>
      </div>
      <p class="a-kecil">© {{ tahun }} ONA · Analisis jaringan organisasi</p>
    </section>
    <main id="konten" class="a-main">
      <div class="a-form">
        <slot />
      </div>
    </main>
  </div>
</template>

<style>
.a-wrap { width: 100%; min-height: 100vh; display: flex; flex-wrap: wrap; background: var(--bg-light); color: var(--text-black); }
.a-brand { flex: 0 0 600px; max-width: 100%; background: var(--action); color: var(--text-light); padding: 56px; display: flex; flex-direction: column; justify-content: space-between; gap: 48px; }
.a-logo { width: 36px; height: 36px; border-radius: 9px; background: color-mix(in srgb, var(--text-light) 16%, transparent); display: flex; align-items: center; justify-content: center; }
.a-logo i { font-size: 20px; color: var(--text-light); }
.a-tagline { margin: 0; font-size: 32px; line-height: 40px; font-weight: 600; }
.a-sub { margin: 0; font-size: 16px; line-height: 24px; color: color-mix(in srgb, var(--text-light) 92%, transparent); }
.a-kecil { margin: 0; font-size: 12px; line-height: 16px; color: color-mix(in srgb, var(--text-light) 92%, transparent); }
.a-deco { position: relative; height: 180px; }
.a-kartu { position: absolute; padding: 20px; border-radius: 16px; background: color-mix(in srgb, var(--text-light) 14%, transparent); border: 1px solid color-mix(in srgb, var(--text-light) 22%, transparent); display: flex; flex-direction: column; gap: 12px; }
.a-garis { height: 8px; border-radius: 4px; background: var(--text-light); }
.a-garis-brand { background: var(--bg-primary); }
.a-main { flex: 1 1 480px; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding: 48px 24px; }
.a-form { width: 100%; max-width: 400px; display: flex; flex-direction: column; gap: 20px; }
.a-form p { margin: 0; }
.a-ff { position: relative; }
.a-ff .field { padding-left: 40px; min-height: 44px; }
.a-ff .a-ico { position: absolute; left: 12px; top: 22px; transform: translateY(-50%); font-size: 20px; color: var(--text-black-secondary); pointer-events: none; }
.a-ff .a-eye { position: absolute; right: 2px; top: 2px; width: 40px; height: 40px; border: 0; background: transparent; border-radius: 8px; color: var(--text-black-secondary); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.a-ff .a-eye i { font-size: 20px; }
.a-ff .field.a-eyepad { padding-right: 44px; }
.a-utama { width: 100%; min-height: 48px; }
.a-linkbtn { border: 0; background: transparent; padding: 0; min-height: 44px; font: 600 14px/20px var(--font-family); color: var(--action); cursor: pointer; border-radius: 4px; text-decoration: none; display: inline-flex; align-items: center; }
.a-linkbtn:hover { text-decoration: underline; }
.a-cek { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; min-height: 44px; }
.a-cek input { margin: 2px 0 0; flex: none; }
.a-cek-err .b2s { color: var(--status-alert-text); }
.a-dok { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line-grey); }
.a-pt { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 16px; min-height: 56px; border: 1px solid var(--field-stroke); border-radius: 8px; background: var(--bg-light); cursor: pointer; text-align: left; font-family: var(--font-family); color: var(--text-black); }
.a-pt:hover { border-color: var(--action); }
.a-pt-on { border-color: var(--action); background: var(--action-soft); }
.a-kode { font-variant-numeric: tabular-nums; font-size: 20px; line-height: 28px; letter-spacing: 8px; min-height: 48px; }
.a-round { width: 56px; height: 56px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--status-good-bg); color: var(--status-good-text); }
.a-round i { font-size: 24px; }
@media (max-width: 720px) {
  .a-brand { padding: 24px; gap: 16px; }
  .a-deco, .a-sub, .a-kecil { display: none; }
  .a-tagline { font-size: 20px; line-height: 28px; }
  .a-main { padding: 32px 20px; justify-content: flex-start; }
}
</style>
