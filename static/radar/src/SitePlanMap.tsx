import type { MouseEvent, ReactNode } from 'react';
import { plural } from './format';
import type { RiskLevel } from './types';

/** Plan canvas size; markers are stored in percent, so any image aspect works. */
export const PLAN_W = 1000;
export const PLAN_H = 625;

export interface PlanMarker {
  id: string;
  name: string;
  x: number;
  y: number;
  level: RiskLevel | null;
  /** Linked reports in open risks (the number on the pin). */
  count: number;
  reports7d: number;
}

/** Where the demo's zones sit on the built-in demo plan (by name, so older demo sites get them too). */
export const DEMO_COORDS: Record<string, { x: number; y: number }> = {
  'Gate 4': { x: 13, y: 80 },
  'Crane area': { x: 47, y: 34 },
  'Floor 3': { x: 76, y: 36 },
  Warehouse: { x: 17, y: 30 },
  Parking: { x: 78, y: 82 },
};

const RING: Record<RiskLevel | 'none', string> = {
  high: 'var(--c-danger-text)',
  rising: 'var(--c-warn-text)',
  watch: 'var(--c-subtle)',
  none: 'var(--c-subtlest)',
};
const FILL: Record<RiskLevel | 'none', string> = {
  high: 'var(--c-danger-bg)',
  rising: 'var(--c-warn-bg)',
  watch: 'var(--c-surface-raised)',
  none: 'var(--c-surface-raised)',
};

/** A drawn construction site for the demo: fence, access road, building, crane, warehouse, car park. */
function DemoPlanArt() {
  const line = 'var(--c-border)';
  const ground = 'var(--c-sunken)';
  const block = 'var(--c-surface-raised)';
  const ink = 'var(--c-subtlest)';
  return (
    <g aria-hidden="true">
      <rect x={0} y={0} width={PLAN_W} height={PLAN_H} fill={ground} />
      {/* site fence */}
      <rect x={24} y={24} width={PLAN_W - 48} height={PLAN_H - 48} rx={14} fill="none" stroke={line} strokeWidth={3} strokeDasharray="10 8" />
      {/* access road from Gate 4 */}
      <path d="M0 520 H 560 Q 600 520 600 480 V 300" fill="none" stroke={block} strokeWidth={46} strokeLinecap="round" />
      <path d="M0 520 H 560 Q 600 520 600 480 V 300" fill="none" stroke={line} strokeWidth={2} strokeDasharray="18 14" />
      {/* warehouse */}
      <rect x={70} y={90} width={230} height={170} rx={6} fill={block} stroke={line} strokeWidth={2} />
      <path d="M70 130 H300 M70 170 H300 M70 210 H300" stroke={line} strokeWidth={1} />
      {/* tower crane with its swing radius */}
      <circle cx={470} cy={212} r={150} fill="none" stroke={line} strokeWidth={1.5} strokeDasharray="4 6" />
      <rect x={455} y={197} width={30} height={30} fill={block} stroke={line} strokeWidth={2} />
      <path d="M470 212 L 640 140 M470 212 L 380 245" stroke={ink} strokeWidth={4} strokeLinecap="round" />
      <text x={470} y={385} fontSize={18} textAnchor="middle" fill={ink}>Tower crane</text>
      {/* building under construction */}
      <rect x={650} y={90} width={270} height={250} rx={6} fill={block} stroke={line} strokeWidth={2} />
      {[0, 1, 2, 3].map((i) => (
        <line key={i} x1={650} x2={920} y1={140 + i * 50} y2={140 + i * 50} stroke={line} strokeWidth={1} />
      ))}
      <path d="M650 90 h270 v250" fill="none" stroke={ink} strokeWidth={2} strokeDasharray="6 6" />
      <text x={785} y={325} fontSize={18} textAnchor="middle" fill={ink}>Tower block</text>
      {/* car park */}
      <rect x={660} y={430} width={270} height={150} rx={6} fill={block} stroke={line} strokeWidth={2} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <line key={i} x1={690 + i * 42} x2={690 + i * 42} y1={430} y2={480} stroke={line} strokeWidth={1.5} />
      ))}
      {/* gate */}
      <rect x={8} y={488} width={34} height={64} rx={4} fill={block} stroke={ink} strokeWidth={2} />
    </g>
  );
}

