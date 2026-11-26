import { router } from '@forge/bridge';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { api } from './api';
import type { QrLinks } from './types';
import { ErrorBanner, Icon, Skeleton } from './ui';

interface Poster {
  name: string;
  url: string;
  image: string;
}

export function QrPosters({ siteId, siteName, onBack }: { siteId: string; siteName: string; onBack: () => void }) {
  const [posters, setPosters] = useState<Poster[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const links: QrLinks = await api.qrCodes(siteId);
        const all = [{ name: 'Whole site', url: links.site }, ...links.zones.map((z) => ({ name: z.name, url: z.url }))];
        const out = await Promise.all(
          all.map(async (p) => ({ ...p, image: await QRCode.toDataURL(p.url, { margin: 1, width: 360, errorCorrectionLevel: 'M' }) })),
        );
        if (alive) setPosters(out);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [siteId]);

  async function copy(p: Poster, input: HTMLInputElement | null) {
    // Jira may block clipboard access inside apps: give up after a moment and
    // select the link so it can be copied by hand.
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500));
    try {
      await Promise.race([navigator.clipboard.writeText(p.url), timeout]);
      setCopied(p.name);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      input?.focus();
      input?.select();
      setCopied(`${p.name}:select`);
    }
  }

  return (
    <div>
      <div className="row no-print" style={{ marginBottom: 16 }}>
        <button className="btn subtle" onClick={onBack}><Icon name="arrowLeft" /> Back</button>
        <span className="spacer" />
        <button className="btn primary" onClick={() => window.print()} disabled={!posters}><Icon name="printer" /> Print posters</button>
      </div>
      <p className="subtle no-print" style={{ marginTop: 0 }}>
        Put each poster where workers can see it. Scanning opens the report page for that zone. Anyone with the link can file a report, so keep posters on site.
      </p>
      {error && <ErrorBanner message={error} />}
      {!posters && !error && <div className="qr-grid">{[0, 1, 2].map((i) => <Skeleton key={i} height={300} />)}</div>}
      {posters && (
        <div className="qr-grid">
          {posters.map((p) => (
            <div className="qr-card" key={p.name}>
              <strong style={{ fontSize: 15 }}>Seen something dangerous?</strong>
              <p>Scan to report. Anonymous. Any language.</p>
              <img src={p.image} alt={`QR code to report a hazard at ${p.name}`} />
              <h3>{p.name}</h3>
              <p>{siteName}</p>
              <div className="no-print" style={{ marginTop: 10 }}>
                <input
                  className="input"
                  readOnly
                  value={p.url}
                  aria-label={`Report link for ${p.name}`}
                  id={`qr-${p.name}`}
                  onFocus={(e) => e.currentTarget.select()}
                  style={{ height: 30, fontSize: 11 }}
                />
                <div className="row" style={{ justifyContent: 'center', marginTop: 6, gap: 14 }}>
                  <button className="link" onClick={() => void router.open(p.url)}>Open page</button>
                  <button className="link" onClick={() => copy(p, document.getElementById(`qr-${p.name}`) as HTMLInputElement | null)}>
                    {copied === p.name ? 'Copied' : copied === `${p.name}:select` ? 'Press Ctrl+C' : 'Copy link'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
