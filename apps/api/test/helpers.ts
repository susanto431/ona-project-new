/**
 * Alat tes bersama: aplikasi Nest + PGlite di memori + data contoh kanon.
 * Contoh:
 *   const t = await testApp();
 *   const rina = await t.login('rina@sinarcontoh.example');
 *   const res = await rina.get('/api/admin/pemantauan/ringkasan').expect(200);
 *   await t.close();
 */
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createDb, runMigrations, type Db } from '../src/db/client';
import { createApp } from '../src/app.factory';
import { seedDemo, DEMO_PASSWORD } from '../src/db/seed';
import { seedG2 } from '../src/db/seed-g2';

export type TestApp = {
  app: INestApplication;
  db: Db;
  /** id data contoh. Skenario g2 menambah irawanUserId, yuniUserId, yuniEmployeeId, accessRequestId, hariIni. */
  ids: Awaited<ReturnType<typeof seedDemo>> & Partial<Awaited<ReturnType<typeof seedG2>>>;
  /** Agent supertest yang menyimpan cookie, sudah masuk sebagai email ini (tanpa 2FA). */
  login: (email: string, password?: string) => Promise<ReturnType<typeof request.agent>>;
  agent: () => ReturnType<typeof request.agent>;
  close: () => Promise<void>;
};

/**
 * skenario 'g1' (bawaan): pengumpulan berjalan (hari ini ≙ Sel 12 Jan 2027).
 * skenario 'g2': pengumpulan ditutup 19 Jan 2027, Yuni (HR manager) dan Irawan (manajemen); hari ini ≙ Rab 27 Jan 2027.
 */
export async function testApp(opts: { skenario?: 'g1' | 'g2'; hariIni?: string } = {}): Promise<TestApp> {
  const handle = await createDb({ memory: true });
  await runMigrations(handle);
  const ids = opts.skenario === 'g2' ? await seedG2(handle.db, { quiet: true, hariIni: opts.hariIni }) : await seedDemo(handle.db, { quiet: true, hariIni: opts.hariIni });
  const { app } = await createApp({ handle, migrate: false, logger: false });
  await app.init();
  const server = app.getHttpServer();
  return {
    app,
    db: handle.db,
    ids,
    agent: () => request.agent(server),
    async login(email: string, password = DEMO_PASSWORD) {
      const a = request.agent(server);
      await a.post('/api/auth/login').send({ email, password }).expect(200);
      return a;
    },
    async close() {
      await app.close();
      await handle.close();
    },
  };
}

import { and, eq } from 'drizzle-orm';
import { accessTokens, employees, respondents } from '../src/db/schema';
import { encrypt, newToken, sha256 } from '../src/common/crypto';

/** Terbitkan tautan baru untuk pegawai berkode ini (mis. 'SC-0217') di gelombang berjalan; kembalikan token mentah. */
export async function issueTokenFor(t: TestApp, code: string): Promise<{ token: string; respondentId: string }> {
  const [r] = await t.db
    .select({ id: respondents.id, companyId: respondents.companyId })
    .from(respondents)
    .innerJoin(employees, eq(employees.id, respondents.employeeId))
    .where(and(eq(employees.code, code), eq(respondents.waveId, t.ids.waveId)))
    .limit(1);
  await t.db.update(accessTokens).set({ isActive: false }).where(eq(accessTokens.respondentId, r.id));
  const token = newToken();
  await t.db.insert(accessTokens).values({ companyId: r.companyId, respondentId: r.id, tokenHash: sha256(token), tokenEnc: encrypt(token) });
  return { token, respondentId: r.id };
}
