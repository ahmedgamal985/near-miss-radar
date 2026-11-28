import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { handleIntake, publicStatusFor, type IntakeDeps, type IntakeJiraPort } from '../src/backend/intake/handler';
import { esc, scriptJson } from '../src/backend/intake/page';

describe('scriptJson', () => {
  it('cannot be used to break out of a script tag', () => {
    const out = scriptJson({ site: '</script><script>alert(1)</script>' });
    expect(out).not.toContain('<');
    expect(out).toContain('\\u003c/script>');
    expect(JSON.parse(out).site).toBe('</script><script>alert(1)</script>');
  });
});
import { MAX_PHOTO_BYTES, TRACKING_CODE, newIntakeToken, newTrackingCode, photoMatchesType, reporterKey, tokenMatches, cleanName } from '../src/backend/intake/submission';
import type { IntakeProperty } from '../src/backend/jira/port';
import { SITE } from './fixtures';

const TOKEN = 'A'.repeat(32);
const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('fake-jpeg-body')]);
const TINY_JPEG = 'data:image/jpeg;base64,' + JPEG_BYTES.toString('base64');

class FakeIntakeJira implements IntakeJiraPort {
  requests: Array<{ summary: string; description: string; serviceDeskId: string; requestTypeId: string }> = [];
  properties = new Map<string, IntakeProperty>();
  files: Array<{ key: string; filename: string; size: number }> = [];
  failAttach = false;
  async createRequest(i: { serviceDeskId: string; requestTypeId: string; summary: string; description: string }) {
    this.requests.push(i);
    const n = 200 + this.requests.length;
    return { id: String(n), key: `SAFE-${n}` };
  }
  descriptions = new Map<string, string>();
  async setIntakeProperty(key: string, value: IntakeProperty) {
    this.properties.set(key, value);
  }
  async setDescription(key: string, text: string) {
    this.descriptions.set(key, text);
  }
  async attachFile(key: string, f: { bytes: Buffer; filename: string }) {
    if (this.failAttach) throw new Error('attachment API down');
    this.files.push({ key, filename: f.filename, size: f.bytes.length });
  }
}

let repo: MemoryRepo;
let jira: FakeIntakeJira;
let queued: Array<[string, string]>;
let allowed: boolean;
let deps: IntakeDeps;

const get = (query: Record<string, string>) =>
  handleIntake(deps, { method: 'GET', queryParameters: Object.fromEntries(Object.entries(query).map(([k, v]) => [k, [v]])) });
const post = (body: unknown) => handleIntake(deps, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
const valid = (o: Record<string, unknown> = {}) => ({ site: SITE.id, t: TOKEN, zone: 'gate-4', hazard: 'fall', text: 'السقالة بتتهز', device: 'device-abcdefghijkl', ...o });

beforeEach(async () => {
  repo = new MemoryRepo();
  jira = new FakeIntakeJira();
  queued = [];
  allowed = true;
  await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: TOKEN, serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  deps = {
    repo,
    jira,
    enqueue: async (id, site) => void queued.push([id, site]),
    allow: async () => allowed,
    now: () => new Date('2026-11-21T08:00:00Z'),
  };
});

describe('submission helpers', () => {
  it('makes readable tracking codes and strong tokens', () => {
    for (let i = 0; i < 200; i++) expect(newTrackingCode()).toMatch(TRACKING_CODE);
    expect(newIntakeToken()).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(new Set(Array.from({ length: 50 }, newIntakeToken)).size).toBe(50);
  });
  it('compares tokens safely, including different lengths', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches('short', TOKEN)).toBe(false);
    expect(tokenMatches('B'.repeat(32), TOKEN)).toBe(false);
  });
  it('hashes the device id per site so it cannot be linked across sites', () => {
    expect(reporterKey(null, TOKEN)).toBeNull();
    expect(reporterKey('dev-1234567890123456', TOKEN)).toBe(reporterKey('dev-1234567890123456', TOKEN));
    expect(reporterKey('dev-1234567890123456', TOKEN)).not.toBe(reporterKey('dev-1234567890123456', 'C'.repeat(32)));
    expect(reporterKey('dev-1234567890123456', TOKEN)).not.toContain('dev-');
  });
});

