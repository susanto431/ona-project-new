import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt, isNotNull, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import {
  auditLogs, dispatches, employees, globalQuestionItems, questionBank, questionnaires, respondentAccounts, respondents, resultVersions, units, userRoles, users, waveExclusions, waves,
} from '../../db/schema';
import type { UserCtx } from '../../common/auth/context';
import { AuditService } from '../../common/audit.service';
import { MailService } from '../../common/mail.service';
import { WaveService, type Wave } from '../../common/wave.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { KoreksiService } from '../../common/koreksi.service';
import { JENIS_LABEL, PAKET, PAKET_HAMBATAN, isRekan, jenisOf, lanjutanDari, menitKuesioner, pindah, rapikanUrutan, rentangMenit, tanpaSyarat } from '../../common/jenis';
import { sha256 } from '../../common/crypto';
import { CONSENT_TEXT, CONSENT_VERSION, consentFor, LIBRARY_ITEMS, LIBRARY_NETWORKS, LIBRARY_VERSION } from '../../common/content';
import { BATAS_PENGANTAR, paragrafPengantar, pembukaPengingatBawaan, pembukaUndanganBawaan, pengantarHalamanBawaan, rapikanPengantar, salahPengantar } from '../../common/pengantar';
import type { JenisJawaban, QuestionItem, Syarat } from '../../db/schema';
import { addDays, daysBetween, wibAt, wibDate, wibWeekday } from '../../common/time';
import { config } from '../../config';
import { ACTION_LABEL, EXCLUSION_LABEL, MASA_KERJA_MIN_BULAN, NETWORK_DESC, channelOf, daysLabel, describeAudit, idDate, isNewHire, wibTime } from './util';

export type ScheduleInput = {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  remindersEnabled: boolean;
  reminderTime: string;
  reminderDays?: number[];
  thresholdTotal: number;
  thresholdUnit: number;
};

const DEFAULT_TOTAL = 80;
const DEFAULT_UNIT = 70;
/** Toleransi "mulai tidak di masa lalu" (menit): admin boleh memilih jam sekarang. */
const START_GRACE_MIN = 15;

const workDays = (a: string, b: string) => {
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
};

