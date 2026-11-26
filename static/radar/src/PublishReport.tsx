import { useEffect, useState } from 'react';
import { api, openJiraPath } from './api';
import { Dialog, Icon } from './ui';

/** Success banner shown under the toolbar after a report is published. */
export function PublishedBanner({ page }: { page: { url: string; title: string } }) {
  return (
    <div className="banner ok row no-print" role="status">
      <Icon name="check" /> Published "{page.title}".
      <span className="spacer" />
      <button className="link" onClick={() => openJiraPath(page.url)}>Open page</button>
    </div>
  );
}

/** "Publish weekly report to Confluence": pick a space, publish, open the page. */
export function PublishReport({ siteId, onPublished }: { siteId: string; onPublished: (page: { url: string; title: string }) => void }) {
  const [open, setOpen] = useState(false);
  const [spaces, setSpaces] = useState<Array<{ id: string; key: string; name: string }> | null>(null);
  const [space, setSpace] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setSpaces(null);
    setError(null);
    api.confluenceSpaces(siteId).then(
      (s) => {
        if (!current) return;
        setSpaces(s);
        setSpace((prev) => prev || s[0]?.id || '');
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [open, siteId]);

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      const page = await api.publishReport(siteId, space);
      onPublished({ url: page.url, title: page.title });
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>
        <Icon name="external" /> Publish weekly report to Confluence
      </button>
      {open && (
        <Dialog title="Publish weekly safety report" onClose={() => setOpen(false)}>
          <p className="subtle" style={{ marginTop: 0 }}>
            Creates a Confluence page with this week's numbers, open risks and fixed hazards, ready for the safety meeting.
            No reporter names are included.
          </p>
          {error && <div className="banner error">{error}</div>}
          {!error && spaces === null && <p className="subtle">Loading spaces…</p>}
          {spaces && spaces.length === 0 && <p className="subtle">You can't create pages in any Confluence space yet.</p>}
          {spaces && spaces.length > 0 && (
            <>
              <label className="field" htmlFor="report-space">Confluence space</label>
              <select id="report-space" className="input" value={space} onChange={(e) => setSpace(e.target.value)}>
                {spaces.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.key})</option>)}
              </select>
            </>
          )}
          <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn subtle" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" onClick={() => void publish()} disabled={busy || !space}>
              {busy ? 'Publishing…' : 'Publish'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
