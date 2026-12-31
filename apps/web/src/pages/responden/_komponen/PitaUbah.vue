<script setup lang="ts">
/** MVP-B4f · pita "sedang mengubah jawaban yang sudah terkirim" (layar pertanyaan dan Periksa, hanya saat status Selesai). */
withDefaults(defineProps<{ lengkap?: boolean }>(), { lengkap: false });
</script>

<template>
  <div class="r-pita-ubah flex gap-2 items-start" role="status">
    <i class="ri-edit-line" aria-hidden="true"></i>
    <span class="b2">Anda sedang mengubah jawaban yang sudah terkirim. Perubahan tersimpan otomatis{{ lengkap ? ', jadi tidak perlu dikirim ulang' : '' }}.</span>
  </div>
</template>

<style scoped>
.r-pita-ubah {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--action-soft);
  color: var(--text-black);
}
.r-pita-ubah i {
  font-size: 20px;
  color: var(--action);
  flex: none;
}
.r-pita-ubah span {
  margin: 0;
}
</style>
