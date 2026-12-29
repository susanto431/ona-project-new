import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { answerItems, questionBank, questionnaires, respondents, type KoreksiTeks } from '../db/schema';
import { AuditService } from './audit.service';
import { WaveService } from './wave.service';
import { badRequest, conflict, notFound } from './errors';
import { sha256 } from './crypto';
import { consentFor } from './content';
import { batasKoreksi, jarakKata } from './jenis';

/** Teks pertanyaan saat kuesioner dikunci: teks lama pada koreksi pertama untuk kode itu, atau teks sekarang. */
export const teksAsli = (corrections: KoreksiTeks[], code: string, sekarang: string) => corrections.find((c) => c.code === code)?.lama ?? sekarang;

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

  /** Jumlah responden yang sudah menjawab per pertanyaan (untuk peringatan di layar koreksi). */
  async jawabanPerButir(companyId: string, waveId: string): Promise<Record<string, number>> {
    const rows = await this.db
      .select({ code: answerItems.itemCode, n: sql<number>`count(*)::int` })
      .from(answerItems)
      .innerJoin(respondents, eq(respondents.id, answerItems.respondentId))
      .where(and(eq(respondents.waveId, waveId), eq(answerItems.companyId, companyId), ne(answerItems.status, 'unanswered')))
      .groupBy(answerItems.itemCode);
    return Object.fromEntries(rows.map((r) => [r.code, r.n]));
  }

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
      jawaban: await this.jawabanPerButir(companyId, w.id),
    };
  }

  async koreksi(companyId: string, aktor: AktorKoreksi, input: { code: string; teks: string; alasan: string }) {
    const w = await this.waves.current(companyId);
    const q = await this.waves.questionnaire(w.id);
    if (!q) throw notFound('Kuesioner belum dibuat untuk gelombang ini.');
    if (w.status === 'closed' || w.status === 'cancelled') throw conflict('closed', 'Survei sudah ditutup. Teks pertanyaan tidak bisa dikoreksi lagi.');
    // Sebelum dikunci, pertanyaan diubah tim analis lewat penyusun kuesioner; koreksi teks hanya sesudah dikunci (kecuali admin HCC).
    if (!q.lockedAt && aktor.peran !== 'admin HCC') throw conflict('not_locked', 'Kuesioner belum dikunci. Selama masih draf, pertanyaan diubah tim analis di layar Kuesioner.');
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
      // Dibanding teks saat dikunci (bukan teks sekarang), agar koreksi kecil berulang tidak bisa mengubah makna.
      const j = jarakKata(teksAsli(q.corrections ?? [], it.code, it.text), teks);
      const batas = batasKoreksi(j.total);
      if (j.berubah > batas)
        f.teks = `Perubahan ini sudah mengubah makna pertanyaan (${j.berubah} kata berubah dari teks saat dikunci, batas ${batas}), bukan salah ketik. Hubungi tim HCC.`;
    }
    if (Object.keys(f).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: f });

    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(answerItems)
      .innerJoin(respondents, eq(respondents.id, answerItems.respondentId))
      .where(and(eq(respondents.waveId, w.id), eq(answerItems.companyId, companyId), eq(answerItems.itemCode, it.code), ne(answerItems.status, 'unanswered')))) as { n: number }[];
    const catatan: KoreksiTeks = { code: it.code, lama: it.text, baru: teks, alasan, oleh: aktor.nama, peran: aktor.peran, at: new Date().toISOString(), jawabanSebelum: n };
    // Baca ulang dengan kunci baris: dua koreksi bersamaan tidak saling menimpa.
    await this.db.transaction(async (tx) => {
      const [kini] = await tx.select().from(questionnaires).where(eq(questionnaires.id, q.id)).for('update');
      const items = kini.items.map((i) => (i.code === it.code ? { ...i, text: teks } : i));
      const hash = kini.lockedAt ? sha256(JSON.stringify({ items, consent: consentFor(kini.consentVersion).text, consentVersion: kini.consentVersion })) : kini.contentHash;
      await tx
        .update(questionnaires)
        .set({ items, contentHash: hash, corrections: [...(kini.corrections ?? []), catatan] })
        .where(eq(questionnaires.id, q.id));
    });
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
