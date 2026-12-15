import { useCallback, useEffect, useState } from 'react';
import { api, openIssue } from './api';
import { dateTime, plural, timeAgo } from './format';
import type { RiskContextView, RiskStoryView, StoryReport } from './types';
import { RiskContextCard } from './RiskContext';
import { FixPhotosCard } from './FixPhotos';
import { markTour } from './tour';
import { Dialog, ErrorBanner, Icon, LevelBadge, Skeleton } from './ui';

function ReportCard({ r }: { r: StoryReport }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const knownLanguage = r.language && !['unknown', 'none'].includes(r.language) ? r.language : null;
  const hasOriginal = r.originalText.trim().length > 0 && knownLanguage !== 'English';
  return (
    <article className={`report ${r.severity >= 4 ? 'sev-high' : ''}`} aria-label={`Report ${r.issueKey}`}>
      <div className="row muted" style={{ fontSize: 12 }}>
        <Icon name="clock" size={13} />
        <time dateTime={r.createdAt}>{dateTime(r.createdAt)}</time>
        <span>· {r.shift} shift</span>
      </div>
      <blockquote>{r.summary}</blockquote>
      <div className="row" style={{ fontSize: 12 }}>
        {r.language && r.language !== 'unknown' && r.language !== 'none' && (
          <span className="badge">
            <Icon name="language" size={12} /> {r.language}
          </span>
        )}
        {r.anonymous ? (
          <span className="badge">
            <Icon name="eyeOff" size={12} /> Anonymous
          </span>
        ) : (
          <span className="badge">
            <Icon name="user" size={12} /> Named
          </span>
        )}
        {r.hasPhoto && (
          <span className="badge">
            <Icon name="camera" size={12} /> Photo
          </span>
        )}
        {!r.aiReviewed && (
          <span className="badge rising" title="The AI was unavailable; this report was classified by keywords and needs a human look.">
            Needs review
          </span>
        )}
      </div>
      {showOriginal && (
        <p className="original" dir="auto" lang="">
          {r.originalText}
        </p>
      )}
      <div className="row" style={{ marginTop: 8, fontSize: 13 }}>
        {hasOriginal && (
          <button className="link" onClick={() => setShowOriginal((s) => !s)} aria-expanded={showOriginal}>
            {showOriginal ? 'Hide original' : knownLanguage ? `Show original (${knownLanguage})` : 'Show original'}
          </button>
        )}
        <button className="link row" onClick={() => openIssue(r.issueKey)}>
          {r.issueKey} <Icon name="external" size={12} />
        </button>
      </div>
    </article>
  );
}