/**
 * The site plan with a pin per zone, coloured by its most dangerous open risk.
 * With `onPick`, clicking the plan reports a position in percent (used to place zones).
 */
export function PlanCanvas({
  image,
  demo,
  markers,
  onZone,
  onPick,
  label,
  children,
}: {
  image: string | null;
  demo: boolean;
  markers: PlanMarker[];
  onZone?: (zoneId: string) => void;
  onPick?: (pos: { x: number; y: number }) => void;
  label: string;
  children?: ReactNode;
}) {
  function pick(e: MouseEvent<SVGSVGElement>) {
    if (!onPick) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * 100;
    const y = ((e.clientY - box.top) / box.height) * 100;
    onPick({ x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) });
  }
  return (
    <svg
      className={`plan plan-map${onPick ? ' picking' : ''}`}
      viewBox={`0 0 ${PLAN_W} ${PLAN_H}`}
      role="img"
      aria-label={label}
      onClick={pick}
    >
      {image ? <image href={image} x={0} y={0} width={PLAN_W} height={PLAN_H} preserveAspectRatio="xMidYMid slice" /> : demo ? <DemoPlanArt /> : <rect width={PLAN_W} height={PLAN_H} fill="var(--c-sunken)" />}
      {markers.map((m) => {
        const level: RiskLevel | 'none' = m.level ?? 'none';
        const cx = (m.x / 100) * PLAN_W;
        const cy = (m.y / 100) * PLAN_H;
        const r = m.count > 0 ? 22 : 12;
        const nameW = Math.min(200, 16 + m.name.length * 9);
        return (
          <g
            key={m.id}
            className="zone"
            tabIndex={onZone ? 0 : -1}
            role={onZone ? 'button' : undefined}
            aria-label={`${m.name}: ${m.level ? `${m.level} risk` : 'no open risk'}, ${plural(m.reports7d, 'report')} this week`}
            onClick={(e) => {
              if (!onZone) return;
              e.stopPropagation();
              onZone(m.id);
            }}
            onKeyDown={(e) => onZone && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onZone(m.id))}
          >
            {level === 'high' && <circle className="pulse" cx={cx} cy={cy} r={r} fill="none" stroke={RING.high} strokeWidth={3} />}
            <circle cx={cx} cy={cy} r={r} fill={FILL[level]} stroke={RING[level]} strokeWidth={level === 'none' || level === 'watch' ? 2 : 3.5} />
            {m.count > 0 && (
              <text x={cx} y={cy + 6} fontSize={17} fontWeight={700} textAnchor="middle" fill={RING[level]}>
                {m.count}
              </text>
            )}
            <rect x={cx - nameW / 2} y={cy + r + 6} width={nameW} height={26} rx={13} fill="var(--c-surface-raised)" stroke={RING[level]} strokeWidth={1.2} opacity={0.95} />
            <text x={cx} y={cy + r + 24} fontSize={15} fontWeight={600} textAnchor="middle" fill="var(--c-text)">
              {m.name.length > 20 ? `${m.name.slice(0, 19)}…` : m.name}
            </text>
          </g>
        );
      })}
      {children}
    </svg>
  );
}

/** Shrink a photo of a plan so it fits the storage limit, keeping it readable. */
export async function compressPlan(file: File, maxChars: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image couldn't be read. Try a JPEG or PNG."));
      i.src = url;
    });
    for (const max of [1600, 1280, 1024, 800]) {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.8, 0.65, 0.5, 0.4]) {
        const out = c.toDataURL('image/jpeg', q);
        if (out.length <= maxChars) return out;
      }
    }
    throw new Error('That image is too detailed to store. Try a simpler plan or a screenshot.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
