/**
 * "Set up for me": everything a new site needs before the first report, in one
 * click, as the Jira admin who clicks it (never as the app):
 *   1. a "Done" resolution, if the site has none (new sites often don't),
 *   2. a service space "Site Safety" with a free key,
 *   3. the Task work type in it (fix tasks are Tasks),
 *   4. a "Report a hazard" request type for QR reports.
 * Each step reuses what already exists, so running it twice is harmless.
 */

export interface QuickSetupPort {
  myAccountId(): Promise<string>;
  listResolutions(): Promise<string[]>;
  createResolution(name: string, description: string): Promise<void>;
  projectExists(key: string): Promise<boolean>;
  listServiceDesks(): Promise<Array<{ id: string; projectKey: string; projectName: string }>>;
  projectInfo(key: string): Promise<{ id: string; description: string }>;
  /** Throws NameTakenError / KeyTakenError when the name or key is already in use. */
  createServiceProject(input: { key: string; name: string; leadAccountId: string; description: string }): Promise<{ id: string; key: string }>;
  findServiceDesk(projectKey: string): Promise<{ id: string } | null>;
  projectIssueTypes(projectKey: string): Promise<Array<{ id: string; name: string; subtask: boolean }>>;
  /** Adds an existing work type to the project's work type scheme. */
  addIssueTypeToProject(projectId: string, typeName: string): Promise<void>;
  listRequestTypes(serviceDeskId: string): Promise<Array<{ id: string; name: string; issueTypeId: string }>>;
  createRequestType(serviceDeskId: string, input: { issueTypeId: string; name: string; description: string; helpText: string }): Promise<{ id: string }>;
  /** Adds the app's own account as a customer, so QR reports (filed as the app) are accepted. */
  allowAppToFileRequests?(serviceDeskId: string): Promise<void>;
}

/** Forge asks the user to allow access only if this error reaches the platform uncaught. */
export function needsConsent(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: unknown }).name === 'NEEDS_AUTHENTICATION_ERR';
}

export class NameTakenError extends Error {
  override name = 'NameTakenError';
}

/** The key is in use by a project the admin can't see (so projectExists said no). */
export class KeyTakenError extends Error {
  override name = 'KeyTakenError';
}

export class QuickSetupError extends Error {
  override name = 'QuickSetupError';
  /** The underlying Jira error, for the logs only. */
  detail?: string;
}

export interface QuickSetupResult {
  projectKey: string;
  serviceDeskId: string;
  requestTypeId: string;
  /** Plain-language list of what was created, for the success message. */
  created: string[];
}