export function RiskStory({ clusterId, onBack, isAdmin = false, onOpenSettings }: { clusterId: string; onBack: () => void; isAdmin?: boolean; onOpenSettings?: () => void }) {
  const [story, setStory] = useState<RiskStoryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [ctx, setCtx] = useState<RiskContextView | null>(null);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [assignee, setAssignee] = useState('');

  // Context loads on its own so the story never waits for Teamwork Graph.
  useEffect(() => {
    let live = true;
    setCtx(null);
    setCtxError(null);
    api.riskContext(clusterId).then(
      (c) => {
        if (!live) return;
        setCtx(c);
        if (c.status === 'ok') markTour('context');
        // Suggest whoever fixed this hazard here before.
        const first = c.people.find((p) => p.reason.startsWith('Fixed'));
        if (first) setAssignee(first.accountId);
      },
      (e: Error) => live && setCtxError(e.message),
    );
    return () => {
      live = false;
    };
  }, [clusterId]);

  const load = useCallback(async () => {
    try {
      setStory(await api.riskStory(clusterId));
      setError(null);
      markTour('story');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [clusterId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setNotice(success);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDismiss() {
    if (reason.trim().length < 3) {
      setReasonError('Say why this is not a hazard. It goes into the audit trail.');
      return;
    }
    setDismissing(false);
    await act(() => api.dismiss(clusterId, reason.trim()), 'Marked as not a hazard.');
    setReason('');
  }

  const back = (
    <button className="btn subtle back" onClick={onBack}>
      <Icon name="arrowLeft" /> Back to radar
    </button>
  );

  if (!story) {
    return (
      <div>
        {back}
        {error ? <ErrorBanner message={error} onRetry={load} /> : <div className="stack"><Skeleton height={40} width="60%" /><Skeleton height={80} /><Skeleton height={200} /></div>}
      </div>
    );
  }

  const r = story.risk;
  const open = r.status === 'open';
  const calloutTone = r.status === 'resolved' ? 'ok' : r.status === 'fixing' ? 'info' : r.status === 'dismissed' ? 'info' : r.level === 'high' ? 'danger' : 'warn';

  return (
    <div>
      {back}
      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="banner ok row" role="status">
          <Icon name="check" /> {notice}
        </div>
      )}

      <div className="story-head">
        <div style={{ flex: 1, minWidth: 260 }}>
          <h2>{r.title}</h2>
          <div className="row muted" style={{ marginTop: 6 }}>
            <span>{story.siteName}</span>
            <span>·</span>
            <span>
              First reported {timeAgo(r.firstSeen)}, latest {timeAgo(r.lastSeen)}
            </span>
          </div>
        </div>
        <div className="row">
          {r.status === 'open' && <LevelBadge level={r.level} label={`${r.levelLabel} risk`} />}
          {r.status === 'fixing' && <span className="badge info">Being fixed</span>}
          {r.status === 'resolved' && <span className="badge ok">Fixed</span>}
          {r.status === 'dismissed' && <span className="badge">Not a hazard</span>}
          <span className="badge" aria-label={`Risk score ${r.score} out of 100`}>
            Score {r.score}/100
          </span>
        </div>
      </div>

      <div className={`callout ${calloutTone}`} style={{ marginBottom: 16 }}>
        <Icon name={r.status === 'resolved' ? 'check' : 'alert'} size={20} />
        <div style={{ flex: 1 }}>
          {r.status === 'resolved' && (
            <>
              <b>Fixed{story.closedAt ? ` ${timeAgo(story.closedAt)}` : ''}</b>Everyone who reported it has been thanked.
            </>
          )}
          {r.status === 'dismissed' && (
            <>
              <b>Marked as not a hazard</b>
              {story.dismissReason}
            </>
          )}
          {r.status === 'fixing' && (
            <>
              <b>Fix in progress: {r.fixIssueKey}</b>
              Keep people clear until it's done. This risk closes on its own when the fix task is moved to Done with a photo.
            </>
          )}
          {open && (
            <>
              <b>Recommended now</b>
              {r.recommendation}
            </>
          )}
        </div>
      </div>

      <div className="row no-print" style={{ marginBottom: 20 }}>
        {open && (
          <>
            <button
              className={`btn ${r.level === 'high' ? 'danger' : 'primary'}`}
              disabled={busy}
              onClick={() => act(async () => { await api.startFix(clusterId, assignee || undefined); markTour('fix'); }, 'Fix task created and linked to every report.')}
            >
              {busy ? 'Working…' : 'Close area and create fix task'}
            </button>
            {ctx && ctx.people.length > 0 && (
              <label className="row assign" style={{ gap: 6 }}>
                <span className="subtle" style={{ fontSize: 13 }}>Assign to</span>
                <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assign the fix task to">
                  <option value="">Nobody yet</option>
                  {ctx.people.map((p) => (
                    <option key={p.accountId} value={p.accountId}>
                      {p.name} ({p.reason})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="btn subtle" disabled={busy} onClick={() => setDismissing(true)}>
              Not a hazard
            </button>
          </>
        )}
        {r.status === 'fixing' && r.fixIssueKey && (
          <button className="btn primary" onClick={() => openIssue(r.fixIssueKey!)}>
            Open fix task {r.fixIssueKey} <Icon name="external" size={14} />
          </button>
        )}
        {r.status === 'dismissed' && (
          <button className="btn" disabled={busy} onClick={() => act(() => api.reopen(clusterId), 'Risk reopened.')}>
            Reopen
          </button>
        )}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h2>
          {plural(r.reportCount, 'report')} from {plural(r.reporterCount, 'person', 'people')}, linked by Near-Miss Radar
        </h2>
        <div className="reports">
          {story.reports.map((rep) => (
            <ReportCard key={rep.id} r={rep} />
          ))}
        </div>
      </div>

      {r.fixIssueKey && <FixPhotosCard clusterId={clusterId} status={r.status} />}

      <RiskContextCard ctx={ctx} error={ctxError} isAdmin={isAdmin} onOpenSettings={onOpenSettings} fixed={r.status === 'resolved'} />

      <div className="grid-2">
        <div className="card">
          <h2>Why it's flagged</h2>
          {r.factors.map((f) => (
            <div className="factor" key={f.code}>
              <span>{f.label}</span>
              <span className="score">+{f.points}</span>
            </div>
          ))}
          <div className="factor" style={{ fontWeight: 600 }}>
            <span>Risk score</span>
            <span className="score">{r.score}/100</span>
          </div>
          <p className="subtle" style={{ margin: '10px 0 0', fontSize: 12 }}>
            Fixed rules decide the score and which reports belong together. The AI only translates and classifies
            reports, and is asked only when two reports are a borderline match. A person decides every action.
          </p>
        </div>
        <div className="card">
          <h2>History</h2>
          <ol className="timeline">
            {story.timeline.map((e, i) => (
              <li key={i}>
                <span className="dot" />
                <div>
                  <div>{e.text}</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {dateTime(e.at)}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {dismissing && (
        <Dialog title="Not a hazard?" onClose={() => setDismissing(false)}>
          <p className="subtle" style={{ marginTop: 0 }}>
            Tell the team why. If this hazard gets reported again and becomes high, it reopens automatically.
          </p>
          <label className="field" htmlFor="dismiss-reason">
            Reason
          </label>
          <textarea
            id="dismiss-reason"
            className="input"
            maxLength={500}
            value={reason}
            placeholder="The scaffold was already tagged out and removed this morning."
            onChange={(e) => {
              setReason(e.target.value);
              setReasonError(null);
            }}
            aria-invalid={!!reasonError}
            aria-describedby={reasonError ? 'dismiss-error' : undefined}
          />
          {reasonError && (
            <div id="dismiss-error" className="help" style={{ color: 'var(--c-danger-text)' }}>
              {reasonError}
            </div>
          )}
          <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn subtle" onClick={() => setDismissing(false)}>
              Cancel
            </button>
            <button className="btn primary" onClick={confirmDismiss}>
              Mark as not a hazard
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
