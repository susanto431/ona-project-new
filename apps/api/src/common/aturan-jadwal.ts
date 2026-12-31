import type { AturanJadwal, waves } from '../db/schema';

/** US-74 · aturan bawaan (survei pertama, dan ukur ulang yang memakai aturan yang sama): semua boleh. */
export const ATURAN_BAWAAN: AturanJadwal = { majukanTutup: true, hapusSaatBerjalan: true, emailBawaan: true };

/** Aturan yang berlaku untuk satu gelombang. Aturan terpisah hanya bisa memperketat (A2). */
export const aturanDari = (w: Pick<typeof waves.$inferSelect, 'scheduleRules'>): AturanJadwal => ({ ...ATURAN_BAWAAN, ...(w.scheduleRules ?? {}) });
