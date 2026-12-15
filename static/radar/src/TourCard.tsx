import { router } from '@forge/bridge';
import { useEffect, useState } from 'react';
import { api } from './api';
import { setTourHidden, tourState, markTour, qrStepArrived, qrStepStarted, startQrStep, type TourStep } from './tour';
import type { RadarView } from './types';
import { Icon } from './ui';

interface Step {
  id: TourStep;
  title: string;
  text: string;
  action?: { label: string; run: () => void | Promise<void> };
}

/** "Try it in two minutes": the demo's best moments, ticked off as you do them. */
export function TourCard({ radar, onOpenRisk }: { radar: RadarView; onOpenRisk: (clusterId: string) => void }) {
  const [state, setState] = useState(tourState);
  const [error, setError] = useState<string | null>(null);
  const reportCount = radar.kpis.reports7d;
  const siteId = radar.site.id;
  // The Radar refreshes on its own; the worker-page step ticks when the new report shows up.
  useEffect(() => {
    if (!tourState().done.includes('qr') && qrStepArrived(siteId, reportCount)) {
      markTour('qr');
      setState(tourState());
    }
  }, [siteId, reportCount]);
  if (!radar.site.isDemo || state.hidden) return null;
  const qrWaiting = qrStepStarted(siteId) !== null && !state.done.includes('qr');

  const gate = radar.risks.find((r) => r.zoneName === 'Gate 4') ?? radar.risks[0];
  const refresh = () => setState(tourState());
  const steps: Step[] = [
    {
      id: 'story',
      title: 'Open the Gate 4 scaffold risk',
      text: 'Three warnings from three people, on three shifts, in three languages, linked into one story with a score you can explain.',
      action: gate ? { label: 'Open it', run: () => onOpenRisk(gate.id) } : undefined,
    },
    {
      id: 'context',
      title: 'See what Teamwork Graph knows',
      text: 'In that story: "Fixed here before" (the hazard came back after a fix), the related work and the person to involve.',
    },
    {
      id: 'qr',
      title: 'Report a hazard like a worker',
      text: qrWaiting
        ? 'Send a report from the worker page. This step ticks itself once your report arrives here.'
        : "The QR page opens in the phone's language (try Arabic, Hindi or Tagalog from the menu). Your report joins the story within seconds.",
      action: {
        label: qrWaiting ? 'Open the worker page again' : 'Open the worker page',
        run: async () => {
          try {
            const links = await api.qrCodes(radar.site.id);
            const zone = links.zones.find((z) => z.name === 'Gate 4') ?? links.zones[0];
            // Keep the first baseline if the page is opened twice: a report sent in between still counts.
            if (qrStepStarted(siteId) === null) startQrStep(siteId, reportCount);
            refresh();
            void router.open(zone ? zone.url : links.site);
          } catch (e) {
            setError((e as Error).message);
          }
        },
      },
    },
    {
      id: 'fix',
      title: 'Close the area and create the fix task',
      text: 'Attach a photo to the task and move it to Done: the risk resolves, the story shows before and after, and the worker is thanked.',
    },
    {
      id: 'rovo',
      title: 'Ask the Safety Radar agent in Rovo',
      text: 'Open Rovo chat (top right in Jira), pick Safety Radar and ask: "Who should fix the Gate 4 scaffold, and which procedure applies?" No Rovo on your site? Skip this one.',
      action: { label: 'Mark as done', run: () => (markTour('rovo'), refresh()) },
    },
  ];
  const done = steps.filter((s) => state.done.includes(s.id)).length;
  // The next thing to do gets the blue button; the other actions are plain buttons.
  const nextId = steps.find((s) => s.action && !state.done.includes(s.id))?.id;

  return (
    <div className="card tour" style={{ marginBottom: 20 }}>
      <div className="row" style={{ marginBottom: 6 }}>
        <Icon name="sparkles" />
        <h2 style={{ margin: 0 }}>Try Near-Miss Radar in two minutes</h2>
        <span className="spacer" />
        <span className="muted" style={{ fontSize: 12 }}>
          {done} of {steps.length} done
        </span>
        <button className="link" onClick={() => (setTourHidden(true), refresh())}>
          Hide
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
      <ol className="tour-steps">
        {steps.map((s) => {
          const ok = state.done.includes(s.id);
          return (
            <li key={s.id} className={ok ? 'done' : ''}>
              <span className="tour-dot" aria-hidden="true">
                {ok ? <Icon name="check" size={12} /> : null}
              </span>
              <div className="tour-body">
                <b>{s.title}</b>
                <span className="muted">{s.text}</span>
              </div>
              {s.action && !ok && (
                <button className={s.id === nextId ? 'btn primary' : 'btn'} onClick={() => void s.action!.run()}>
                  {s.action.label}
                  <Icon name="arrowRight" size={14} />
                </button>
              )}
              <span className="vh">{ok ? 'Done' : 'Not done yet'}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
