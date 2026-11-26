import { useEffect, useState } from 'react';
import { api } from './api';
import { DEMO_COORDS, PlanCanvas, compressPlan, type PlanMarker } from './SitePlanMap';
import type { Zone } from './types';
import { ErrorBanner, Icon } from './ui';

/** The page shrinks plans to fit; the server allows a little more than this. */
const MAX_PLAN_CHARS = 230_000;

/** Upload the site plan and click to place each zone on it. Positions save with the site. */
export function PlanEditor({
  siteId,
  isDemo,
  zones,
  onPlace,
}: {
  siteId: string;
  isDemo: boolean;
  zones: Zone[];
  onPlace: (index: number, pos: { x: number; y: number } | null) => void;
}) {
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(0);

  useEffect(() => {
    api.sitePlan(siteId).then(
      (r) => setImage(r.image),
      () => undefined,
    );
  }, [siteId]);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const data = await compressPlan(file, MAX_PLAN_CHARS);
      await api.saveSitePlan(siteId, data);
      setImage(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.saveSitePlan(siteId, null);
      setImage(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const named = zones.map((z, i) => ({ z, i })).filter(({ z }) => z.name.trim());
  const posOf = (z: Zone) => z.plan ?? (isDemo && !image ? DEMO_COORDS[z.name] : undefined) ?? null;
  const markers: PlanMarker[] = named
    .map(({ z, i }) => ({ z, i, pos: posOf(z) }))
    .filter((x) => x.pos)
    .map(({ z, i, pos }) => ({ id: String(i), name: z.name, x: pos!.x, y: pos!.y, level: i === placing ? 'rising' : null, count: 0, reports7d: 0 }));
  const current = zones[placing];
  const canPlace = !!image || isDemo;

  return (
    <div className="card">
      <h2>Site plan</h2>
      <p className="subtle" style={{ marginTop: 0 }}>
        Upload a drawing or a photo of the site plan, then place each zone on it. The Radar shows every zone's risk right where it is.
      </p>
      {error && <ErrorBanner message={error} />}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <label className="btn">
          <Icon name="plus" /> {image ? 'Replace plan image' : 'Upload plan image'}
          <input type="file" accept="image/*" className="vh" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
        </label>
        {image && (
          <button className="btn subtle" onClick={remove} disabled={busy}>
            Remove image
          </button>
        )}
        {busy && <span className="muted">Saving…</span>}
      </div>
      {canPlace ? (
        <>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <label htmlFor="place-zone" className="muted">
              Click the plan to place
            </label>
            <select id="place-zone" className="input" style={{ width: 'auto' }} value={placing} onChange={(e) => setPlacing(Number(e.target.value))}>
              {named.map(({ z, i }) => (
                <option key={i} value={i}>
                  {z.name}
                  {posOf(z) ? '' : ' (not placed)'}
                </option>
              ))}
            </select>
            {current?.plan && (
              <button className="link" onClick={() => onPlace(placing, null)}>
                Take it off the plan
              </button>
            )}
          </div>
          <PlanCanvas
            image={image}
            demo={isDemo && !image}
            markers={markers}
            label="Site plan. Click to place the selected zone."
            onPick={(pos) => {
              onPlace(placing, pos);
              // Move on to the next zone that isn't placed yet.
              const next = named.find(({ z, i }) => i !== placing && !posOf(z));
              if (next) setPlacing(next.i);
            }}
          />
          <p className="subtle" style={{ fontSize: 12 }}>Click Save changes below to keep the zone positions.</p>
        </>
      ) : (
        <p className="muted">Upload a plan image to place the zones.</p>
      )}
    </div>
  );
}
