import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Briefing } from './Briefing';
import { Onboarding } from './Onboarding';
import { QrPosters } from './QrPosters';
import { Radar } from './Radar';
import { RiskStory } from './RiskStory';
import { Settings } from './Settings';
import type { Bootstrap } from './types';
import { ErrorBanner, Icon, Skeleton } from './ui';
import { SetupBanner } from './SetupCheck';

type Route =
  | { view: 'radar' }
  | { view: 'story'; clusterId: string }
  | { view: 'briefing' }
  | { view: 'settings'; siteId: string | null }
  | { view: 'qr'; siteId: string }
  | { view: 'onboarding' };

const SITE_KEY = 'nmr-site';
function rememberedSite(): string | null {
  try {
    return localStorage.getItem(SITE_KEY);
  } catch {
    return null;
  }
}

export function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>({ view: 'radar' });

  const load = useCallback(async (prefer?: string, next?: Route) => {
    try {
      // Right after install the app may still be preparing its storage: retry quietly before showing an error.
      let b: Bootstrap | null = null;
      for (let attempt = 0; !b; attempt++) {
        try {
          b = await api.bootstrap();
        } catch (err) {
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
      setBoot(b);
      setError(null);
      const want = prefer ?? siteId ?? rememberedSite();
      const pick = b.sites.find((s) => s.id === want) ?? b.sites[0] ?? null;
      setSiteId(pick?.id ?? null);
      // Never land on an empty screen: no visible site means onboarding.
      if (!pick) setRoute({ view: 'onboarding' });
      else if (next) setRoute(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [siteId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!siteId) return;
    try {
      localStorage.setItem(SITE_KEY, siteId);
    } catch {
      /* storage blocked: fine */
    }
  }, [siteId]);

  const site = boot?.sites.find((s) => s.id === siteId) ?? null;
  const tab = (label: string, view: Route['view'], target: Route) => (
    <button className="tab" aria-current={route.view === view || (view === 'radar' && route.view === 'story') ? 'page' : undefined} onClick={() => setRoute(target)}>
      {label}
    </button>
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><Icon name="radar" size={18} /></div>
          <div>
            <h1>Near-Miss Radar</h1>
            <small>Every serious accident sends warnings first</small>
          </div>
        </div>
        {boot && boot.sites.length > 0 && (
          <>
            <label className="sr-only" htmlFor="site-switch">Site</label>
            <select id="site-switch" className="input" style={{ width: 'auto', minWidth: 200 }} value={siteId ?? ''}
              onChange={(e) => { setSiteId(e.target.value); setRoute({ view: 'radar' }); }}>
              {boot.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {site?.isDemo && <span className="badge info">Demo data</span>}
            <nav className="tabs" aria-label="Sections">
              {tab('Radar', 'radar', { view: 'radar' })}
              {tab('Shift briefing', 'briefing', { view: 'briefing' })}
              {boot.isAdmin && tab('Settings', 'settings', { view: 'settings', siteId })}
            </nav>
          </>
        )}
      </header>

      {error && <ErrorBanner message={error} onRetry={() => load()} />}
      {!boot && !error && <div className="stack"><Skeleton height={64} /><Skeleton height={320} /></div>}

      {boot && site && !site.configured && route.view !== 'settings' && boot.isAdmin && (
        <div className="banner error row">
          <Icon name="alert" /> QR reporting is off for this site until a service space and request type are chosen.
          <span className="spacer" />
          <button className="link" onClick={() => setRoute({ view: 'settings', siteId: site.id })}>Open settings</button>
        </div>
      )}

      {boot && site && site.configured && boot.isAdmin && (route.view === 'radar' || route.view === 'briefing') && (
        <SetupBanner siteId={site.id} onOpen={() => setRoute({ view: 'settings', siteId: site.id })} />
      )}

      {boot && route.view === 'onboarding' && (
        <Onboarding
          isAdmin={boot.isAdmin}
          jsmAvailable={boot.jsmAvailable !== false}
          onDemoLoaded={(id) => void load(id, { view: 'radar' })}
          onSetUp={() => setRoute({ view: 'settings', siteId: null })}
        />
      )}
      {boot && siteId && route.view === 'radar' && <Radar siteId={siteId} onOpenRisk={(id) => setRoute({ view: 'story', clusterId: id })} />}
      {boot && route.view === 'story' && <RiskStory clusterId={route.clusterId} onBack={() => setRoute({ view: 'radar' })} isAdmin={boot.isAdmin} onOpenSettings={siteId ? () => setRoute({ view: 'settings', siteId }) : undefined} />}
      {boot && siteId && route.view === 'briefing' && <Briefing siteId={siteId} />}
      {boot && route.view === 'settings' && (
        <Settings
          key={route.siteId ?? 'new'}
          siteId={route.siteId}
          onSaved={(id) => { void load(id); if (!route.siteId) setRoute({ view: 'settings', siteId: id }); }}
          onShowQr={(id) => setRoute({ view: 'qr', siteId: id })}
          isDemo={!!boot.sites.find((s) => s.id === route.siteId)?.isDemo}
          onRemoved={() => void load(undefined, { view: 'radar' })}
        />
      )}
      {boot && route.view === 'qr' && (
        <QrPosters siteId={route.siteId} siteName={boot.sites.find((s) => s.id === route.siteId)?.name ?? ''} onBack={() => setRoute({ view: 'settings', siteId: route.siteId })} />
      )}
    </div>
  );
}
