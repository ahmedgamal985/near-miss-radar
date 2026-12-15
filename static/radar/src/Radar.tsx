import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { hours, plural, timeAgo } from './format';
import type { RadarView, RiskCard, RiskLevel } from './types';
import { Empty, ErrorBanner, Icon, LevelBadge, Skeleton } from './ui';
import { DEMO_COORDS, PlanCanvas, type PlanMarker } from './SitePlanMap';
import { TourCard } from './TourCard';

const REFRESH_MS = 30_000;
/** While new reports are being analysed, check more often so their risks appear without a manual refresh. */
const ANALYSING_REFRESH_MS = 5_000;

const FILL: Record<RiskLevel | 'none', string> = {
  high: 'var(--c-danger-bg)',
  rising: 'var(--c-warn-bg)',
  watch: 'var(--c-sunken)',
  none: 'var(--c-sunken)',
};
const STROKE: Record<RiskLevel | 'none', string> = {
  high: 'var(--c-danger-border)',
  rising: 'var(--c-warn-border)',
  watch: 'var(--c-border)',
  none: 'var(--c-border)',
};
const INK: Record<RiskLevel | 'none', string> = {
  high: 'var(--c-danger-text)',
  rising: 'var(--c-warn-text)',
  watch: 'var(--c-subtle)',
  none: 'var(--c-subtlest)',
};

