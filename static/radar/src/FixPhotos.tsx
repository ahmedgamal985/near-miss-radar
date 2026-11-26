import { useEffect, useState } from 'react';
import { api } from './api';
import type { FixPhotos as Photos, IssuePhoto } from './types';

function Side({ label, photo, empty }: { label: string; photo: IssuePhoto | null; empty: string }) {
  return (
    <figure className="photo-side">
      <figcaption>{label}</figcaption>
      {photo ? (
        <>
          <img src={photo.dataUrl} alt={`${label}: ${photo.filename}`} />
          <span className="muted" style={{ fontSize: 12 }}>
            {photo.issueKey} · {new Date(photo.created).toLocaleDateString()}
          </span>
        </>
      ) : (
        <div className="photo-empty">{empty}</div>
      )}
    </figure>
  );
}

/** Before and after: the hazard as reported, next to the photo that proves the fix. */
export function FixPhotosCard({ clusterId, status }: { clusterId: string; status: string }) {
  const [photos, setPhotos] = useState<Photos | null>(null);
  useEffect(() => {
    let live = true;
    api.fixPhotos(clusterId).then(
      (p) => live && setPhotos(p),
      () => live && setPhotos({ before: null, after: null }),
    );
    return () => {
      live = false;
    };
  }, [clusterId, status]);
  if (!photos) return null;
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h2>Before and after the fix</h2>
      <div className="photo-pair">
        <Side label="As reported" photo={photos.before} empty="Reported without a photo." />
        <Side
          label="After the fix"
          photo={photos.after}
          empty={status === 'resolved' ? 'No photo found on the fix task.' : 'No photo of the fix yet. The risk stays open until one is attached to the fix task.'}
        />
      </div>
    </div>
  );
}
