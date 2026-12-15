import { openIssue, openJiraPath } from './api';
import type { RiskContextView } from './types';
import { Icon, Skeleton } from './ui';

/** "Context from Teamwork Graph": related work, the procedure to follow and who to involve. */
export function RiskContextCard({ ctx, error, isAdmin, onOpenSettings, fixed = false }: { ctx: RiskContextView | null; error: string | null; isAdmin: boolean; onOpenSettings?: () => void; fixed?: boolean }) {
  return (
    <section className="card context" aria-labelledby="context-title" style={{ marginBottom: 20 }}>
      <div className="row" style={{ marginBottom: 4 }}>
        <Icon name="graph" size={18} />
        <h2 id="context-title" style={{ margin: 0 }}>
          Context from Teamwork Graph
        </h2>
      </div>
      {!ctx && !error && (
        <div className="stack" aria-busy="true" aria-label="Loading context">
          <Skeleton height={14} width="40%" />
          <Skeleton height={56} />
        </div>
      )}
      {error && <p className="subtle">{error}</p>}
      {ctx && ctx.status !== 'ok' && <p className="subtle">{ctx.message}</p>}
      {ctx && ctx.status === 'ok' && (
        <>
          <p className="muted" style={{ margin: '0 0 12px', fontSize: 12 }}>
            Searched {ctx.searched.join(', ')}. Shows only what you can see in Jira and Confluence.
          </p>

          {ctx.fixedBefore && (
            <div className="callout warn" style={{ marginBottom: 12 }}>
              <Icon name="refresh" size={18} />
              <div>
                <b>Fixed here before: {ctx.fixedBefore.key}</b>
                {fixed
                  ? 'The same hazard came back after that fix once. Check that this fix holds.'
                  : "The same hazard came back after that fix. Check why it didn't hold before fixing it again."}
              </div>
            </div>
          )}

          <div className="context-grid">
            <div>
              <h3 className="section-title">Related work</h3>
              {ctx.related.length === 0 && <p className="subtle context-empty">No related work in Jira.</p>}
              <ul className="context-list">
                {ctx.related.map((r) => (
                  <li key={r.key}>
                    <button className="link row" onClick={() => openIssue(r.key)}>
                      {r.key} <Icon name="external" size={12} />
                    </button>
                    <span className="context-title">{r.title}</span>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`badge ${r.done ? 'ok' : 'info'}`}>{r.status || (r.done ? 'Done' : 'Open')}</span>
                      {r.samePlace && <span className="badge">Same place</span>}
                      {r.via && <span className="badge">{r.via} team</span>}
                      {r.assignee && <span className="muted" style={{ fontSize: 12 }}>{r.assignee}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="section-title">Procedure to follow</h3>
              {ctx.procedures.length > 0 ? (
                <ul className="context-list">
                  {ctx.procedures.map((p) => (
                    <li key={p.title}>
                      {p.path ? (
                        <button className="link row" onClick={() => openJiraPath(p.path!)}>
                          {p.title} <Icon name="external" size={12} />
                        </button>
                      ) : (
                        <span>{p.title}</span>
                      )}
                      {p.owner && <span className="muted" style={{ fontSize: 12 }}>Owner: {p.owner}</span>}
                    </li>
                  ))}
                </ul>
              ) : ctx.proceduresLinked ? (
                <p className="subtle context-empty">No page linked from your procedures page matches this hazard.</p>
              ) : (
                <p className="subtle context-empty">
                  {isAdmin ? (
                    <>
                      Link your safety procedures page, or create a starter one, in{' '}
                      <button className="link" onClick={onOpenSettings}>
                        Settings
                      </button>{' '}
                      to see the right procedure here.
                    </>
                  ) : (
                    'Ask a Jira admin to link your safety procedures page in Settings.'
                  )}
                </p>
              )}

              <h3 className="section-title" style={{ marginTop: 16 }}>
                People to involve
              </h3>
              {ctx.people.length === 0 && <p className="subtle context-empty">No one found yet.</p>}
              <ul className="context-list">
                {ctx.people.map((p) => (
                  <li key={p.accountId}>
                    <span className="row" style={{ gap: 6 }}>
                      <Icon name="user" size={14} />
                      <b style={{ fontWeight: 600 }}>{p.name}</b>
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>{p.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
