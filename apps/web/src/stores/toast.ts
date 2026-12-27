import { defineStore } from 'pinia';

/** Toast sederhana: satu pesan, hilang sendiri setelah 5 detik. */
export const useToast = defineStore('toast', {
  state: () => ({ text: '' as string, timer: 0 as number }),
  actions: {
    show(text: string, ms = 5000) {
      this.text = text;
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => (this.text = ''), ms);
    },
    hide() {
      this.text = '';
    },
  },
});
