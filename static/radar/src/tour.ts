/** The demo tour's progress, kept in this browser only (a convenience, never needed by the app). */
export type TourStep = 'story' | 'context' | 'qr' | 'fix' | 'rovo';
const KEY = 'nmr-tour-v1';

export function tourState(): { done: TourStep[]; hidden: boolean } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { done?: TourStep[]; hidden?: boolean };
    return { done: Array.isArray(raw.done) ? raw.done : [], hidden: !!raw.hidden };
  } catch {
    return { done: [], hidden: false };
  }
}

function save(s: { done: TourStep[]; hidden: boolean }) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the tour just doesn't remember */
  }
}

export function markTour(step: TourStep): void {
  const s = tourState();
  if (!s.done.includes(step)) save({ ...s, done: [...s.done, step] });
}

/**
 * The worker-page step ticks only once a report has really arrived: opening the page saves the
 * site's report count, and the step is done when the Radar shows more reports than that.
 */
const QR_KEY = 'nmr-tour-qr-v1';

export function startQrStep(siteId: string, reportCount: number): void {
  try {
    localStorage.setItem(QR_KEY, JSON.stringify({ siteId, reportCount }));
  } catch {
    /* storage blocked: the step can still be ticked by hand */
  }
}

/** True once the step was started and the site now has a report it didn't have then. */
export function qrStepArrived(siteId: string, reportCount: number): boolean {
  const started = qrStepStarted(siteId);
  return started !== null && reportCount > started;
}

export function qrStepStarted(siteId: string): number | null {
  try {
    const raw = JSON.parse(localStorage.getItem(QR_KEY) ?? 'null') as { siteId?: string; reportCount?: number } | null;
    return raw?.siteId === siteId && typeof raw.reportCount === 'number' ? raw.reportCount : null;
  } catch {
    return null;
  }
}

export function setTourHidden(hidden: boolean): void {
  save({ ...tourState(), hidden });
}
