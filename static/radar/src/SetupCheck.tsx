import { useCallback, useEffect, useRef, useState } from 'react';
import { api, openJiraPath } from './api';
import type { SetupCheckView } from './types';
import { Icon, Skeleton } from './ui';

const LABEL = { ok: 'OK', warn: 'Check', error: 'Fix needed', info: 'Tip' } as const;

/** Lists what is set up and what is missing, with a link to the Jira page where each fix lives. */
export function SetupCheck({ siteId }: { siteId: string }) {
  const [check, setCheck] = useState<SetupCheckView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const run = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      const c = await api.setupCheck(siteId);
      if (mine === seq.current) setCheck(c);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [siteId]);

  useEffect(() => {
    setCheck(null);
    void run();
  }, [run]);

  return (
    <div className="card" aria-busy={busy}>
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Setup check</h2>
        {check && (
          <span className={`setup-pill ${check.problems ? 'error' : 'ok'}`}>
            {check.problems ? `${check.problems} to fix` : 'All set'}
          </span>
        )}
        <span className="spacer" />
        <button className="btn subtle" onClick={() => void run()} disabled={busy}>
          <Icon name="refresh" /> {busy ? 'Checking…' : 'Check again'}
        </button>
      </div>
      <p className="subtle" style={{ marginTop: 0 }}>Checks the Jira setup the app depends on, so nothing silently stops working.</p>
      {error && <div className="banner error">{error}</div>}
      {!check && !error && <Skeleton height={120} />}
      {check && (
        <ul className="setup-list">
          {check.items.map((i) => (
            <li key={i.id} className={`setup-item ${i.status}`}>
              <span className={`setup-dot ${i.status}`} aria-hidden="true" />
              <div className="setup-text">
                <div className="row" style={{ gap: 6 }}>
                  <strong>{i.title}</strong>
                  <span className="sr-only">{LABEL[i.status]}</span>
                </div>
                <div className="subtle">{i.detail}</div>
              </div>
              {i.fixPath && (
                <button className="link setup-fix" onClick={() => openJiraPath(i.fixPath!)}>
                  {i.fixLabel ?? 'Open in Jira'} <Icon name="external" size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Admin-only banner on the main screens when something critical is missing. */
export function SetupBanner({ siteId, onOpen }: { siteId: string; onOpen: () => void }) {
  const [problems, setProblems] = useState(0);
  useEffect(() => {
    let current = true;
    setProblems(0);
    api.setupCheck(siteId).then(
      (c) => current && setProblems(c.problems),
      () => undefined, // the banner is a hint; never block the radar on it
    );
    return () => {
      current = false;
    };
  }, [siteId]);
  if (!problems) return null;
  return (
    <div className="banner error row" role="status">
      <Icon name="alert" /> Setup needs attention: {problems} {problems === 1 ? 'item' : 'items'} to fix before risks can be closed reliably.
      <span className="spacer" />
      <button className="link" onClick={onOpen}>Open setup check</button>
    </div>
  );
}
