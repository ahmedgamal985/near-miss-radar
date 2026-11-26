import { useEffect, useState } from 'react';
import { api } from './api';
import type { ProceduresPage } from './types';
import { Icon } from './ui';

/** Settings card: the Confluence page that links to the site's safety procedures. */
export function ProceduresLink({ siteId }: { siteId: string }) {
  const [page, setPage] = useState<ProceduresPage | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [spaces, setSpaces] = useState<Array<{ id: string; key: string; name: string }> | null>(null);
  const [spaceId, setSpaceId] = useState('');

  async function loadSpaces() {
    setError(null);
    try {
      const list = await api.confluenceSpaces(siteId);
      setSpaces(list);
      setSpaceId(list[0]?.id ?? '');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function createStarter() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.createStarterProcedures(siteId, spaceId);
      setPage(created);
      setSpaces(null);
      setNotice(`Created "${created.title}" with five starter procedures, and linked it. Review them with your safety manager.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    api.proceduresPage(siteId).then(setPage, (e: Error) => setError(e.message));
  }, [siteId]);

  async function save(value: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api.saveProceduresPage(siteId, value);
      setPage(saved);
      setLink('');
      setNotice(saved ? `Linked "${saved.title}".` : 'Procedures page removed.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Safety procedures</h2>
      <p className="subtle" style={{ marginTop: 0 }}>
        Link the Confluence page that lists your safety procedures. Each risk story then shows the procedure that matches its
        hazard and who owns it, found through Atlassian Teamwork Graph.
      </p>
      {page && (
        <div className="row" style={{ marginBottom: 12 }}>
          <Icon name="check" size={14} />
          <span>
            Linked: <b>{page.title}</b>
          </span>
          <button className="link" disabled={busy} onClick={() => save('')}>
            Remove
          </button>
        </div>
      )}
      <label className="field" htmlFor="procedures-link">
        {page ? 'Link a different page' : 'Procedures page link'}
      </label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input
          id="procedures-link"
          className="input"
          value={link}
          maxLength={2000}
          placeholder="https://your-site.atlassian.net/wiki/spaces/SAFE/pages/123456/Safe+work+procedures"
          onChange={(e) => setLink(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? 'procedures-error' : undefined}
        />
        <button className="btn primary" disabled={busy || !link.trim()} onClick={() => save(link)}>
          {busy ? 'Linking…' : 'Link page'}
        </button>
      </div>
      {error && (
        <div id="procedures-error" className="help" style={{ color: 'var(--c-danger-text)' }} role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="help" role="status">
          {notice}
        </div>
      )}
      {!page && (
        <div style={{ marginTop: 16 }}>
          {spaces === null ? (
            <p className="subtle" style={{ margin: 0, fontSize: 13 }}>
              No procedures page yet?{' '}
              <button className="link" onClick={() => void loadSpaces()} disabled={busy}>
                Create a starter one in Confluence
              </button>{' '}
              with five common procedures (scaffolds, working at height, lifting, electrical isolation, housekeeping).
            </p>
          ) : spaces.length === 0 ? (
            <p className="subtle" style={{ margin: 0, fontSize: 13 }}>You can't create pages in any Confluence space.</p>
          ) : (
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <select className="input" value={spaceId} onChange={(e) => setSpaceId(e.target.value)} aria-label="Confluence space for the starter procedures">
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.key})
                  </option>
                ))}
              </select>
              <button className="btn" disabled={busy || !spaceId} onClick={() => void createStarter()}>
                {busy ? 'Creating…' : 'Create starter procedures'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
