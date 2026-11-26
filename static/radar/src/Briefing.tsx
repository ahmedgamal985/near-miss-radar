import { useEffect, useState } from 'react';
import { api } from './api';
import { longDate, timeAgo } from './format';
import type { BriefingView } from './types';
import { Empty, ErrorBanner, Icon, LevelBadge, Skeleton } from './ui';
import { PublishedBanner, PublishReport } from './PublishReport';

export function Briefing({ siteId }: { siteId: string }) {
  const [published, setPublished] = useState<{ url: string; title: string } | null>(null);
  const [brief, setBrief] = useState<BriefingView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let current = true;
    setBrief(null);
    setMissing(false);
    setError(null);
    api.briefing(siteId).then(
      (b) => {
        if (!current) return;
        setBrief(b);
        setMissing(b === null);
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [siteId]);

  if (error) return <ErrorBanner message={error} />;
  if (missing) return <Empty icon="alert" title="This site no longer exists">It may have been removed. Pick another site from the list above.</Empty>;
  if (!brief) return <div className="stack"><Skeleton height={32} width="40%" /><Skeleton height={200} /></div>;

  return (
    <div className="brief">
      <div className="row no-print" style={{ marginBottom: 16 }}>
        <p className="subtle" style={{ margin: 0 }}>Read this at the start of every shift, or print it for the notice board.</p>
        <span className="spacer" />
        <PublishReport siteId={siteId} onPublished={setPublished} />
        <button className="btn primary" onClick={() => window.print()}><Icon name="printer" /> Print</button>
      </div>
      {published && <PublishedBanner page={published} />}
      <div className="card">
        <p className="section-title">Shift safety briefing</p>
        <h2 style={{ fontSize: 22, lineHeight: '28px' }}>{brief.siteName}</h2>
        <p className="muted" style={{ marginTop: -6 }}>{longDate(brief.date)}</p>

        <h3 style={{ fontSize: 16, marginTop: 20 }}>Watch out for today</h3>
        {brief.watchOutFor.length === 0 ? (
          <Empty icon="check" title="No high or rising risks">Keep reporting anything that could hurt someone.</Empty>
        ) : (
          brief.watchOutFor.map((w, i) => (
            <div className="brief-item" key={i}>
              <div><LevelBadge level={w.level} /></div>
              <div>
                <strong>{w.zoneName}</strong>: {w.title.replace(` at ${w.zoneName}`, '')}
                <div className="subtle" style={{ marginTop: 2 }}>{w.action}</div>
              </div>
            </div>
          ))
        )}

        {brief.recentlyFixed.length > 0 && (
          <>
            <h3 style={{ fontSize: 16, marginTop: 24 }}>Fixed this week, thanks to your reports</h3>
            {brief.recentlyFixed.map((f, i) => (
              <div className="brief-item" key={i}>
                <div><span className="badge ok">Fixed</span></div>
                <div>
                  <strong>{f.zoneName}</strong>: {f.title.replace(` at ${f.zoneName}`, '')}
                  <div className="muted" style={{ fontSize: 12 }}>{timeAgo(f.closedAt)}</div>
                </div>
              </div>
            ))}
          </>
        )}
        <p className="muted" style={{ marginTop: 24, fontSize: 12 }}>
          See something dangerous? Scan the QR code at any zone to report it. You don't have to give your name.
        </p>
      </div>
    </div>
  );
}
