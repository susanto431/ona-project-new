import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { answerItems, questionBank, questionnaires, respondents, type KoreksiTeks } from '../db/schema';
import { AuditService } from './audit.service';
import { WaveService } from './wave.service';
import { badRequest, conflict, notFound } from './errors';
import { sha256 } from './crypto';
import { CONSENT_TEXT } from './content';
import { batasKoreksi, jarakKata } from './jenis';

export type AktorKoreksi = { userId: string; nama: string; peran: 'admin perusahaan' | 'tim analis' | 'admin HCC'; ip?: string | null };

/**
 * A3b 4b · Koreksi teks setelah dikunci (keputusan 28 Des 2026: admin perusahaan dan/atau admin HCC).
 * Hanya tulisan pertanyaan yang berubah; jenis jawaban, pilihan, jalur, dan urutan tetap.
 * Admin perusahaan dan tim analis: perubahan kecil (≤ 20% kata). Admin HCC: boleh lebih besar.
 */
@Injectable()
export class KoreksiService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly waves: WaveService,
  ) {}

  /** Pertanyaan gelombang aktif perusahaan + riwayat koreksinya (untuk admin HCC). */
  async daftar(companyId: string) {
    const w = await this.waves.current(companyId);
    const q = await this.waves.questionnaire(w.id);
    if (!q) throw notFound('Kuesioner belum dibuat untuk gelombang ini.');
    return {
      waveStatus: w.status,
      locked: !!q.lockedAt,
      items: q.items.map((i) => ({ code: i.code, text: i.text, kind: i.kind ?? 'rekan', networkLabel: i.networkLabel })),
      corrections: q.corrections ?? [],
    };
  }

  async koreksi(companyId: string, aktor: AktorKoreksi, input: { code: string; teks: string; alasan: string }) {
    const w = await this.waves.current(companyId);
    const q = await this.waves.questionnaire(w.id);
    if (!q) throw notFound('Kuesioner belum dibuat untuk gelombang ini.');
    if (w.status === 'closed' || w.status === 'cancelled') throw conflict('closed', 'Survei sudah ditutup. Teks pertanyaan tidak bisa dikoreksi lagi.');
    const it = q.items.find((i) => i.code === input.code);
    if (!it) throw notFound('Pertanyaan tidak ada di kuesioner ini.');
    const teks = input.teks.trim().replace(/\s+/g, ' ');
    const alasan = input.alasan.trim().replace(/\s+/g, ' ');
    const f: Record<string, string> = {};
    if (teks.length < 10) f.teks = 'Pertanyaan terlalu pendek.';
    else if (!teks.endsWith('?')) f.teks = 'Akhiri pertanyaan dengan tanda tanya.';
    else if (teks === it.text) f.teks = 'Teks belum diubah.';
    if (alasan.length < 5) f.alasan = 'Tulis alasan koreksi, mis. "Salah ketik: kordinasi → koordinasi".';
    if (!f.teks && aktor.peran !== 'admin HCC') {
      const j = jarakKata(it.text, teks);
      const batas = batasKoreksi(j.total);
      if (j.berubah > batas)
        f.teks = `Perubahan ini sudah mengubah makna pertanyaan (${j.berubah} kata berubah, batas ${batas}), bukan salah ketik. Hubungi tim HCC.`;
    }
    if (Object.keys(f).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: f });

    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(answerItems)
      .innerJoin(respondents, eq(respondents.id, answerItems.respondentId))
      .where(and(eq(respondents.waveId, w.id), eq(answerItems.companyId, companyId), eq(answerItems.itemCode, it.code), ne(answerItems.status, 'unanswered')))) as { n: number }[];
    const catatan: KoreksiTeks = { code: it.code, lama: it.text, baru: teks, alasan, oleh: aktor.nama, peran: aktor.peran, at: new Date().toISOString(), jawabanSebelum: n };
    const items = q.items.map((i) => (i.code === it.code ? { ...i, text: teks } : i));
    const hash = q.lockedAt ? sha256(JSON.stringify({ items, consent: CONSENT_TEXT, consentVersion: q.consentVersion })) : q.contentHash;
    await this.db
      .update(questionnaires)
      .set({ items, contentHash: hash, corrections: [...(q.corrections ?? []), catatan] })
      .where(eq(questionnaires.id, q.id));
    // Pertanyaan bank soal ikut dibetulkan agar gelombang berikutnya tidak mewarisi salah ketik.
    if (it.custom) await this.db.update(questionBank).set({ text: teks }).where(and(eq(questionBank.companyId, companyId), inArray(questionBank.code, [it.code])));
    await this.audit.log({ userId: aktor.userId, ip: aktor.ip ?? null }, 'koreksi_teks_pertanyaan', {
      companyId,
      type: 'questionnaire',
      id: q.id,
      actorLabel: aktor.nama,
      old: { kode: it.code, pertanyaan: it.text },
      new: { kode: it.code, pertanyaan: teks, alasan, jawabanSebelum: n },
    });
    return catatan;
  }
}
