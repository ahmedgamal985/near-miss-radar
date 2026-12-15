import { reporterKey } from '../intake/submission';
import type { SqlPort } from './sqlRepo';

/**
 * True for a reporter ref written before Dec 2026 as "user:<Atlassian account id>".
 * Not for the per-site hash written now ("user:" + 22 characters) or the issue-id fallback (digits only).
 */
export function isRawAccountRef(ref: string): boolean {
  return ref.startsWith('user:') && ref.length !== 27 && !/^user:[0-9]+$/.test(ref);
}

/**
 * One-time cleanup: replace stored account ids in reports with the per-site hash the app writes now,
 * so the same person is still counted once and no account id is kept. Hashing is done here, not in SQL,
 * because Forge SQL does not allow SHA2 in app queries. Safe to run again; returns the rows changed.
 */
export async function hashLegacyReporterRefs(db: SqlPort): Promise<number> {
  const rows = await db.query<{ id: string; reporter_ref: string; intake_token: string }>(
    "SELECT r.id, r.reporter_ref, s.intake_token FROM reports r JOIN sites s ON s.id = r.site_id WHERE r.reporter_ref LIKE 'user:%' AND CHAR_LENGTH(r.reporter_ref) <> 27",
  );
  let changed = 0;
  for (const r of rows) {
    if (!isRawAccountRef(r.reporter_ref)) continue;
    const hashed = `user:${reporterKey(r.reporter_ref.slice('user:'.length), r.intake_token)}`;
    // Only if the row still holds the old value, so a concurrent write is never overwritten.
    const res = await db.execute('UPDATE reports SET reporter_ref = ? WHERE id = ? AND reporter_ref = ?', [hashed, r.id, r.reporter_ref]);
    changed += res.affectedRows;
  }
  return changed;
}
