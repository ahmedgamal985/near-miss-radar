import { useEffect, useState } from 'react';
import { api } from './api';
import type { RequestType, ServiceDesk } from './types';

export interface PickedProject {
  projectKey: string;
  serviceDeskId: string;
  requestTypeId: string;
}

/** Service project + request type picker, shared by settings and the demo loader. */
export function ProjectPicker({
  value,
  onChange,
  idPrefix,
}: {
  value: Partial<PickedProject>;
  onChange: (v: Partial<PickedProject>) => void;
  idPrefix: string;
}) {
  const [desks, setDesks] = useState<ServiceDesk[] | null>(null);
  const [types, setTypes] = useState<RequestType[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.serviceDesks().then(setDesks, (e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    let current = true;
    setTypes(null);
    setError(null);
    if (!value.serviceDeskId) return;
    api.requestTypes(value.serviceDeskId).then(
      (t) => {
        // Ignore answers for a space the user has already switched away from.
        if (!current) return;
        setTypes(t);
        // Pick a sensible default the first time: a hazard-looking type, else the first.
        if (!value.requestTypeId && t.length) {
          const guess = t.find((x) => /hazard|safety|near/i.test(x.name)) ?? t[0]!;
          onChange({ ...value, requestTypeId: guess.id });
        }
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.serviceDeskId]);

  if (error) return <div className="banner error">{error}</div>;

  return (
    <div className="form-grid">
      <div>
        <label className="field" htmlFor={`${idPrefix}-desk`}>
          Service space
        </label>
        <select
          id={`${idPrefix}-desk`}
          className="input"
          value={value.serviceDeskId ?? ''}
          disabled={!desks}
          onChange={(e) => {
            const d = desks?.find((x) => x.id === e.target.value);
            onChange(d ? { projectKey: d.projectKey, serviceDeskId: d.id } : {});
          }}
        >
          <option value="">{desks ? (desks.length ? 'Choose a space' : 'No service spaces found') : 'Loading…'}</option>
          {desks?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.projectName} ({d.projectKey})
            </option>
          ))}
        </select>
        <div className="help">Reports and fix tasks are created here.</div>
      </div>
      <div>
        <label className="field" htmlFor={`${idPrefix}-type`}>
          Request type for reports
        </label>
        <select
          id={`${idPrefix}-type`}
          className="input"
          value={value.requestTypeId ?? ''}
          disabled={!types}
          onChange={(e) => onChange({ ...value, requestTypeId: e.target.value })}
        >
          <option value="">{value.serviceDeskId ? (types ? 'Choose a request type' : 'Loading…') : 'Choose a space first'}</option>
          {types?.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <div className="help">QR reports are filed as this request type.</div>
      </div>
    </div>
  );
}
