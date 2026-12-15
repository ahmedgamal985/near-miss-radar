import { describe, expect, it } from 'vitest';
import { hashLegacyReporterRefs, isRawAccountRef } from '../src/backend/db/cleanup';
import { MIGRATIONS } from '../src/backend/db/schema';
import type { SqlPort } from '../src/backend/db/sqlRepo';
import { reporterKey } from '../src/backend/intake/submission';

const TOKEN = 'T'.repeat(32);

/** A tiny stand-in for Forge SQL: the reports joined to their site's token, and the UPDATEs the cleanup sends. */
function fakeDb(rows: Array<{ id: string; reporter_ref: string }>) {
  const reports = new Map(rows.map((r) => [r.id, r.reporter_ref]));
  const db: SqlPort = {
    async query<T>(sql: string) {
      expect(sql).toMatch(/FROM reports r JOIN sites s/);
      return [...reports].filter(([, ref]) => ref.startsWith('user:') && ref.length !== 27).map(([id, ref]) => ({ id, reporter_ref: ref, intake_token: TOKEN })) as T[];
    },
    async execute(sql: string, params: unknown[] = []) {
      expect(sql).toBe('UPDATE reports SET reporter_ref = ? WHERE id = ? AND reporter_ref = ?');
      const [next, id, prev] = params as string[];
      if (reports.get(id!) !== prev) return { affectedRows: 0 };
      reports.set(id!, next!);
      return { affectedRows: 1 };
    },
  };
  return { db, reports };
}

describe('one-time cleanup of stored account ids', () => {
  it('keeps migrations append-only with unique names', () => {
    const names = MIGRATIONS.map(([n]) => n);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(['v001_create_sites', 'v002_create_reports', 'v003_create_clusters', 'v004_create_events', 'v005_events_without_account_ids']);
  });

  it('turns every stored risk-history actor except system into "user"', () => {
    const sql = MIGRATIONS.find(([n]) => n === 'v005_events_without_account_ids')![1];
    expect(sql).toBe("UPDATE cluster_events SET actor = 'user' WHERE actor NOT IN ('system', 'user')");
    // Forge SQL refuses SHA2 in app queries, so no migration may use it.
    for (const [, statement] of MIGRATIONS) expect(statement).not.toMatch(/SHA2/i);
  });

  it('knows which refs are raw account ids', () => {
    const hashed = `user:${reporterKey('5b10a2844c20165700ede21g', TOKEN)}`;
    expect(hashed).toHaveLength(27);
    expect(isRawAccountRef(hashed)).toBe(false); // already a hash
    expect(isRawAccountRef('user:10042')).toBe(false); // issue-id fallback, not personal
    expect(isRawAccountRef('qr:abcdefghijklmnopqrstuv')).toBe(false); // QR pseudonym
    expect(isRawAccountRef('user:5b10a2844c20165700ede21g')).toBe(true);
    expect(isRawAccountRef('user:557058:f58131cb-b67d-43c7-b30d-6b58d40bd077')).toBe(true);
  });

  it('replaces account ids with exactly the hash the app writes now, and nothing else', async () => {
    const acc = '557058:f58131cb-b67d-43c7-b30d-6b58d40bd077';
    const already = `user:${reporterKey('someone-else', TOKEN)}`;
    const { db, reports } = fakeDb([
      { id: '1', reporter_ref: `user:${acc}` },
      { id: '2', reporter_ref: 'user:5b10a2844c20165700ede21g' },
      { id: '3', reporter_ref: already },
      { id: '4', reporter_ref: 'user:10042' },
      { id: '5', reporter_ref: 'qr:abcdefghijklmnopqrstuv' },
    ]);
    expect(await hashLegacyReporterRefs(db)).toBe(2);
    expect(reports.get('1')).toBe(`user:${reporterKey(acc, TOKEN)}`);
    expect(reports.get('2')).toBe(`user:${reporterKey('5b10a2844c20165700ede21g', TOKEN)}`);
    expect(reports.get('3')).toBe(already);
    expect(reports.get('4')).toBe('user:10042');
    expect(reports.get('5')).toBe('qr:abcdefghijklmnopqrstuv');
    expect([...reports.values()].join(' ')).not.toContain(acc);
    // Running it again changes nothing.
    expect(await hashLegacyReporterRefs(db)).toBe(0);
  });
});