export const SPACE_NAME = 'Site Safety';
export const REQUEST_TYPE_NAME = 'Report a hazard';
/** Also how a later run recognises a space this feature made (and reuses it). */
export const SPACE_DESCRIPTION = 'Near-miss and hazard reports from the Near-Miss Radar QR posters, and the fix tasks that follow them.';
const KEY_CANDIDATES = ['SAFE', 'SAFETY', 'NMR', 'NEARMISS', 'NMR2', 'NMR3', 'NMR4', 'NMR5', 'NMR6', 'NMR7'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function quickSetup(port: QuickSetupPort, opts: { wait?: (ms: number) => Promise<void> } = {}): Promise<QuickSetupResult> {
  const wait = opts.wait ?? sleep;
  const created: string[] = [];

  // 1. A "Done" resolution, so fix tasks (and anything else) can be closed.
  const resolutions = await port.listResolutions();
  if (!resolutions.some((r) => r.trim().toLowerCase() === 'done')) {
    await port.createResolution('Done', 'Work on this item is complete.');
    created.push('the "Done" resolution');
  }

  // 2. A service space: reuse one an earlier run made, else create one with a free key and name.
  const lead = await port.myAccountId();
  let project: { id: string; key: string } | null = null;
  let reused = false;
  for (const d of await port.listServiceDesks()) {
    if (!/^Site Safety( \d+)?$/.test(d.projectName)) continue;
    const info = await port.projectInfo(d.projectKey).catch(() => null);
    if (info?.description.trim() === SPACE_DESCRIPTION) {
      project = { id: info.id, key: d.projectKey };
      reused = true;
      break;
    }
  }
  let nameIndex = 1;
  for (const key of reused ? [] : KEY_CANDIDATES) {
    if (await port.projectExists(key)) continue;
    // A name can be taken even when the key is free: try "Site Safety 2", "Site Safety 3"...
    while (!project && nameIndex <= KEY_CANDIDATES.length) {
      const name = nameIndex === 1 ? SPACE_NAME : `${SPACE_NAME} ${nameIndex}`;
      try {
        project = await port.createServiceProject({
          key,
          name,
          leadAccountId: lead,
          description: SPACE_DESCRIPTION,
        });
      } catch (err) {
        if (err instanceof KeyTakenError) break;
        if (!(err instanceof NameTakenError)) throw err;
        nameIndex++;
      }
    }
    if (project) break;
  }
  if (!project) throw new QuickSetupError('Every suggested space key is taken. Create a service space yourself, then choose it below.');
  if (!reused) created.push(`the service space ${project.key}`);

  // The service desk is created a moment after the project.
  let desk: { id: string } | null = null;
  for (let i = 0; i < 10 && !desk; i++) {
    desk = await port.findServiceDesk(project.key);
    if (!desk) await wait(1500);
  }
  if (!desk) throw new QuickSetupError(`The space ${project.key} was created but isn't ready yet. Wait a minute, then choose it below.`);

  // 3. The Task work type (fix tasks are created as Tasks).
  const types = await port.projectIssueTypes(project.key);
  if (!types.some((t) => !t.subtask && t.name.toLowerCase() === 'task')) {
    try {
      await port.addIssueTypeToProject(project.id, 'Task');
      created.push('the Task work type');
    } catch {
      // The setup check shows this with a link to fix it; the rest still works.
    }
  }

  // 4. Our own request type for QR reports. Template request types often have extra
  //    required fields (a QR report can't fill them), so only ours is reused.
  const requestTypes = await port.listRequestTypes(desk.id);
  let requestType = requestTypes.find((t) => t.name.trim().toLowerCase() === REQUEST_TYPE_NAME.toLowerCase());
  if (!requestType) {
    const base = requestTypes[0];
    if (!base) throw new QuickSetupError(`The space ${project.key} has no request types yet. Add one, then choose it below.`);
    try {
      const made = await port.createRequestType(desk.id, {
        issueTypeId: base.issueTypeId,
        name: REQUEST_TYPE_NAME,
        description: 'A hazard or near miss reported from a Near-Miss Radar QR poster.',
        helpText: 'What did you see, where, and what could have happened?',
      });
      requestType = { id: made.id, name: REQUEST_TYPE_NAME, issueTypeId: base.issueTypeId };
      created.push(`the "${REQUEST_TYPE_NAME}" request type`);
    } catch (err) {
      const e = new QuickSetupError(`The space ${project.key} is ready, but the "${REQUEST_TYPE_NAME}" request type couldn't be added. Choose ${project.key} and a request type below.`);
      e.detail = err instanceof Error ? err.message : String(err);
      throw e;
    }
  }

  // 5. QR reports are filed as the app: new service spaces only accept requests from listed customers.
  if (port.allowAppToFileRequests) {
    try {
      await port.allowAppToFileRequests(desk.id);
    } catch (err) {
      if (needsConsent(err)) throw err;
      const e = new QuickSetupError(`The space ${project.key} is ready, but Near-Miss Radar couldn't be added as a customer, so it can't file reports there yet. Try again.`);
      e.detail = err instanceof Error ? err.message : String(err);
      throw e;
    }
  }

  return { projectKey: project.key, serviceDeskId: desk.id, requestTypeId: requestType.id, created };
}