@Injectable()
export class PersiapanService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly waves: WaveService,
    private readonly mail: MailService,
    private readonly koreksi: KoreksiService,
  ) {}

  // ---------- Bantuan bersama ----------
  async people(companyId: string, waveId: string) {
    const emps = await this.db
      .select({ id: employees.id, email: employees.email, whatsapp: employees.whatsapp, divisionId: employees.divisionId })
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)));
    const ex = await this.db.select({ employeeId: waveExclusions.employeeId }).from(waveExclusions).where(eq(waveExclusions.waveId, waveId));
    const exSet = new Set(ex.map((x) => x.employeeId));
    const invited = emps.filter((e) => !exSet.has(e.id));
    const channels = { email: 0, whatsapp: 0, account: 0 };
    for (const e of invited) channels[channelOf(e)]++;
    return { employees: emps, total: emps.length, excluded: emps.length - invited.length, invited: invited.length, channels, invitedList: invited };
  }

  async headsStatus(companyId: string) {
    const divs = await this.db
      .select({ id: units.id, name: units.name, headEmployeeId: units.headEmployeeId, n: count(employees.id) })
      .from(units)
      .innerJoin(employees, and(eq(employees.divisionId, units.id), eq(employees.isActive, true)))
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division')))
      .groupBy(units.id, units.name, units.headEmployeeId);
    return { divisions: divs.length, missing: divs.filter((d) => !d.headEmployeeId).map((d) => d.name) };
  }

  async userName(id: string | null) {
    if (!id) return null;
    const [u] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1);
    return u?.name ?? null;
  }

  async lastAudit(companyId: string, action: string) {
    const [a] = await this.db
      .select({ at: auditLogs.createdAt, by: auditLogs.actorLabel })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, action)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    return a ?? null;
  }

  scheduleView(w: Wave) {
    if (!w.startsAt || !w.endsAt) return null;
    const sd = wibDate(w.startsAt);
    const ed = wibDate(w.endsAt);
    return {
      startsAt: w.startsAt, endsAt: w.endsAt,
      startDate: sd, startTime: wibTime(w.startsAt), endDate: ed, endTime: wibTime(w.endsAt),
      days: daysBetween(sd, ed) + 1, workDays: workDays(sd, ed),
    };
  }

  /** Status satu gelombang untuk semua layar A: draft/scheduled/running/closed. */
  async state(companyId: string) {
    const wave = await this.waves.current(companyId);
    const q = await this.waves.questionnaire(wave.id);
    const p = await this.people(companyId, wave.id);
    const heads = await this.headsStatus(companyId);
    const scheduled = wave.status !== 'draft';
    let channels = p.channels;
    let invited = p.invited;
    if (scheduled) {
      const rs = await this.db.select({ channel: respondents.channel, n: count() }).from(respondents).where(eq(respondents.waveId, wave.id)).groupBy(respondents.channel);
      channels = { email: 0, whatsapp: 0, account: 0 };
      for (const r of rs) channels[r.channel] = Number(r.n);
      invited = channels.email + channels.whatsapp + channels.account;
    }
    return { wave, q, p, heads, scheduled, channels, invited };
  }

  // ---------- A1 Beranda ----------
  async beranda(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const company = await this.waves.company(companyId);
    const { wave, q, p, heads, scheduled, channels, invited } = await this.state(companyId);
    const dataOk = p.total > 0;
    const headsOk = dataOk && heads.missing.length === 0;
    const locked = !!q?.lockedAt;
    const scheduleSaved = !!wave.scheduleSavedAt && !!wave.startsAt;
    const checks = [
      { key: 'data', title: 'Data pegawai', done: dataOk, detail: dataOk ? `${p.total} pegawai di ${heads.divisions} divisi` : 'Belum ada data pegawai' },
      { key: 'heads', title: `${company.unitHeadTitle} lengkap`, done: headsOk, detail: !dataOk ? 'Menunggu data pegawai' : headsOk ? 'Semua divisi punya pimpinan' : `${heads.missing.length} divisi belum punya ${company.unitHeadTitle.toLowerCase()}: ${heads.missing.join(', ')}` },
      { key: 'kuesioner', title: 'Kuesioner terkunci', done: locked, detail: locked ? `Dikunci ${await this.userName(q!.lockedBy)}` : 'Menunggu tim analis' },
      { key: 'jadwal', title: 'Jadwal tersimpan', done: scheduleSaved, detail: scheduleSaved ? 'Jadwal dan akses sudah disimpan' : 'Belum disimpan' },
      { key: 'jadwalkan', title: 'Sudah dijadwalkan', done: scheduled, detail: scheduled ? 'Pengumpulan terjadwal' : 'Belum dijadwalkan' },
    ];
    let progress = null;
    if (wave.status === 'running' || wave.status === 'closed') {
      const rs = await this.db.select({ status: respondents.status, n: count() }).from(respondents).where(eq(respondents.waveId, wave.id)).groupBy(respondents.status);
      const by = Object.fromEntries(rs.map((r) => [r.status, Number(r.n)])) as Record<string, number>;
      const declined = by.declined ?? 0;
      const denom = invited - declined;
      const complete = by.complete ?? 0;
      const target = Math.ceil((denom * wave.thresholdTotal) / 100);
      const today = wibDate(new Date());
      progress = {
        invited: denom, complete, partial: by.partial ?? 0, notStarted: by.not_started ?? 0, declined,
        percent: denom ? Math.round((complete * 1000) / denom) / 10 : 0,
        target, need: Math.max(0, target - complete),
        day: wave.startsAt ? daysBetween(wibDate(wave.startsAt), today) + 1 : null,
        daysLeft: wave.endsAt ? Math.max(0, daysBetween(today, wibDate(wave.endsAt))) : null,
      };
    }
    return {
      company: { name: company.name, unitHeadTitle: company.unitHeadTitle },
      today: new Date(),
      hasil: await this.hasilTerbit(companyId, wave),
      wave: {
        id: wave.id, name: wave.name, status: wave.status, thresholdTotal: wave.thresholdTotal, thresholdUnit: wave.thresholdUnit,
        /** Gelombang ukur ulang (E15): jadwal tanggal disimpan dari Ukur ulang, cara masuk dan undangan dari Jadwal & akses. */
        ukurUlang: !!wave.previousWaveId,
        thresholdDefault: wave.thresholdTotal === DEFAULT_TOTAL && wave.thresholdUnit === DEFAULT_UNIT,
        schedule: this.scheduleView(wave),
      },
      questionnaire: q ? { locked, lockedAt: q.lockedAt, version: q.libraryVersion, questions: q.items.length, networks: new Set(q.items.filter(isRekan).map((i) => i.network)).size, minutes: q.estimatedMinutes } : null,
      checks,
      summary: { employees: p.total, invited, excluded: scheduled ? p.total - invited : p.excluded, channels },
      progress,
    };
  }

  /**
   * Temuan 5 QA G2: status hasil untuk beranda admin, tanpa isi (admin tidak melihat hasil). Versi terbit terbaru dari
   * gelombang yang ditutup terakhir (gelombang ini, atau gelombang sebelumnya bila ukur ulang sudah disiapkan).
   */
  private async hasilTerbit(companyId: string, wave: Wave) {
    const ditutup = wave.status === 'closed' ? wave : await this.waves.untukAnalisis(companyId);
    if (ditutup.status !== 'closed') return null;
    const [v] = await this.db
      .select({ versi: resultVersions.version, pada: resultVersions.publishedAt })
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, ditutup.id), eq(resultVersions.status, 'terbit')))
      .orderBy(desc(resultVersions.publishedAt))
      .limit(1);
    return v ? { versi: v.versi, terbitPada: v.pada, gelombangIni: ditutup.id === wave.id } : null;
  }

  // ---------- A3 Kuesioner ----------
  async kuesioner(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const wave = await this.waves.current(companyId);
    const company = await this.waves.company(companyId);
    const q = await this.waves.questionnaire(wave.id);
    if (!q) throw notFound('Kuesioner belum dibuat untuk gelombang ini.');
    const selected = new Set(q.items.filter((i) => !i.custom && !i.paket).map((i) => i.network));
    const bank = await this.bankOf(companyId);
    const usedCodes = new Set(q.items.filter((i) => i.custom).map((i) => i.code));
    const analysts = await this.db
      .select({ name: users.name })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'analyst'), isNull(userRoles.deactivatedAt), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date()))));
    const locked = !!q.lockedAt;
    const isAnalyst = ctx.role === 'analyst';
    const menit = rentangMenit(q.items);
    const bankRekan = bank.filter((b) => b.kind === 'rekan');
    return {
      companyName: company.name,
      waveStatus: wave.status,
      locked,
      lockedAt: q.lockedAt,
      lockedBy: await this.userName(q.lockedBy),
      version: q.libraryVersion,
      contentHash: q.contentHash,
      pickLimit: wave.pickLimit,
      networkLimit: wave.networkLimit,
      networks: LIBRARY_NETWORKS.map((n) => ({ key: n.key, label: n.label, desc: NETWORK_DESC[n.key] ?? '', selected: selected.has(n.key), items: LIBRARY_ITEMS.filter((i) => i.network === n.key) })),
      pakets: PAKET.map((p) => ({ key: p.key, label: p.label, desc: p.desc, selected: q.items.some((i) => i.paket === p.key), items: p.items })),
      bank: bank.map((b) => ({
        code: b.code, network: b.network, networkLabel: b.networkLabel, networkDesc: b.networkDesc, aspect: b.aspect, text: b.text, basedOn: b.basedOn,
        kind: b.kind, maxUnits: b.maxUnits, used: usedCodes.has(b.code), createdAt: b.createdAt,
      })),
      networkChoices: [
        ...LIBRARY_NETWORKS.map((n) => ({ key: n.key, label: n.label, custom: false })),
        // Jaringan baru milik bank soal saja; jaringan pustaka yang dipakai bank soal sudah ada di atas.
        ...[...new Map(bankRekan.filter((b) => !LIBRARY_NETWORKS.some((n) => n.key === b.network)).map((b) => [b.network, { key: b.network, label: b.networkLabel, custom: true }])).values()],
      ],
      aspects: [...new Set([...LIBRARY_ITEMS.map((i) => i.aspect!), ...PAKET_HAMBATAN.map((i) => i.aspect!), ...bank.map((b) => b.aspect)])].sort((a, b) => a.localeCompare(b, 'id')),
      items: q.items.map((i) => ({ ...i, kind: jenisOf(i), lanjutan: i.showIf ? [] : lanjutanDari(q.items, i.code).map((l) => l.code) })),
      questions: q.items.length,
      networksUsed: new Set(q.items.filter(isRekan).map((i) => i.network)).size,
      minutes: menit.max,
      minutesMin: menit.min,
      /** Kata pengantar halaman sambutan (A4 langkah 3) untuk pratinjau; kosong = teks bawaan, sama dengan layar responden. */
      pengantar: {
        paragraf: paragrafPengantar(wave.surveyIntro).length ? paragrafPengantar(wave.surveyIntro) : [pengantarHalamanBawaan(company.name)],
        bawaan: !paragrafPengantar(wave.surveyIntro).length,
        nama: wave.signerName ?? null,
        jabatan: wave.signerTitle ?? null,
      },
      // Terkunci: teks versi yang dikunci. Draf: versi terbaru, yang berlaku saat dikunci nanti.
      consentText: consentFor(locked ? q.consentVersion : CONSENT_VERSION).text,
      consentVersion: consentFor(locked ? q.consentVersion : CONSENT_VERSION).version,
      analysts: analysts.map((a) => a.name),
      canEdit: isAnalyst && !locked,
      canUnlock: isAnalyst && locked && wave.status === 'draft',
      /** A3b 4b: admin perusahaan dan tim analis boleh mengoreksi tulisan (perubahan kecil) sampai survei ditutup. */
      canCorrect: (isAnalyst || ctx.role === 'company_admin') && locked && wave.status !== 'closed' && wave.status !== 'cancelled',
      corrections: q.corrections ?? [],
      /** Jumlah responden yang sudah menjawab per pertanyaan (peringatan di modal koreksi). */
      jawaban: locked && wave.status !== 'draft' ? await this.koreksi.jawabanPerButir(companyId, wave.id) : {},
    };
  }

  private async draftQuestionnaire(companyId: string) {
    const wave = await this.waves.current(companyId);
    const q = await this.waves.questionnaire(wave.id);
    if (!q) throw notFound('Kuesioner belum dibuat untuk gelombang ini.');
    return { wave, q };
  }

  /** Simpan daftar pertanyaan draf: urutan dirapikan (lanjutan di bawah syaratnya) dan perkiraan menit dihitung ulang. */
  private async simpanItems(q: { id: string }, items: QuestionItem[], extra: Partial<typeof questionnaires.$inferInsert> = {}) {
    const rapi = rapikanUrutan(items);
    await this.db.update(questionnaires).set({ items: rapi, estimatedMinutes: menitKuesioner(rapi), ...extra }).where(eq(questionnaires.id, q.id));
    return rapi;
  }

  private async draftTerbuka(companyId: string, pesan: string) {
    const d = await this.draftQuestionnaire(companyId);
    if (d.q.lockedAt) throw conflict('questionnaire_locked', `Kuesioner sudah dikunci. Buka kunci dulu untuk ${pesan}.`);
    return d;
  }

  async setNetworks(ctx: UserCtx, networks: string[]) {
    const { q } = await this.draftTerbuka(ctx.companyId!, 'mengubah jaringan');
    const keys = new Set(networks);
    const unknown = networks.filter((n) => !LIBRARY_NETWORKS.some((x) => x.key === n));
    if (unknown.length) throw badRequest('validation', 'Jaringan tidak dikenal.', { fields: { networks: 'Pilih jaringan dari bank pertanyaan standar.' } });
    const isPustaka = (i: QuestionItem) => !i.custom && !i.paket;
    // Urutan yang sudah diatur tetap; jaringan yang baru dicentang ditambahkan setelah pertanyaan pustaka terakhir.
    const tetap = q.items.filter((i) => !isPustaka(i) || keys.has(i.network));
    const ada = new Set(tetap.map((i) => i.code));
    const baru = LIBRARY_ITEMS.filter((i) => keys.has(i.network) && !ada.has(i.code));
    const akhir = tetap.reduce((m, i, k) => (isPustaka(i) ? k : m), -1);
    const items = [...tetap.slice(0, akhir + 1), ...baru, ...tetap.slice(akhir + 1)];
    if (!items.length) throw badRequest('validation', 'Pilih paling sedikit 1 jaringan.', { fields: { networks: 'Pilih paling sedikit 1 jaringan, atau pakai pertanyaan dari bank soal.' } });
    const old = [...new Set(q.items.filter(isPustaka).map((i) => i.network))];
    await this.simpanItems(q, items, { libraryVersion: LIBRARY_VERSION });
    await this.audit.log(ctx, 'ubah_jaringan_kuesioner', { type: 'questionnaire', id: q.id, old: { jaringan: old }, new: { jaringan: [...keys] } });
  }

  /** Paket pustaka baku (mis. "Hambatan koordinasi"): dipakai atau dilepas utuh, termasuk lanjutannya. */
  async setPaket(ctx: UserCtx, key: string, on: boolean, lanjutan?: 'hapus' | 'selalu') {
    const { q } = await this.draftTerbuka(ctx.companyId!, 'mengubah pertanyaan');
    const p = PAKET.find((x) => x.key === key);
    if (!p) throw notFound('Paket tidak dikenal.');
    const has = q.items.some((i) => i.paket === key);
    if (has === on) return;
    const kodePaket = new Set(p.items.map((x) => x.code));
    // Pertanyaan di luar paket yang hanya muncul bila pertanyaan paket dijawab tertentu: tanya dulu (sama dengan melepas induk bank soal).
    const luar = on ? [] : q.items.filter((i) => i.paket !== key && i.showIf && kodePaket.has(i.showIf.code));
    if (luar.length && !lanjutan)
      throw conflict('has_followups', `Paket ini menjadi syarat untuk ${luar.length} pertanyaan lain (${luar.map((a) => a.code).join(', ')}). Lepas juga pertanyaan itu, atau jadikan selalu muncul?`, {
        lanjutan: luar.map((a) => a.code),
      });
    const items = on
      ? [...q.items, ...p.items]
      : q.items
          .filter((i) => i.paket !== key && !(lanjutan === 'hapus' && i.showIf && kodePaket.has(i.showIf.code)))
          .map((i) => (i.showIf && kodePaket.has(i.showIf.code) ? tanpaSyarat(i) : i));
    if (!items.length) throw badRequest('validation', 'Kuesioner tidak boleh kosong.', { fields: { paket: 'Pilih paling sedikit 1 jaringan atau 1 pertanyaan sebelum melepas paket ini.' } });
    await this.simpanItems(q, items);
    await this.audit.log(ctx, on ? 'pakai_paket_pustaka' : 'lepas_paket_pustaka', { type: 'questionnaire', id: q.id, new: { paket: p.label } });
  }

  /** Naik/turun: pertanyaan dasar pindah bersama lanjutannya; lanjutan pindah di dalam bloknya. */
  async move(ctx: UserCtx, code: string, arah: 'naik' | 'turun') {
    const { q } = await this.draftTerbuka(ctx.companyId!, 'mengubah urutan');
    if (!q.items.some((i) => i.code === code)) throw notFound('Pertanyaan tidak ada di kuesioner ini.');
    await this.simpanItems(q, pindah(q.items, code, arah));
  }

  /** Atur kapan pertanyaan muncul: selalu (null) atau hanya bila pertanyaan Ya/Tidak lain dijawab tertentu. */
  async setSyarat(ctx: UserCtx, code: string, syarat: Syarat | null) {
    const { q } = await this.draftTerbuka(ctx.companyId!, 'mengubah jalur');
    const it = q.items.find((i) => i.code === code);
    if (!it) throw notFound('Pertanyaan tidak ada di kuesioner ini.');
    if (syarat) this.cekSyarat(q.items, syarat, code);
    const items = q.items.map((i) => (i.code !== code ? i : syarat ? { ...i, showIf: syarat } : tanpaSyarat(i)));
    await this.simpanItems(q, items);
    await this.audit.log(ctx, 'ubah_jalur_pertanyaan', {
      type: 'questionnaire', id: q.id, old: { kode: code, syarat: it.showIf ? `${it.showIf.code} = ${it.showIf.jawab}` : 'selalu' }, new: { kode: code, syarat: syarat ? `${syarat.code} = ${syarat.jawab}` : 'selalu' },
    });
  }

  private cekSyarat(items: QuestionItem[], s: Syarat, code: string | null) {
    const p = items.find((i) => i.code === s.code);
    const pesan = (m: string) => badRequest('validation', m, { fields: { syarat: m } });
    if (!p) throw pesan('Pertanyaan syarat tidak ada di kuesioner ini.');
    if (jenisOf(p) !== 'ya_tidak') throw pesan('Syarat hanya bisa dari pertanyaan Ya atau Tidak.');
    if (p.showIf) throw pesan('Pertanyaan lanjutan tidak bisa menjadi syarat bagi pertanyaan lain (jalur satu tingkat).');
    if (code && p.code === code) throw pesan('Pertanyaan tidak bisa menjadi syarat bagi dirinya sendiri.');
    if (code && lanjutanDari(items, code).length) throw pesan('Pertanyaan ini punya lanjutan sendiri, jadi tidak bisa dijadikan lanjutan (jalur satu tingkat).');
  }

  // ---------- A3 · Bank soal perusahaan (US-66) ----------
  /** Bank soal milik perusahaan ini saja. Tidak pernah membaca baris perusahaan lain. */
  private bankOf(companyId: string) {
    return this.db.select().from(questionBank).where(eq(questionBank.companyId, companyId)).orderBy(questionBank.createdAt);
  }

  private bankToItem(b: typeof questionBank.$inferSelect): QuestionItem {
    const it: QuestionItem = { code: b.code, network: b.network, networkLabel: b.networkLabel, text: b.text, aspect: b.aspect, custom: true };
    if (b.kind !== 'rekan') it.kind = b.kind;
    if (b.kind === 'divisi') it.maxUnits = b.maxUnits ?? 3;
    return it;
  }

  /**
   * Buat pertanyaan baru (boleh dengan jaringan dan aspek baru, atau salinan item pustaka yang diubah).
   * Tersimpan di bank soal perusahaan, tercatat di database global (arsip), dan langsung dipakai di draf.
   * A3b: jenis jawaban selain pilih rekan tidak memakai jaringan; boleh langsung diberi syarat muncul.
   */
  async addBankItem(
    ctx: UserCtx,
    input: {
      jenis?: JenisJawaban; jaringan: string | null; jaringanBaru: { label: string; keterangan?: string | null } | null; aspek: string; teks: string;
      dariPustaka?: string | null; maksPilihan?: number | null; syarat?: Syarat | null;
    },
  ) {
    const companyId = ctx.companyId!;
    const { q } = await this.draftTerbuka(companyId, 'menambah pertanyaan');
    const jenis = input.jenis ?? 'rekan';
    const bank = await this.bankOf(companyId);
    const teks = input.teks.trim().replace(/\s+/g, ' ');
    const aspek = input.aspek.trim().replace(/\s+/g, ' ');
    const sama = (a: string, b: string) => a.toLocaleLowerCase('id') === b.toLocaleLowerCase('id');
    if (bank.some((b) => sama(b.text, teks)) || [...LIBRARY_ITEMS, ...PAKET_HAMBATAN].some((i) => sama(i.text, teks)))
      throw badRequest('validation', 'Pertanyaan ini sudah ada.', { fields: { teks: 'Pertanyaan yang sama sudah ada di bank pertanyaan standar atau bank soal perusahaan.' } });
    if (input.dariPustaka && !LIBRARY_ITEMS.some((i) => i.code === input.dariPustaka))
      throw badRequest('validation', 'Item pustaka tidak dikenal.', { fields: { dariPustaka: 'Item pustaka tidak dikenal.' } });
    if (input.syarat) this.cekSyarat(q.items, input.syarat, null);

    // Jaringan: pilih yang ada (pustaka atau bank soal perusahaan ini), atau buat baru. Jenis lain: tanpa jaringan.
    let network: { key: string; label: string; desc: string | null };
    if (jenis !== 'rekan') {
      network = { key: `lain-${jenis}`, label: aspek, desc: null };
    } else if (input.jaringanBaru) {
      const label = input.jaringanBaru.label.trim().replace(/\s+/g, ' ');
      const lib = LIBRARY_NETWORKS.find((n) => sama(n.label, label));
      const own = bank.find((b) => b.kind === 'rekan' && sama(b.networkLabel, label));
      if (lib) network = { key: lib.key, label: lib.label, desc: null };
      else if (own) network = { key: own.network, label: own.networkLabel, desc: own.networkDesc };
      else {
        const slug = label.toLocaleLowerCase('id').normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'jaringan';
        let key = `k-${slug}`;
        for (let i = 2; bank.some((b) => b.network === key); i++) key = `k-${slug}-${i}`;
        network = { key, label, desc: input.jaringanBaru.keterangan?.trim() || null };
      }
    } else {
      const lib = LIBRARY_NETWORKS.find((n) => n.key === input.jaringan);
      const own = bank.find((b) => b.kind === 'rekan' && b.network === input.jaringan);
      if (lib) network = { key: lib.key, label: lib.label, desc: null };
      else if (own) network = { key: own.network, label: own.networkLabel, desc: own.networkDesc };
      else throw badRequest('validation', 'Jaringan tidak dikenal.', { fields: { jaringan: 'Pilih jaringan dari daftar, atau buat jaringan baru.' } });
    }

    const nomor = bank.reduce((m, b) => Math.max(m, Number(/^KHS-(\d+)$/.exec(b.code)?.[1] ?? 0)), 0) + 1;
    const code = `KHS-${nomor}`;
    const maxUnits = jenis === 'divisi' ? (input.maksPilihan ?? 3) : null;
    const [row] = await this.db
      .insert(questionBank)
      .values({
        companyId, code, network: network.key, networkLabel: network.label, networkDesc: network.desc, aspect: aspek, text: teks,
        basedOn: input.dariPustaka ?? null, kind: jenis, maxUnits, createdBy: ctx.userId,
      })
      .returning();
    await this.db.insert(globalQuestionItems).values({
      sourceCompanyId: companyId, sourceItemId: row.id, network: network.key, networkLabel: network.label, aspect: aspek, text: teks,
    });
    const item = this.bankToItem(row);
    if (input.syarat) item.showIf = input.syarat;
    await this.simpanItems(q, [...q.items, item]);
    await this.audit.log(ctx, 'tambah_pertanyaan_bank', {
      type: 'questionnaire', id: q.id,
      new: {
        kode: code, jenis: JENIS_LABEL[jenis], jaringan: jenis === 'rekan' ? network.label : null, aspek, pertanyaan: teks, dariPustaka: input.dariPustaka ?? null,
        syarat: input.syarat ? `${input.syarat.code} = ${input.syarat.jawab}` : null,
      },
    });
    return { code };
  }

  /**
   * Pakai atau lepas pertanyaan bank soal di draf gelombang ini. Bank soal sendiri tidak berubah.
   * Melepas pertanyaan Ya/Tidak yang punya lanjutan: pilih `lanjutan` "hapus" (ikut dilepas) atau "selalu" (jadi selalu muncul).
   */
  async useBankItem(ctx: UserCtx, code: string, on: boolean, lanjutan?: 'hapus' | 'selalu') {
    const companyId = ctx.companyId!;
    const { q } = await this.draftTerbuka(companyId, 'mengubah pertanyaan');
    const [b] = await this.db.select().from(questionBank).where(and(eq(questionBank.companyId, companyId), eq(questionBank.code, code))).limit(1);
    if (!b) throw notFound('Pertanyaan tidak ada di bank soal perusahaan ini.');
    const has = q.items.some((i) => i.custom && i.code === code);
    if (has === on) return;
    let items: QuestionItem[];
    if (on) items = [...q.items, this.bankToItem(b)];
    else {
      const anak = lanjutanDari(q.items, code);
      if (anak.length && !lanjutan) {
        throw conflict('has_followups', `Pertanyaan ini punya ${anak.length} pertanyaan lanjutan (${anak.map((a) => a.code).join(', ')}). Hapus juga lanjutannya, atau jadikan selalu muncul?`, {
          lanjutan: anak.map((a) => a.code),
        });
      }
      items = q.items
        .filter((i) => !(i.custom && i.code === code))
        .filter((i) => !(lanjutan === 'hapus' && i.showIf?.code === code))
        .map((i) => (i.showIf?.code === code ? tanpaSyarat(i) : i));
    }
    await this.simpanItems(q, items);
    await this.audit.log(ctx, on ? 'pakai_pertanyaan_bank' : 'lepas_pertanyaan_bank', { type: 'questionnaire', id: q.id, new: { kode: code, lanjutan: lanjutan ?? null } });
  }

  /** A3b 4b: koreksi teks oleh admin perusahaan atau tim analis (perubahan kecil). */
  async koreksiTeks(ctx: UserCtx, input: { code: string; teks: string; alasan: string }) {
    if (ctx.role !== 'company_admin' && ctx.role !== 'analyst') throw forbidden();
    await this.koreksi.koreksi(ctx.companyId!, { userId: ctx.userId, nama: ctx.userName, peran: ctx.role === 'analyst' ? 'tim analis' : 'admin perusahaan', ip: ctx.ip }, input);
  }

  async lock(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { q } = await this.draftQuestionnaire(companyId);
    if (q.lockedAt) throw conflict('questionnaire_locked', 'Kuesioner sudah dikunci.');
    if (!q.items.length) throw badRequest('no_network', 'Belum bisa dikunci: pilih paling sedikit 1 jaringan atau 1 pertanyaan dari bank soal.');
    const hash = sha256(JSON.stringify({ items: q.items, consent: CONSENT_TEXT, consentVersion: CONSENT_VERSION }));
    await this.db.update(questionnaires).set({ lockedAt: new Date(), lockedBy: ctx.userId, contentHash: hash, consentVersion: CONSENT_VERSION }).where(eq(questionnaires.id, q.id));
    await this.audit.log(ctx, 'kunci_kuesioner', { type: 'questionnaire', id: q.id, new: { versi: q.libraryVersion, pertanyaan: q.items.length, hash } });
    // Beri tahu admin perusahaan.
    const company = await this.waves.company(companyId);
    const admins = await this.db
      .select({ email: users.email, name: users.name })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)));
    for (const a of admins) {
      await this.mail.send({
        companyId, to: a.email, subject: `Kuesioner ${company.name} sudah dikunci`,
        text: `Halo ${a.name},\n\nKuesioner survei jaringan kerja ${company.name} sudah dikunci oleh ${ctx.userName} (tim analis): ${q.items.length} pertanyaan, bank pertanyaan standar v${q.libraryVersion}.\n\nAnda sekarang bisa menjadwalkan pengumpulan: ${config.appUrl}/admin/tinjau`,
      });
    }
    return { lockedAt: new Date() };
  }

  async unlock(ctx: UserCtx) {
    const { wave, q } = await this.draftQuestionnaire(ctx.companyId!);
    if (!q.lockedAt) throw conflict('questionnaire_unlocked', 'Kuesioner belum dikunci.');
    if (wave.status !== 'draft') throw conflict('wave_locked', 'Kunci tidak bisa dibuka karena survei sudah dijadwalkan. Admin perlu membatalkan jadwal dulu.');
    await this.db.update(questionnaires).set({ lockedAt: null, lockedBy: null, contentHash: null }).where(eq(questionnaires.id, q.id));
    await this.audit.log(ctx, 'buka_kunci_kuesioner', { type: 'questionnaire', id: q.id, old: { dikunci: q.lockedAt } });
    // Beri tahu admin perusahaan: penjadwalan tertahan sampai dikunci lagi.
    const company = await this.waves.company(ctx.companyId!);
    const admins = await this.db
      .select({ email: users.email, name: users.name })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, ctx.companyId!), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)));
    for (const a of admins) {
      await this.mail.send({
        companyId: ctx.companyId!, to: a.email, subject: `Kuesioner ${company.name} dibuka kembali`,
        text: `Halo ${a.name},\n\nKuesioner dibuka kembali oleh ${ctx.userName} (tim analis); penjadwalan tertahan sampai dikunci lagi. Anda akan menerima email lagi setelah kuesioner dikunci.\n\nLihat status: ${config.appUrl}/admin/kuesioner`,
      });
    }
  }

  // ---------- A4 langkah 3 · Kalimat pengantar (disetujui 28 Des 2026) ----------
  /**
   * Kunci: pesan undangan, kata pengantar, penanda tangan terkunci begitu survei berjalan atau ada undangan dibuat
   * (termasuk WhatsApp yang belum ditandai terkirim); pengingat sampai survei ditutup.
   * Survei berjalan juga mengunci walau tidak ada undangan (responden akun), agar sambutan tidak berganti di tengah pengisian.
   */
  private async kunciPengantar(w: Wave) {
    const [d] = await this.db
      .select({ at: sql<Date | null>`min(coalesce(${dispatches.sentAt}, ${dispatches.createdAt}))`, n: sql<number>`count(*)::int` })
      .from(dispatches)
      .where(and(eq(dispatches.waveId, w.id), eq(dispatches.kind, 'invitation')));
    const selesai = w.status === 'closed' || w.status === 'cancelled';
    const terkirim = d?.at ? new Date(d.at) : null;
    return { undangan: selesai || w.status === 'running' || (d?.n ?? 0) > 0, pengingat: selesai, terkirimPertama: terkirim ?? (w.status === 'running' ? w.startsAt : null) };
  }

  async pengantar(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    const company = await this.waves.company(companyId);
    const q = await this.waves.questionnaire(w.id);
    const k = await this.kunciPengantar(w);
    return {
      perusahaan: company.name,
      undangan: w.inviteIntro ?? '',
      pengingat: w.reminderIntro ?? '',
      halaman: w.surveyIntro ?? '',
      nama: w.signerName ?? '',
      jabatan: w.signerTitle ?? '',
      bawaan: { undangan: pembukaUndanganBawaan(company.name), pengingat: pembukaPengingatBawaan(company.name), halaman: pengantarHalamanBawaan(company.name) },
      batas: BATAS_PENGANTAR,
      menit: q?.estimatedMinutes ?? null,
      endsAt: w.endsAt,
      kunci: { undangan: k.undangan, pengingat: k.pengingat },
      terkirimPertama: k.terkirimPertama,
    };
  }

  async simpanPengantar(ctx: UserCtx, dto: { undangan?: string | null; pengingat?: string | null; halaman?: string | null; nama?: string | null; jabatan?: string | null }) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    const baru = {
      inviteIntro: rapikanPengantar(dto.undangan),
      reminderIntro: rapikanPengantar(dto.pengingat),
      surveyIntro: rapikanPengantar(dto.halaman),
      signerName: rapikanPengantar(dto.nama)?.replace(/\n/g, ' ') ?? null,
      signerTitle: rapikanPengantar(dto.jabatan)?.replace(/\n/g, ' ') ?? null,
    };
    const f: Record<string, string> = {};
    const cek = (k: string, v: string | null, max: number | null) => {
      if (v && max !== null && v.length > max) f[k] = `Maksimal ${max} karakter.`;
      else {
        const e = salahPengantar(v);
        if (e) f[k] = e;
      }
    };
    cek('undangan', baru.inviteIntro, BATAS_PENGANTAR.undangan);
    cek('pengingat', baru.reminderIntro, BATAS_PENGANTAR.pengingat);
    cek('halaman', baru.surveyIntro, BATAS_PENGANTAR.halaman);
    cek('nama', baru.signerName, BATAS_PENGANTAR.nama);
    cek('jabatan', baru.signerTitle, BATAS_PENGANTAR.jabatan);
    if (baru.signerTitle && !baru.signerName && !f.nama) f.nama = 'Isi nama penanda tangan, atau kosongkan jabatan.';
    if (Object.keys(f).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: f });

    const lama = { inviteIntro: w.inviteIntro, reminderIntro: w.reminderIntro, surveyIntro: w.surveyIntro, signerName: w.signerName, signerTitle: w.signerTitle };
    const LABEL: Record<keyof typeof baru, string> = {
      inviteIntro: 'Pesan undangan', reminderIntro: 'Pesan pengingat', surveyIntro: 'Kata pengantar halaman survei', signerName: 'Nama penanda tangan', signerTitle: 'Jabatan penanda tangan',
    };
    const berubah = (Object.keys(baru) as (keyof typeof baru)[]).filter((k) => (lama[k] ?? null) !== baru[k]);
    if (!berubah.length) return this.pengantar(ctx);
    const k = await this.kunciPengantar(w);
    const terkunci = berubah.filter((x) => (x === 'reminderIntro' ? k.pengingat : k.undangan));
    if (terkunci.length) {
      throw conflict(
        'locked',
        k.pengingat
          ? 'Survei sudah ditutup. Kalimat pengantar tidak bisa diubah lagi.'
          : `${terkunci.map((x) => LABEL[x]).join(', ')} terkunci karena survei sudah berjalan atau undangan sudah dibuat. Pesan pengingat masih bisa diubah.`,
      );
    }
    await this.db.update(waves).set(baru).where(eq(waves.id, w.id));
    await this.audit.log(ctx, 'ubah_kalimat_pengantar', {
      type: 'wave', id: w.id,
      new: { diubah: berubah.map((x) => LABEL[x]).join(', ') },
    });
    return this.pengantar(ctx);
  }

  // ---------- A4 Jadwal & akses ----------
  async jadwal(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const company = await this.waves.company(companyId);
    const { wave, q, p, channels, invited, scheduled } = await this.state(companyId);
    const now = new Date();
    const today = wibDate(now);
    // Saran bawaan bila belum ada: Senin depan 08.00 s.d. dua minggu kemudian (Jumat) 17.00.
    let suggest = addDays(today, 7);
    while (wibWeekday(wibAt(suggest, '12:00')) !== 1) suggest = addDays(suggest, 1);
    const sv = this.scheduleView(wave);
    const saved = await this.lastAudit(companyId, 'simpan_jadwal');
    return {
      companyName: company.name,
      status: wave.status,
      editable: wave.status === 'draft',
      saved: !!wave.scheduleSavedAt,
      savedAt: wave.scheduleSavedAt,
      savedBy: saved?.by ?? null,
      today,
      startDate: sv?.startDate ?? suggest,
      startTime: sv?.startTime ?? '08:00',
      endDate: sv?.endDate ?? addDays(suggest, 11),
      endTime: sv?.endTime ?? '17:00',
      days: sv?.days ?? null,
      workDays: sv?.workDays ?? null,
      remindersEnabled: wave.remindersEnabled,
      reminderTime: wave.reminderTime,
      reminderDays: wave.reminderDays,
      thresholdTotal: wave.thresholdTotal,
      thresholdUnit: wave.thresholdUnit,
      thresholdDefaults: { total: DEFAULT_TOTAL, unit: DEFAULT_UNIT },
      networkLimit: wave.networkLimit,
      networksUsed: q ? new Set(q.items.filter(isRekan).map((i) => i.network)).size : 0,
      totalEmployees: p.total,
      invited,
      excludedCount: scheduled ? p.total - invited : p.excluded,
      channels,
      excluded: await this.exclusions(companyId, wave.id),
    };
  }

  validateSchedule(input: ScheduleInput, w: Wave) {
    const fields: Record<string, string> = {};
    const startsAt = wibAt(input.startDate, input.startTime);
    const endsAt = wibAt(input.endDate, input.endTime);
    if (isNaN(startsAt.getTime())) fields.startDate = 'Isi tanggal dibuka.';
    if (isNaN(endsAt.getTime())) fields.endDate = 'Isi tanggal ditutup.';
    if (!Object.keys(fields).length) {
      if (w.status === 'draft' && startsAt.getTime() < Date.now() - START_GRACE_MIN * 60_000) {
        fields.startDate = `Waktu dibuka tidak boleh sebelum sekarang (${wibDate(new Date())}).`;
      }
      if (endsAt <= startsAt) fields.endDate = 'Tanggal tutup harus sesudah tanggal dibuka.';
      else if (daysBetween(input.startDate, input.endDate) + 1 > 60) fields.endDate = 'Rentang pengumpulan paling lama 60 hari.';
    }
    return { fields, startsAt, endsAt };
  }

  async saveJadwal(ctx: UserCtx, input: ScheduleInput) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    if (w.status !== 'draft') {
      throw conflict(
        'wave_locked',
        w.status === 'scheduled'
          ? 'Jadwal tidak bisa diubah karena survei sudah dijadwalkan. Batalkan jadwal dulu di Tinjau & jadwalkan.'
          : 'Jadwal tidak bisa diubah karena survei sudah berjalan. Perpanjang dari Pemantauan.',
      );
    }
    const { fields, startsAt, endsAt } = this.validateSchedule(input, w);
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    const days = input.reminderDays?.length ? [...new Set(input.reminderDays)].sort((a, b) => a - b) : w.reminderDays;
    const patch = {
      startsAt, endsAt, remindersEnabled: input.remindersEnabled, reminderTime: input.reminderTime, reminderDays: days,
      thresholdTotal: input.thresholdTotal, thresholdUnit: input.thresholdUnit, scheduleSavedAt: new Date(),
    };
    await this.db.update(waves).set(patch).where(eq(waves.id, w.id));
    await this.audit.log(ctx, 'simpan_jadwal', {
      type: 'wave', id: w.id,
      old: w.startsAt ? { mulai: w.startsAt, tutup: w.endsAt } : null,
      new: { mulai: startsAt, tutup: endsAt, pengingat: input.remindersEnabled ? input.reminderTime : 'mati' },
    });
    if (w.thresholdTotal !== input.thresholdTotal || w.thresholdUnit !== input.thresholdUnit) {
      await this.audit.log(ctx, 'ubah_ambang', {
        type: 'wave', id: w.id,
        old: { total: w.thresholdTotal, unit: w.thresholdUnit }, new: { total: input.thresholdTotal, unit: input.thresholdUnit },
      });
    }
    return { savedAt: patch.scheduleSavedAt };
  }

  async exclusions(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ x: waveExclusions, e: employees, div: units.name, by: users.name })
      .from(waveExclusions)
      .innerJoin(employees, eq(employees.id, waveExclusions.employeeId))
      .leftJoin(units, eq(units.id, employees.divisionId))
      .leftJoin(users, eq(users.id, waveExclusions.createdBy))
      .where(and(eq(waveExclusions.waveId, waveId), eq(waveExclusions.companyId, companyId)))
      .orderBy(desc(waveExclusions.createdAt));
    return rows.map((r) => ({
      employeeId: r.e.id, code: r.e.code, name: r.e.name, division: r.div ?? '',
      reason: r.x.reason, reasonLabel: EXCLUSION_LABEL[r.x.reason], note: r.x.note, by: r.by, at: r.x.createdAt,
    }));
  }

  async listExclusions(ctx: UserCtx) {
    const w = await this.waves.current(ctx.companyId!);
    return { editable: w.status === 'draft', items: await this.exclusions(ctx.companyId!, w.id) };
  }

  private async exclusionGuard(companyId: string) {
    const w = await this.waves.current(companyId);
    if (w.status !== 'draft') throw conflict('wave_locked', 'Peserta tidak bisa diubah karena survei sudah dijadwalkan.');
    return w;
  }

  async exclude(ctx: UserCtx, employeeId: string, reason: 'long_leave' | 'leaving' | 'new_joiner' | 'other', note?: string | null) {
    const companyId = ctx.companyId!;
    const w = await this.exclusionGuard(companyId);
    const [e] = await this.db
      .select()
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId), eq(employees.isActive, true)))
      .limit(1);
    if (!e) throw badRequest('validation', 'Pilih pegawai dari daftar.', { fields: { employeeId: 'Pilih pegawai dari daftar.' } });
    const cleanNote = note?.trim() || null;
    if (reason === 'other' && !cleanNote) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { note: 'Keterangan wajib untuk alasan "Lainnya".' } });
    const [dup] = await this.db.select().from(waveExclusions).where(and(eq(waveExclusions.waveId, w.id), eq(waveExclusions.employeeId, e.id))).limit(1);
    if (dup) throw conflict('already_excluded', `${e.name} sudah dikeluarkan dari survei.`);
    await this.db.insert(waveExclusions).values({ waveId: w.id, companyId, employeeId: e.id, reason, note: cleanNote, createdBy: ctx.userId });
    await this.audit.log(ctx, 'keluarkan_pegawai', { type: 'employee', id: e.id, new: { pegawai: `${e.code} ${e.name}`, alasan: EXCLUSION_LABEL[reason] } });
  }

  async include(ctx: UserCtx, employeeId: string) {
    const companyId = ctx.companyId!;
    const w = await this.exclusionGuard(companyId);
    const [row] = await this.db
      .select({ name: employees.name, code: employees.code })
      .from(waveExclusions)
      .innerJoin(employees, eq(employees.id, waveExclusions.employeeId))
      .where(and(eq(waveExclusions.waveId, w.id), eq(waveExclusions.companyId, companyId), eq(waveExclusions.employeeId, employeeId)))
      .limit(1);
    if (!row) throw notFound('Pegawai ini tidak ada di daftar dikeluarkan.');
    await this.db.delete(waveExclusions).where(and(eq(waveExclusions.waveId, w.id), eq(waveExclusions.employeeId, employeeId)));
    await this.audit.log(ctx, 'undang_kembali_pegawai', { type: 'employee', id: employeeId, new: { pegawai: `${row.code} ${row.name}` } });
  }

  // ---------- A5 Tinjau ----------
  async tinjau(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const company = await this.waves.company(companyId);
    const { wave, q, p, heads, scheduled, channels, invited } = await this.state(companyId);
    const sv = this.scheduleView(wave);
    const locked = !!q?.lockedAt;
    const startOk = !!sv && (wave.status !== 'draft' || sv.startsAt.getTime() >= Date.now() - START_GRACE_MIN * 60_000);
    // US-63: pegawai baru (info, tidak menghalangi penjadwalan)
    const tgl = await this.db.select({ j: employees.joinedAt }).from(employees).where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)));
    const nBaru = tgl.filter((x) => isNewHire(x.j, sv?.startsAt ?? new Date())).length;
    const infoBaru = nBaru ? ` · ${nBaru} pegawai baru (masa kerja < ${MASA_KERJA_MIN_BULAN} bulan)` : '';
    const checks = [
      {
        key: 'data', title: 'Data pegawai', ok: p.total > 0 && heads.missing.length === 0, href: '/admin/pegawai', link: 'Lihat',
        detail: p.total === 0 ? 'Belum ada data pegawai.' : heads.missing.length ? `${heads.missing.length} divisi belum punya ${company.unitHeadTitle.toLowerCase()}: ${heads.missing.join(', ')}` : `${p.total} pegawai di ${heads.divisions} divisi · ${company.unitHeadTitle.toLowerCase()} lengkap${infoBaru}`,
      },
      {
        key: 'kuesioner', title: locked ? 'Kuesioner terkunci' : 'Kuesioner belum dikunci', ok: locked, href: '/admin/kuesioner', link: 'Lihat',
        detail: locked ? `${q!.items.length} pertanyaan · ${((m) => (m.min === m.max ? `±${m.max}` : `±${m.min}–${m.max}`))(rentangMenit(q!.items))} menit · dikunci ${await this.userName(q!.lockedBy)} · v${q!.libraryVersion}` : 'Menunggu tim analis. Anda diberi tahu setelah dikunci.',
      },
      { key: 'persetujuan', title: 'Pemberitahuan untuk peserta', ok: !!q, href: '/admin/kuesioner', link: 'Lihat', detail: `${q?.lockedAt ? q.consentVersion : CONSENT_VERSION} · siapa yang melihat data mengikuti pengaturan akses perusahaan` },
      {
        key: 'jadwal', title: 'Jadwal', ok: !!wave.scheduleSavedAt && startOk, href: '/admin/jadwal', link: 'Ubah',
        detail: !sv || !wave.scheduleSavedAt ? 'Jadwal belum disimpan.' : !startOk ? 'Waktu dibuka sudah lewat. Ubah jadwal.' : `${idDate(sv.startDate)}, ${sv.startTime.replace(':', '.')} – ${idDate(sv.endDate)}, ${sv.endTime.replace(':', '.')} WIB · ${sv.days} hari`,
      },
      {
        key: 'peserta', title: 'Cara masuk dan peserta', ok: invited > 0, href: '/admin/jadwal', link: 'Ubah',
        detail: `${invited} diundang: ${channels.email} email · ${channels.whatsapp} WhatsApp · ${channels.account} akun · ${scheduled ? p.total - invited : p.excluded} dikeluarkan`,
      },
      {
        key: 'pengingat', title: 'Pengingat dan batas minimal', ok: true, href: '/admin/jadwal', link: 'Ubah',
        detail: `${wave.remindersEnabled ? `${daysLabel(wave.reminderDays)} ${wave.reminderTime.replace(':', '.')} WIB` : 'Pengingat otomatis mati'} · ${wave.thresholdTotal}% total, ${wave.thresholdUnit}% per divisi${wave.thresholdTotal === DEFAULT_TOTAL && wave.thresholdUnit === DEFAULT_UNIT ? ' (bawaan)' : ''}`,
      },
    ];
    let accounts: { respondentId: string; name: string; code: string; division: string; branch: string | null; username: string; status: string }[] = [];
    if (scheduled) {
      const rows = await this.db
        .select({ a: respondentAccounts, e: employees, div: units.name })
        .from(respondentAccounts)
        .innerJoin(respondents, eq(respondents.id, respondentAccounts.respondentId))
        .innerJoin(employees, eq(employees.id, respondents.employeeId))
        .leftJoin(units, eq(units.id, employees.divisionId))
        .where(and(eq(respondents.waveId, wave.id), eq(respondentAccounts.companyId, companyId)))
        .orderBy(employees.name);
      accounts = rows.map((r) => ({
        respondentId: r.a.respondentId, name: r.e.name, code: r.e.code, division: r.div ?? '', branch: r.e.branch, username: r.a.username,
        status: !r.a.passwordHash ? 'Belum dibuat kata sandi' : r.a.mustChangePassword ? 'Belum masuk' : 'Sudah masuk',
      }));
    }
    const dl = await this.lastAudit(companyId, 'unduh_daftar_akun');
    // Undangan yang benar-benar sudah terkirim/masuk antrean (bukan rencana).
    const sentRows = scheduled
      ? await this.db
          .select({ channel: dispatches.channel, n: sql<number>`count(*)::int`, at: sql<string>`min(${dispatches.createdAt})` })
          .from(dispatches)
          .where(and(eq(dispatches.waveId, wave.id), eq(dispatches.companyId, companyId), eq(dispatches.kind, 'invitation')))
          .groupBy(dispatches.channel)
      : [];
    const sentOf = (c: string) => sentRows.find((r) => r.channel === c);
    const firstAt = sentRows.map((r) => r.at).filter(Boolean).sort()[0] ?? null;
    return {
      invitationsSent: { email: Number(sentOf('email')?.n ?? 0), whatsapp: Number(sentOf('whatsapp')?.n ?? 0), at: firstAt ? new Date(firstAt).toISOString() : null },
      companyName: company.name,
      status: wave.status,
      ready: checks.every((c) => c.ok),
      readyCount: checks.filter((c) => c.ok).length,
      checks,
      schedule: sv,
      remindersEnabled: wave.remindersEnabled,
      reminderLabel: daysLabel(wave.reminderDays),
      reminderTime: wave.reminderTime,
      channels,
      invited,
      canCancel: wave.status === 'scheduled',
      scheduledAt: wave.scheduledAt,
      accounts,
      accountLink: `${config.appUrl}/isi/masuk?p=${company.slug}`,
      lastDownload: dl,
    };
  }

  // ---------- Riwayat ----------
  async riwayat(ctx: UserCtx, page: number) {
    const companyId = ctx.companyId!;
    const size = 25;
    // Aktivitas responden sendiri (buka tautan, masuk akun, persetujuan, kirim jawaban) tidak ditampilkan ke admin:
    // waktu per menit bisa dipakai menebak siapa yang sudah mengisi. Tindakan admin terhadap responden tetap tampil.
    const visible = and(
      eq(auditLogs.companyId, companyId),
      or(isNull(auditLogs.objectType), ne(auditLogs.objectType, 'respondent'), isNotNull(auditLogs.actorUserId)),
      // Masuk/keluar/pilih peran bukan perubahan; tidak ditampilkan agar riwayat tidak tenggelam oleh catatan masuk.
      notInArray(auditLogs.action, ['masuk', 'keluar', 'masuk_sebagai']),
    );
    const [{ n }] = await this.db.select({ n: count() }).from(auditLogs).where(visible);
    const rows = await this.db
      .select()
      .from(auditLogs)
      .where(visible)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(size)
      .offset((page - 1) * size);
    const total = Number(n);
    return {
      page, pages: Math.max(1, Math.ceil(total / size)), total,
      items: rows.map((r) => ({
        id: r.id, at: r.createdAt, actor: r.actorLabel ?? 'Sistem', action: r.action, label: ACTION_LABEL[r.action] ?? r.action.replace(/_/g, ' '),
        detail: describeAudit(r.action, r.newValue), before: describeAudit(r.action, r.oldValue),
      })),
    };
  }
}