describe('markup and photo helpers', () => {
  it('checks image magic bytes against the claimed type', () => {
    expect(photoMatchesType(JPEG_BYTES, 'image/jpeg')).toBe(true);
    expect(photoMatchesType(JPEG_BYTES, 'image/png')).toBe(false);
    expect(photoMatchesType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png')).toBe(true);
    expect(photoMatchesType(Buffer.from('RIFF0000WEBPVP8 '), 'image/webp')).toBe(true);
    expect(photoMatchesType(Buffer.from('GIF89a'), 'image/gif')).toBe(false);
  });
  it('keeps names to letters and simple punctuation, so no URL or markup survives', () => {
    expect(cleanName("  Rami O'Neil-Saad ")).toBe("Rami O'Neil-Saad");
    expect(cleanName('رامي')).toBe('رامي');
    expect(cleanName('https://evil.example/login')).toBe('httpsevil.examplelogin');
    expect(cleanName('[boss|https://x] {noformat}')).toBe('bosshttpsx noformat');
  });
});

describe('GET', () => {
  it('serves the report page with the scanned zone pre-selected and strict security headers', async () => {
    const res = await get({ site: SITE.id, t: TOKEN, zone: 'gate-4' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<option value="gate-4" selected>');
    expect(res.headers['Content-Security-Policy']![0]).toContain("frame-ancestors 'none'");
    expect(res.headers['Referrer-Policy']).toEqual(['no-referrer']);
    expect(res.headers['Cache-Control']).toEqual(['no-store']);
  });
  it('gives the same 404 for an unknown site and a wrong token', async () => {
    const a = await get({ site: 'nope', t: TOKEN });
    const b = await get({ site: SITE.id, t: 'B'.repeat(32) });
    expect(a.statusCode).toBe(404);
    expect(b.statusCode).toBe(404);
    expect(a.body).toBe(b.body);
  });
  it('ignores an unknown zone instead of failing', async () => {
    const res = await get({ site: SITE.id, t: TOKEN, zone: 'zzz' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(' selected>');
  });
  it('escapes site and zone names to prevent injected HTML', async () => {
    await repo.saveSite({
      site: { ...SITE, name: '<script>alert(1)</script>', zones: [{ id: 'x', name: '"><img src=x onerror=alert(1)>', aliases: [] }] },
      projectKey: 'SAFE',
      intakeToken: TOKEN,
      serviceDeskId: '1',
      requestTypeId: '10',
      isDemo: false,
    });
    const res = await get({ site: SITE.id, t: TOKEN });
    expect(res.body).not.toContain('<script>alert(1)</script>');
    expect(res.body).not.toContain('<img src=x');
    expect(res.body).toContain(esc('<script>alert(1)</script>'));
  });
});

describe('POST', () => {
  it('creates the JSM request, stores the intake property, saves a pending record and queues analysis', async () => {
    const res = await post(valid({ photo: TINY_JPEG }));
    expect(res.statusCode).toBe(201);
    const { trackingCode } = JSON.parse(res.body);
    expect(trackingCode).toMatch(TRACKING_CODE);

    expect(jira.requests[0]).toMatchObject({ serviceDeskId: '1', requestTypeId: '10', summary: 'Fall from height at Gate 4: السقالة بتتهز' });
    expect(jira.requests[0]!.description).not.toContain('السقالة'); // worker text never goes in as wiki markup
    const full = jira.descriptions.get('SAFE-201')!;
    expect(full).toContain('السقالة بتتهز');
    expect(full).toContain('Reported anonymously');
    expect(full).toContain(trackingCode);
    expect(jira.files).toEqual([{ key: 'SAFE-201', filename: 'hazard-photo.jpg', size: JPEG_BYTES.length }]);

    // The Jira copy carries nothing that could identify an anonymous reporter.
    expect(jira.properties.get('SAFE-201')).toEqual({ siteId: SITE.id, zoneId: 'gate-4', hazardHint: 'fall', trackingCode, channel: 'qr' });
    const saved = (await repo.getReportByTrackingCode(trackingCode))!;
    expect(saved.report.reporterRef).toBe(`qr:${reporterKey('device-abcdefghijkl', TOKEN)}`);
    expect(saved.report.hasPhoto).toBe(true);

    const rec = (await repo.getReportByTrackingCode(trackingCode))!;
    expect(rec.status).toBe('pending');
    expect(queued).toEqual([['201', SITE.id]]);
  });

  it('includes the name only when the worker chose not to be anonymous', async () => {
    await post(valid({ anonymous: false, name: 'Rami' }));
    expect(jira.descriptions.get('SAFE-201')).toContain('by Rami');
    expect((await repo.getReport('201'))!.report.anonymous).toBe(false);
    await post(valid({ anonymous: true, name: 'Should Not Appear', device: 'device-zzzzzzzzzzzz' }));
    expect(jira.descriptions.get('SAFE-202')).not.toContain('Should Not Appear');
  });

  it('still files the report when the photo upload fails', async () => {
    jira.failAttach = true;
    const res = await post(valid({ photo: TINY_JPEG }));
    expect(res.statusCode).toBe(201);
    expect((await repo.getReport('201'))!.report.hasPhoto).toBe(false);
  });

  it.each([
    ['empty report', valid({ text: '  ', hazard: null }), 400, 'Add a few words'],
    ['honeypot filled', valid({ website: 'spam.example' }), 400, 'Invalid submission'],
    ['unknown hazard type', valid({ hazard: 'aliens' }), 400, 'Invalid submission'],
    ['non-image photo', valid({ photo: 'data:text/html;base64,PGh0bWw+' }), 400, 'JPEG, PNG or WebP'],
    ['wrong token', valid({ t: 'B'.repeat(32) }), 404, 'not valid'],
    ['missing device id', valid({ device: undefined }), 400, 'Invalid submission'],
    ['photo bytes that are not an image', valid({ photo: 'data:image/jpeg;base64,' + Buffer.from('<html>evil</html>').toString('base64') }), 400, 'JPEG, PNG or WebP'],
  ])('rejects %s', async (_name, body, status, message) => {
    const res = await post(body);
    expect(res.statusCode).toBe(status);
    expect(JSON.parse(res.body).error).toContain(message);
    expect(jira.requests).toHaveLength(0);
  });

  it('rejects photos over the size limit and malformed JSON', async () => {
    const big = 'data:image/jpeg;base64,' + 'A'.repeat(Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 8);
    expect((await post(valid({ photo: big }))).statusCode).toBe(400);
    expect((await post('{not json')).statusCode).toBe(400);
  });

  it('explains when the site is not set up yet, and when rate limited', async () => {
    allowed = false;
    expect((await post(valid())).statusCode).toBe(429);
    allowed = true;
    await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: TOKEN, serviceDeskId: null, requestTypeId: null, isDemo: false });
    const res = await post(valid());
    expect(res.statusCode).toBe(503);
    expect(jira.requests).toHaveLength(0);
  });

  it('never returns internal error details', async () => {
    jira.createRequest = async () => {
      throw new Error('secret internal stack detail');
    };
    const res = await post(valid());
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret');
  });

  it('retries the tracking code on a collision', async () => {
    const codes = ['AAAAAA', 'AAAAAA', 'BBBBBB'];
    deps.newCode = () => codes.shift()!;
    await post(valid());
    const second = JSON.parse((await post(valid())).body);
    expect(second.trackingCode).toBe('BBBBBB');
  });
});

describe('abuse protection', () => {
  it('rate-limits per phone and per site, checking the phone first', async () => {
    const buckets: string[] = [];
    deps.allow = async (bucket) => {
      buckets.push(bucket);
      return !bucket.startsWith('dev:');
    };
    const res = await post(valid());
    expect(res.statusCode).toBe(429);
    expect(buckets[0]).toMatch(/^dev:/);
    expect(jira.requests).toHaveLength(0);
  });

  it('only counts well-formed reports against the limits, so bad requests cannot lock a site out', async () => {
    const buckets: string[] = [];
    deps.allow = async (bucket) => {
      buckets.push(bucket);
      return true;
    };
    await post(valid({ photo: 'data:image/jpeg;base64,' + Buffer.from('<html>').toString('base64') }));
    await post(valid({ website: 'bot' }));
    expect(buckets).toEqual([]);
  });

  it('never lets worker text become markup: it is stored as plain document text', async () => {
    const evil = 'click [here|https://evil.example] !https://evil.example/x.png! [~accountid:123] {no{noformat}format}';
    await post(valid({ text: evil, anonymous: false, name: 'Rami https://evil.example' }));
    expect(jira.requests[0]!.description).not.toContain('evil');
    expect(jira.descriptions.get('SAFE-201')).toContain(evil);
    expect(jira.descriptions.get('SAFE-201')).toContain('Reported via QR code by Rami httpsevil.example.');
  });

  it('returns the same report when the same form is sent twice', async () => {
    const seen = new Map<string, string>();
    deps.rememberSubmission = async (key, code) => {
      if (code) {
        seen.set(key, code);
        return code;
      }
      return seen.get(key) ?? null;
    };
    const body = valid({ submission: 'form-0123456789abcdef' });
    const a = JSON.parse((await post(body)).body);
    const b = JSON.parse((await post(body)).body);
    expect(b.trackingCode).toBe(a.trackingCode);
    expect(jira.requests).toHaveLength(1);
  });

  it('keeps the report even if Jira extras fail (description, property)', async () => {
    jira.setDescription = async () => {
      throw new Error('down');
    };
    jira.setIntakeProperty = async () => {
      throw new Error('down');
    };
    const res = await post(valid());
    expect(res.statusCode).toBe(201);
    expect(queued).toHaveLength(1);
    expect((await repo.getReport('201'))!.status).toBe('pending');
  });
});

describe('status page', () => {
  it('walks through received, reviewing, fixing, fixed', async () => {
    const { trackingCode } = JSON.parse((await post(valid())).body);
    expect(await publicStatusFor(deps, SITE.id, trackingCode)).toBe('received');

    const rec = (await repo.getReportByTrackingCode(trackingCode))!;
    await repo.saveReport({ ...rec, status: 'analyzed', clusterId: 'rc-201' });
    const cluster = {
      id: 'rc-201', siteId: SITE.id, zoneId: 'gate-4', category: 'fall' as const, object: 'scaffold' as const,
      reportIds: ['201'], status: 'open' as const, firstSeen: rec.report.createdAt, lastSeen: rec.report.createdAt,
      fixIssueKey: null, closedAt: null, dismissReason: null, recurred: false, scoringSince: null,
      risk: { score: 40, level: 'watch' as const, factors: [] },
    };
    await repo.saveCluster(cluster, 0);
    expect(await publicStatusFor(deps, SITE.id, trackingCode)).toBe('reviewing');
    await repo.saveCluster({ ...cluster, status: 'fixing', fixIssueKey: 'SAFE-300' }, 1);
    expect(await publicStatusFor(deps, SITE.id, trackingCode)).toBe('fixing');
    await repo.saveCluster({ ...cluster, status: 'resolved', closedAt: '2026-11-22T00:00:00.000Z' }, 2);
    expect(await publicStatusFor(deps, SITE.id, trackingCode)).toBe('fixed');

    const page = await get({ site: SITE.id, t: TOKEN, status: trackingCode.toLowerCase() });
    expect(page.body).toContain('Fixed. Thank you.');
  });

  it('"Still there?" on a fixed report files a new one for the same place and hazard, anonymously', async () => {
    const { trackingCode } = JSON.parse((await post(valid({ anonymous: false, name: 'Rami', text: 'Plank cracked on the scaffold' }))).body);
    const still = (o: Record<string, unknown> = {}) => ({ site: SITE.id, t: TOKEN, device: 'device-abcdefghijkl', stillThere: trackingCode, ...o });
    // Not fixed yet: nothing to reopen.
    expect((await post(still())).statusCode).toBe(409);

    const rec = (await repo.getReportByTrackingCode(trackingCode))!;
    await repo.saveReport({ ...rec, status: 'analyzed', clusterId: 'rc-201' });
    await repo.saveCluster(
      {
        id: 'rc-201', siteId: SITE.id, zoneId: 'gate-4', category: 'fall', object: 'scaffold', reportIds: ['201'], status: 'resolved',
        firstSeen: rec.report.createdAt, lastSeen: rec.report.createdAt, fixIssueKey: 'SAFE-300', closedAt: '2026-11-22T00:00:00.000Z',
        dismissReason: null, recurred: false, scoringSince: null, risk: { score: 40, level: 'watch', factors: [] },
      },
      0,
    );
    const page = await get({ site: SITE.id, t: TOKEN, status: trackingCode });
    expect(page.body).toContain('Is it still there?');

    const res = await post(still());
    expect(res.statusCode).toBe(201);
    const again = (await repo.getReportByTrackingCode(JSON.parse(res.body).trackingCode))!;
    expect(again.report).toMatchObject({ zoneId: 'gate-4', anonymous: true });
    expect(again.hazardHint).toBe('fall');
    expect(again.originalText).toBe(`Still there after the fix (report ${trackingCode}). Plank cracked on the scaffold`);
    expect(jira.descriptions.get(again.issueKey)).toContain('Reported anonymously');
    expect(queued.map(([id]) => id)).toContain(again.report.id);

    // Another site's code can't be used to file reports here.
    expect((await post(still({ stillThere: 'ZZZZZZ' }))).statusCode).toBe(409);
  });

  it("doesn't reveal reports from another site or invalid codes", async () => {
    const { trackingCode } = JSON.parse((await post(valid())).body);
    expect(await publicStatusFor(deps, 'other-site', trackingCode)).toBeNull();
    const page = await get({ site: SITE.id, t: TOKEN, status: '<b>x' });
    expect(page.body).toContain('Code not found');
    expect(page.body).not.toContain('<b>x');
  });
});

const scriptsOf = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);

describe('report page script', () => {
  it('renders a script that parses and sends a submission id', async () => {
    const { reportPage } = await import('../src/backend/intake/page');
    const html = reportPage(SITE, 'gate-4');
    const scripts = scriptsOf(html);
    for (const sc of scripts) expect(() => new Function(sc)).not.toThrow();
    expect(scripts.join(' ')).toContain('submission:SUB');
    expect(html).toContain('class="vh"');
  });

  it('keeps a report on the phone when there is no signal and sends it later, once', async () => {
    const { reportPage } = await import('../src/backend/intake/page');
    const html = reportPage(SITE, 'gate-4');
    const js = scriptsOf(html).join(' ');
    // The outbox lives in localStorage and is sent when the signal comes back or the page reopens.
    expect(js).toContain("OB='nmr-outbox'");
    expect(js).toContain("addEventListener('online',flush)");
    // Only a network failure or a server outage is kept; a refused report is shown, not retried forever.
    expect(js).toContain("if(x.r.status==429||x.r.status>=500)return{kind:'retry'");
    // Each queued item keeps its submission id, which the server uses to drop repeats.
    expect(js).toContain('s:SUB');
    expect(html).toContain('id="saved-view"');
    expect(html).toContain('data-i18n="savedText"');
  });

  it('renders a "Still there?" script on fixed reports only, and it parses', async () => {
    const { statusPage } = await import('../src/backend/intake/page');
    const fixed = statusPage(SITE, 'K7Q2M9', 'fixed');
    for (const sc of scriptsOf(fixed)) expect(() => new Function(sc)).not.toThrow();
    expect(scriptsOf(fixed).join(' ')).toContain('stillThere:CFG.code');
    expect(statusPage(SITE, 'K7Q2M9', 'fixing')).not.toContain('stillThere');
  });

  it("speaks the workers' languages: every text has a translation, and Arabic and Urdu read right to left", async () => {
    const { T, LANGS } = await import('../src/backend/intake/i18n');
    const { reportPage, statusPage } = await import('../src/backend/intake/page');
    const keys = Object.keys(T.en);
    for (const l of LANGS) expect(Object.keys(T[l.code]).sort()).toEqual([...keys].sort());
    expect(LANGS.filter((l) => l.dir === 'rtl').map((l) => l.code)).toEqual(['ar', 'ur']);
    // Every data-i18n key used on the pages exists.
    const html = reportPage(SITE, 'gate-4') + statusPage(SITE, 'K7Q2M9', 'fixed') + statusPage(SITE, 'K7Q2M9', null);
    const used = [...html.matchAll(/data-i18n(?:-ph|-aria)?="([a-z_A-Z]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(30);
    for (const k of used) expect(keys).toContain(k);
    expect(html).toContain('<select id="lang"');
  });
});
