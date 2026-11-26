import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { ProjectPicker, type PickedProject } from './ProjectPicker';
import type { Shift, Zone } from './types';
import { Dialog, ErrorBanner, Icon, Skeleton } from './ui';
import { SetupCheck } from './SetupCheck';
import { ProceduresLink } from './ProceduresLink';
import { PlanEditor } from './PlanEditor';

const DEFAULT_SHIFTS: Shift[] = [
  { name: 'Morning', startHour: 6 },
  { name: 'Evening', startHour: 14 },
  { name: 'Night', startHour: 22 },
];

function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'Asia/Dubai', 'Africa/Cairo', 'Asia/Riyadh', 'Europe/London', 'America/New_York'];
  }
}

export function Settings({
  siteId,
  onSaved,
  onShowQr,
  isDemo,
  onRemoved,
}: {
  siteId: string | null;
  onSaved: (id: string) => void;
  onShowQr: (id: string) => void;
  isDemo: boolean;
  onRemoved: () => void;
}) {
  const [removeOpen, setRemoveOpen] = useState(false);
  const [loading, setLoading] = useState(!!siteId);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [name, setName] = useState('');
  const [timeZone, setTimeZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [project, setProject] = useState<Partial<PickedProject>>({});
  // aliasText keeps exactly what the user typed, so commas and spaces never jump around.
  const [zones, setZones] = useState<Array<Zone & { aliasText?: string }>>([{ name: '', aliases: [] }]);
  const [shifts, setShifts] = useState<Shift[]>(DEFAULT_SHIFTS);
  const zonesList = useMemo(timeZones, []);

  useEffect(() => {
    if (!siteId) return;
    api.siteSettings(siteId).then(
      (s) => {
        setName(s.site.name);
        setTimeZone(s.site.timeZone);
        setProject({ projectKey: s.projectKey, serviceDeskId: s.serviceDeskId ?? undefined, requestTypeId: s.requestTypeId ?? undefined });
        setZones(s.site.zones);
        setShifts(s.site.shifts);
        setLoading(false);
      },
      (e: Error) => {
        setError(e.message);
        setLoading(false);
      },
    );
  }, [siteId]);

  async function save() {
    setError(null);
    setSaved(false);
    const cleanZones = zones.filter((z) => z.name.trim());
    if (!name.trim()) return setError('Give the site a name.');
    if (!project.projectKey || !project.serviceDeskId || !project.requestTypeId) return setError('Choose the service space and request type.');
    if (cleanZones.length === 0) return setError('Add at least one zone.');
    setSaving(true);
    try {
      const res = await api.saveSite({
        ...(siteId ? { id: siteId } : {}),
        name: name.trim(),
        timeZone,
        projectKey: project.projectKey,
        serviceDeskId: project.serviceDeskId,
        requestTypeId: project.requestTypeId,
        zones: cleanZones.map((z) => ({ ...(z.id ? { id: z.id } : {}), name: z.name.trim(), aliases: z.aliases.map((a) => a.trim()).filter(Boolean), plan: z.plan ?? null })),
        shifts: shifts.filter((s) => s.name.trim()).map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name.trim(), startHour: s.startHour })),
      });
      setSaved(true);
      onSaved(res.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function rotate() {
    if (!siteId) return;
    setRotateOpen(false);
    try {
      await api.rotateToken(siteId);
      setSaved(false);
      setError(null);
      onShowQr(siteId);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function removeDemo() {
    if (!siteId) return;
    setRemoveOpen(false);
    try {
      await api.removeDemo(siteId);
      onRemoved();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (loading) return <div className="stack"><Skeleton height={36} /><Skeleton height={160} /></div>;

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      {error && <ErrorBanner message={error} />}
      {saved && (
        <div className="banner ok row" role="status">
          <Icon name="check" /> Site saved.
        </div>
      )}

      {siteId && <SetupCheck siteId={siteId} />}
      {siteId && <ProceduresLink siteId={siteId} />}

      <div className="card">
        <h2>{siteId ? 'Site details' : 'Set up a site'}</h2>
        <div className="form-grid" style={{ marginBottom: 16 }}>
          <div>
            <label className="field" htmlFor="site-name">Site name</label>
            <input id="site-name" className="input" value={name} maxLength={120} placeholder="Marina Tower" onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="field" htmlFor="site-tz">Time zone</label>
            <select id="site-tz" className="input" value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
              {zonesList.map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
            <div className="help">Used to work out which shift a report came from.</div>
          </div>
        </div>
        <ProjectPicker idPrefix="settings" value={project} onChange={setProject} />
      </div>

      <div className="card">
        <h2>Zones</h2>
        <p className="subtle" style={{ marginTop: 0 }}>
          Places on site that get their own QR code. Add other names workers use, in any language, so the AI can match reports that mention them.
        </p>
        <div className="editor-row muted" style={{ fontSize: 12, fontWeight: 600 }}>
          <span>Name</span><span>Other names (comma separated)</span><span />
        </div>
        {zones.map((z, i) => (
          <div className="editor-row" key={z.id ?? `new-${i}`}>
            <input className="input" aria-label={`Zone ${i + 1} name`} value={z.name} maxLength={60} placeholder="Gate 4"
              onChange={(e) => setZones(zones.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input className="input" aria-label={`Zone ${i + 1} other names`} value={z.aliasText ?? z.aliases.join(', ')} dir="auto" placeholder="بوابة 4, gate four"
              onChange={(e) => setZones(zones.map((x, j) => (j === i ? { ...x, aliasText: e.target.value, aliases: e.target.value.split(',') } : x)))} />
            <button className="icon-btn" aria-label={`Remove zone ${z.name || i + 1}`} disabled={zones.length === 1}
              onClick={() => setZones(zones.filter((_, j) => j !== i))}>
              <Icon name="trash" />
            </button>
          </div>
        ))}
        <button className="btn subtle" onClick={() => setZones([...zones, { name: '', aliases: [] }])} disabled={zones.length >= 60}>
          <Icon name="plus" /> Add zone
        </button>
      </div>

      {siteId && (
        <PlanEditor siteId={siteId} isDemo={isDemo} zones={zones} onPlace={(i, pos) => setZones(zones.map((x, j) => (j === i ? { ...x, plan: pos } : x)))} />
      )}

      <div className="card">
        <h2>Shifts</h2>
        <p className="subtle" style={{ marginTop: 0 }}>A hazard seen on several shifts is more likely to hurt someone.</p>
        {shifts.map((s, i) => (
          <div className="editor-row" key={s.id ?? `shift-${i}`} style={{ gridTemplateColumns: 'minmax(0,1fr) 140px 32px' }}>
            <input className="input" aria-label={`Shift ${i + 1} name`} value={s.name} maxLength={30}
              onChange={(e) => setShifts(shifts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <select className="input" aria-label={`Shift ${i + 1} start time`} value={s.startHour}
              onChange={(e) => setShifts(shifts.map((x, j) => (j === i ? { ...x, startHour: Number(e.target.value) } : x)))}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>Starts {String(h).padStart(2, '0')}:00</option>)}
            </select>
            <button className="icon-btn" aria-label={`Remove shift ${s.name}`} onClick={() => setShifts(shifts.filter((_, j) => j !== i))}>
              <Icon name="trash" />
            </button>
          </div>
        ))}
        <button className="btn subtle" onClick={() => setShifts([...shifts, { name: '', startHour: 0 }])} disabled={shifts.length >= 6}>
          <Icon name="plus" /> Add shift
        </button>
      </div>

      <div className="row">
        <button className="btn primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : siteId ? 'Save changes' : 'Create site'}</button>
        {siteId && (
          <>
            <button className="btn" onClick={() => onShowQr(siteId)}><Icon name="qr" /> QR posters</button>
            <span className="spacer" />
            {isDemo && <button className="btn subtle" onClick={() => setRemoveOpen(true)}>Remove demo site</button>}
            <button className="btn subtle" onClick={() => setRotateOpen(true)}>Replace QR links</button>
          </>
        )}
      </div>

      {removeOpen && (
        <Dialog title="Remove the demo site?" onClose={() => setRemoveOpen(false)}>
          <p className="subtle" style={{ marginTop: 0 }}>
            This deletes the demo site and its risks from Near-Miss Radar so you can start fresh. The demo requests stay in Jira, marked [Demo], and you can delete them there.
          </p>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <button className="btn subtle" onClick={() => setRemoveOpen(false)}>Cancel</button>
            <button className="btn danger" onClick={removeDemo}>Remove demo site</button>
          </div>
        </Dialog>
      )}
      {rotateOpen && (
        <Dialog title="Replace all QR links?" onClose={() => setRotateOpen(false)}>
          <p className="subtle" style={{ marginTop: 0 }}>
            Every QR poster printed for this site will stop working and you'll need to print new ones. Do this if a link was shared outside the site.
          </p>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <button className="btn subtle" onClick={() => setRotateOpen(false)}>Cancel</button>
            <button className="btn danger" onClick={rotate}>Replace links</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