/** Auto-laid-out site plan: zones as tiles, linked reports as dots joined to a hub. */
function SitePlan({ radar, onZone }: { radar: RadarView; onZone: (zoneId: string) => void }) {
  const zones = radar.zones;
  const cols = Math.max(2, Math.ceil(Math.sqrt(zones.length)));
  const rows = Math.max(1, Math.ceil(zones.length / cols));
  const W = 600;
  const gap = 10;
  const tileW = (W - gap * (cols + 1)) / cols;
  const tileH = 120;
  const H = rows * tileH + gap * (rows + 1);

  return (
    <svg className="plan" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Site plan of ${radar.site.name} showing risk by zone`}>
      {zones.map((z, i) => {
        const x = gap + (i % cols) * (tileW + gap);
        const y = gap + Math.floor(i / cols) * (tileH + gap);
        const level: RiskLevel | 'none' = z.level ?? 'none';
        const zoneRisks = radar.risks.filter((r) => r.zoneId === z.id && r.level !== 'watch');
        const dots = Math.min(6, zoneRisks.reduce((s, r) => s + r.reportCount, 0));
        const hx = x + tileW / 2;
        const hy = y + tileH / 2 + 12;
        const points = Array.from({ length: dots }, (_, k) => {
          const a = (Math.PI * 2 * k) / Math.max(dots, 1) - Math.PI / 2;
          return { px: hx + Math.cos(a) * Math.min(tileW / 3, 52), py: hy + Math.sin(a) * 30 };
        });
        return (
          <g
            key={z.id}
            className="zone"
            tabIndex={0}
            role="button"
            aria-label={`${z.name}: ${z.level ? `${z.level} risk` : 'no open risk'}, ${plural(z.reports7d, 'report')} this week`}
            onClick={() => onZone(z.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onZone(z.id))}
          >
            <rect x={x} y={y} width={tileW} height={tileH} rx={10} fill={FILL[level]} stroke={STROKE[level]} strokeWidth={level === 'high' ? 2 : 1} />
            <text x={x + 12} y={y + 22} fontSize={13} fontWeight={600} fill={INK[level]}>
              {z.name.length > 22 ? `${z.name.slice(0, 21)}…` : z.name}
            </text>
            <text x={x + 12} y={y + 40} fontSize={11} fill="var(--c-subtlest)">
              {z.level ? `${z.level[0]!.toUpperCase()}${z.level.slice(1)} · ${plural(z.openRisks, 'risk')}` : `${plural(z.reports7d, 'report')} this week`}
            </text>
            {points.map((p, k) => (
              <line key={`l${k}`} x1={p.px} y1={p.py} x2={hx} y2={hy} stroke={INK[level]} strokeWidth={1.2} strokeDasharray="3 3" opacity={0.8} />
            ))}
            {points.map((p, k) => (
              <circle key={`d${k}`} cx={p.px} cy={p.py} r={4.5} fill={INK[level]} />
            ))}
            {dots > 0 && (
              <>
                {level === 'high' && <circle className="pulse" cx={hx} cy={hy} r={11} fill="none" stroke={INK.high} strokeWidth={2} />}
                <circle cx={hx} cy={hy} r={11} fill="var(--c-surface-raised)" stroke={INK[level]} strokeWidth={2} />
                <text x={hx} y={hy + 4} fontSize={11} fontWeight={700} textAnchor="middle" fill={INK[level]}>
                  {dots}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** The real site plan with a pin per zone, when the site has one (the demo has a drawn plan). */
function PlanView({ radar, image, onZone }: { radar: RadarView; image: string | null; onZone: (zoneId: string) => void }) {
  const markers: PlanMarker[] = [];
  const unplaced: RadarView['zones'] = [];
  for (const z of radar.zones) {
    const pos = z.plan ?? (radar.site.isDemo ? DEMO_COORDS[z.name] : undefined);
    if (!pos) {
      unplaced.push(z);
      continue;
    }
    const count = radar.risks.filter((r) => r.zoneId === z.id && r.level !== 'watch').reduce((n, r) => n + r.reportCount, 0);
    markers.push({ id: z.id, name: z.name, x: pos.x, y: pos.y, level: z.level, count, reports7d: z.reports7d });
  }
  return (
    <>
      <PlanCanvas image={image} demo={radar.site.isDemo && !image} markers={markers} onZone={onZone} label={`Site plan of ${radar.site.name} showing risk by zone`} />
      {unplaced.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>Not on the plan:</span>
          {unplaced.map((z) => (
            <button key={z.id} className={`chip-zone ${z.level ?? 'none'}`} onClick={() => onZone(z.id)}>
              {z.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function usePlanImage(siteId: string): string | null {
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setImage(null);
    api.sitePlan(siteId).then(
      (r) => live && setImage(r.image),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [siteId]);
  return image;
}

function RiskRow({ risk, onOpen }: { risk: RiskCard; onOpen: () => void }) {
  return (
    <button className={`risk ${risk.level}`} onClick={onOpen}>
      <div className="row">
        <span className="risk-title">{risk.title}</span>
        <span className="spacer" />
        <LevelBadge level={risk.level} />
        <span className="score muted" aria-label={`Score ${risk.score} out of 100`}>
          {risk.score}
        </span>
      </div>
      <div className="risk-meta row">
        <span>
          {plural(risk.reportCount, 'report')} · {plural(risk.reporterCount, 'person', 'people')} · {plural(risk.shiftCount, 'shift')}
        </span>
        {risk.languages.length > 1 && (
          <span className="row" title={risk.languages.join(', ')}>
            <Icon name="language" size={14} /> {risk.languages.length} languages
          </span>
        )}
        <span className="spacer" />
        {risk.status === 'fixing' ? (
          <span className="badge info">Fixing {risk.fixIssueKey}</span>
        ) : risk.recurred ? (
          <span className="badge rising">Came back</span>
        ) : (
          <span>{timeAgo(risk.lastSeen)}</span>
        )}
      </div>
    </button>
  );
}

export function Radar({ siteId, onOpenRisk }: { siteId: string; onOpenRisk: (clusterId: string) => void }) {
  const [radar, setRadar] = useState<RadarView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoneFilter, setZoneFilter] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [, setTick] = useState(0);
  const planImage = usePlanImage(siteId);
  // Only the newest request may update the screen (switching sites or slow polls).
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const data = await api.radar(siteId);
      if (mine !== seq.current) return;
      setRadar(data);
      setMissing(data === null);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError((e as Error).message);
    }
  }, [siteId]);

  useEffect(() => {
    setRadar(null);
    setMissing(false);
    setError(null);
    setZoneFilter(null);
    void load();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
      setTick((t) => t + 1);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const analysing = radar?.analysing ?? 0;
  useEffect(() => {
    if (!analysing) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, ANALYSING_REFRESH_MS);
    return () => clearInterval(id);
  }, [analysing, load]);

  if (error && !radar) return <ErrorBanner message={error} onRetry={load} />;
  if (missing) return <Empty icon="alert" title="This site no longer exists">It may have been removed. Pick another site from the list above.</Empty>;
  if (!radar) {
    return (
      <div className="stack" aria-busy="true">
        <div className="kpis">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={64} />)}</div>
        <div className="grid-2">
          <Skeleton height={300} />
          <Skeleton height={300} />
        </div>
      </div>
    );
  }

  const risks = zoneFilter ? radar.risks.filter((r) => r.zoneId === zoneFilter) : radar.risks;
  const zoneName = zoneFilter ? radar.zones.find((z) => z.id === zoneFilter)?.name : null;
  const k = radar.kpis;

  return (
    <div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <TourCard radar={radar} onOpenRisk={onOpenRisk} />
      <div className="kpis">
        <div className="kpi">
          <span>Open high risks</span>
          <b className={k.openHigh ? 'danger' : 'ok'}>{k.openHigh}</b>
        </div>
        <div className="kpi">
          <span>Reports this week</span>
          <b>{k.reports7d}</b>
        </div>
        <div className="kpi">
          <span>Median time to fix</span>
          <b>{hours(k.medianHoursToFix)}</b>
        </div>
        <div className="kpi">
          <span>Hazards fixed (30 days)</span>
          <b className={k.fixed30d ? 'ok' : undefined}>{k.fixed30d}</b>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Site plan</h2>
            <span className="spacer" />
            <span className="muted" style={{ fontSize: 12 }}>
              Updated {timeAgo(radar.generatedAt)}
            </span>
            <button className="icon-btn" onClick={load} aria-label="Refresh">
              <Icon name="refresh" />
            </button>
          </div>
          {planImage || radar.site.isDemo || radar.zones.some((z) => z.plan) ? (
            <PlanView radar={radar} image={planImage} onZone={(z) => setZoneFilter((cur) => (cur === z ? null : z))} />
          ) : (
            <SitePlan radar={radar} onZone={(z) => setZoneFilter((cur) => (cur === z ? null : z))} />
          )}
          <div className="legend">
            <span><i style={{ background: 'var(--c-danger-border)' }} />High</span>
            <span><i style={{ background: 'var(--c-warn-border)' }} />Rising</span>
            <span><i style={{ background: 'var(--c-sunken)', border: '1px solid var(--c-border)' }} />No open risk</span>
            <span>{planImage || radar.site.isDemo || radar.zones.some((z) => z.plan) ? 'Numbers are linked reports' : 'Dots are linked reports'}</span>
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>{zoneName ? `Risks at ${zoneName}` : 'Open risks'}</h2>
            <span className="spacer" />
            {zoneFilter && (
              <button className="link" onClick={() => setZoneFilter(null)}>
                Show all zones
              </button>
            )}
          </div>
          {radar.analysing > 0 && (
            <div className="banner info row" role="status" aria-live="polite">
              <span className="dot-pulse" aria-hidden="true" />
              <span>
                Analysing {plural(radar.analysing, 'new report')}. {risks.length === 0 ? 'Their risks' : 'Any new risks'} appear here within a minute or two.
              </span>
            </div>
          )}
          {risks.length === 0 && radar.analysing > 0 && !zoneFilter ? null : risks.length === 0 ? (
            <Empty icon="check" title={zoneFilter ? 'Nothing open here' : 'No open risks'}>
              {zoneFilter ? 'No linked hazards in this zone right now.' : 'New near-miss reports will show up here as soon as they arrive.'}
            </Empty>
          ) : (
            <div className="stack">
              {risks.map((r) => (
                <RiskRow key={r.id} risk={r} onOpen={() => onOpenRisk(r.id)} />
              ))}
            </div>
          )}
          {!zoneFilter && radar.recentlyFixed.length > 0 && (
            <>
              <h3 className="fixed-head">Fixed in the last 30 days</h3>
              <div className="stack">
                {radar.recentlyFixed.map((r) => (
                  <button key={r.id} className="risk fixed" onClick={() => onOpenRisk(r.id)}>
                    <div className="row">
                      <Icon name="check" size={14} />
                      <span className="risk-title">{r.title}</span>
                      <span className="spacer" />
                      <span className="muted" style={{ fontSize: 12 }}>
                        Fixed {timeAgo(r.closedAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
