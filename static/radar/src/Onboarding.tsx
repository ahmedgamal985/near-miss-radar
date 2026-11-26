import { useState } from 'react';
import { api, openExternal } from './api';
import { ProjectPicker, type PickedProject } from './ProjectPicker';
import { Empty, ErrorBanner, Icon } from './ui';

export function Onboarding({ isAdmin, jsmAvailable = true, onDemoLoaded, onSetUp }: { isAdmin: boolean; jsmAvailable?: boolean; onDemoLoaded: (siteId: string) => void; onSetUp: () => void }) {
  const [project, setProject] = useState<Partial<PickedProject>>({});
  const [busy, setBusy] = useState(false);
  const [quick, setQuick] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isAdmin) {
    return (
      <Empty icon="shield" title="Near-Miss Radar isn't set up yet">
        Ask a Jira admin to set up your first site. Then you'll see every linked hazard here.
      </Empty>
    );
  }

  async function loadDemo() {
    if (!project.projectKey || !project.serviceDeskId || !project.requestTypeId) {
      setError('Choose the service space and request type first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.loadDemo({ projectKey: project.projectKey, serviceDeskId: project.serviceDeskId, requestTypeId: project.requestTypeId });
      onDemoLoaded(res.siteId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  /** One click: create the space, request type and resolution, then load the demo into them. */
  async function setUpForMe() {
    setQuickError(null);
    setQuick('Creating the service space…');
    try {
      const target = await api.quickSetup();
      setQuick('Filing demo reports…');
      const res = await api.loadDemo({ projectKey: target.projectKey, serviceDeskId: target.serviceDeskId, requestTypeId: target.requestTypeId });
      onDemoLoaded(res.siteId);
    } catch (e) {
      setQuickError((e as Error).message);
      setQuick(null);
    }
  }

  const working = busy || quick !== null;

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div>
        <h2 style={{ fontSize: 22, margin: '8px 0 4px' }}>Every serious accident sends warnings first.</h2>
        <p className="subtle" style={{ marginTop: 0 }}>
          Near-Miss Radar links scattered near-miss reports, across languages, shifts and people, into one risk story, so someone acts before anyone gets hurt.
        </p>
      </div>
      {error && <ErrorBanner message={error} />}
      {!jsmAvailable && (
        <div className="callout warn" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <b>Add Jira Service Management first (the free plan is enough)</b>
            Workers' reports arrive as service requests, so Near-Miss Radar needs Jira Service Management on this site. Add it
            in Atlassian Administration (Apps, then Add app, then Jira Service Management Free), then reload this page and click Set up for me.
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" onClick={() => openExternal('https://admin.atlassian.com/')}>
                Open Atlassian Administration <Icon name="external" size={14} />
              </button>
              <button className="btn subtle" onClick={() => window.location.reload()}>
                <Icon name="refresh" size={14} /> I added it, check again
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="card">
        <h2 className="row"><Icon name="sparkles" /> Quick start (recommended)</h2>
        <p className="subtle" style={{ marginTop: 0 }}>
          One click creates everything Near-Miss Radar needs, then loads a week of demo reports from a construction site, in four languages:
          a service space called "Site Safety", a "Report a hazard" request type, and a "Done" resolution if your site has none.
          Nothing you already have is changed.
        </p>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" onClick={() => void setUpForMe()} disabled={working || !jsmAvailable}>{quick ?? 'Set up for me'}</button>
          <span className="help">Takes about a minute, including the AI analysis.</span>
        </div>
        {quickError && <div style={{ marginTop: 12 }}><ErrorBanner message={quickError} /></div>}
      </div>
      <div className="card">
        <h2 className="row"><Icon name="radar" /> Use a service space you already have</h2>
        <p className="subtle" style={{ marginTop: 0 }}>
          Files the same eight demo reports as real requests in the space you pick. It needs the Task work type and a "Done" resolution.
        </p>
        <ProjectPicker idPrefix="demo" value={project} onChange={setProject} />
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn" onClick={loadDemo} disabled={working}>{busy ? 'Filing demo reports…' : 'Load demo site'}</button>
          <span className="help">Use a test space: demo requests are marked [Demo].</span>
        </div>
      </div>
      <div className="card">
        <h2 className="row"><Icon name="settings" /> Set up your own site</h2>
        <p className="subtle" style={{ marginTop: 0 }}>Name your site, add its zones and shifts, then print a QR poster for each zone.</p>
        <button className="btn" onClick={onSetUp}>Set up a site</button>
      </div>
    </div>
  );
}
