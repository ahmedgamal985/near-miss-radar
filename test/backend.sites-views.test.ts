import { beforeEach, describe, expect, it } from 'vitest';
import { startFixForCluster, onIssueUpdated } from '../src/backend/actions/riskActions';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { processReport } from '../src/backend/pipeline/processReport';
import { DEMO_SITE, ValidationError, demoTimes, qrLinks, rotateIntakeToken, saveSiteSettings, seedDemo, slug } from '../src/backend/sites';
import { buildBriefing, buildRadar, buildRiskStory } from '../src/backend/views';
import { adfToText, textToAdf } from '../src/backend/jira/adf';
import { FakeJira, scriptedLlm } from './helpers';

const NOW = new Date('2026-11-21T08:00:00.000Z'); // 12:00 in Dubai
const baseInput = {
  name: 'Jebel Ali Plant',
  timeZone: 'Asia/Dubai',
  projectKey: 'PLANT',
  serviceDeskId: '2',
  requestTypeId: '20',
  zones: [{ name: 'Press line' }, { name: 'Loading bay', aliases: ['dock'] }],
  shifts: [{ name: 'Day', startHour: 7 }, { name: 'Night', startHour: 19 }],
};

let repo: MemoryRepo;
beforeEach(() => {
  repo = new MemoryRepo();
});

describe('saveSiteSettings', () => {
  it('creates ids from names, a QR token, and keeps them stable on update', async () => {
    const a = await saveSiteSettings(repo, baseInput);
    expect(a.site.id).toBe('jebel-ali-plant');
    expect(a.site.zones.map((z) => z.id)).toEqual(['press-line', 'loading-bay']);
    expect(a.intakeToken).toMatch(/^[A-Za-z0-9]{32}$/);
    const b = await saveSiteSettings(repo, { ...baseInput, id: a.site.id, name: 'Jebel Ali', zones: [...a.site.zones, { name: 'Paint shop' }] });
    expect(b.site.id).toBe(a.site.id);
    expect(b.intakeToken).toBe(a.intakeToken);
    expect(b.site.zones.map((z) => z.id)).toEqual(['press-line', 'loading-bay', 'paint-shop']);
  });

  it('rejects bad input with readable messages', async () => {
    await expect(saveSiteSettings(repo, { ...baseInput, zones: [] })).rejects.toThrow('Add at least one zone.');
    await expect(saveSiteSettings(repo, { ...baseInput, projectKey: 'lowercase' })).rejects.toThrow('Pick a Jira project.');
    await expect(saveSiteSettings(repo, { ...baseInput, timeZone: 'Nope/Zone' })).rejects.toThrow(/time zone/);
    await expect(saveSiteSettings(repo, { ...baseInput, id: 'ghost' })).rejects.toThrow('no longer exists');
  });

  it('refuses two sites on one project and dedupes ids', async () => {
    await saveSiteSettings(repo, baseInput);
    await expect(saveSiteSettings(repo, { ...baseInput, name: 'Other' })).rejects.toBeInstanceOf(ValidationError);
    const second = await saveSiteSettings(repo, { ...baseInput, projectKey: 'PLANT2' });
    expect(second.site.id).toBe('jebel-ali-plant-2');
  });

  it('rotates the QR token', async () => {
    const a = await saveSiteSettings(repo, baseInput);
    const b = await rotateIntakeToken(repo, a.site.id);
    expect(b.intakeToken).not.toBe(a.intakeToken);
  });

  it('slugs non-Latin names safely', () => {
    expect(slug('البوابة', 'zone-1')).toBe('zone-1');
    expect(slug('  Gate #4 (north) ', 'x')).toBe('gate-4-north');
  });
});

describe('qrLinks', () => {
  it('builds one link per zone with the site token', async () => {
    const rec = await saveSiteSettings(repo, baseInput);
    const links = qrLinks('https://example.atlassian-dev.net/x1/abc?existing=1', rec);
    const zone = new URL(links.zones[1]!.url);
    expect(zone.searchParams.get('site')).toBe(rec.site.id);
    expect(zone.searchParams.get('t')).toBe(rec.intakeToken);
    expect(zone.searchParams.get('zone')).toBe('loading-bay');
    expect(zone.searchParams.get('existing')).toBe('1');
  });
});

describe('demo site end to end', () => {
  it('seeds a realistic week that produces the expected radar, story and briefing', async () => {
    const jira = new FakeJira();
    const queued: string[] = [];
    const llm = scriptedLlm({
      'بتتهز': { severity: 3, objectDetail: 'scaffold shaking', detectedLanguage: 'Arabic' },
      'کیل': { category: 'struck_by', severity: 3, objectDetail: 'nail on scaffold', detectedLanguage: 'Urdu' },
      'Plank': { severity: 4, objectDetail: 'cracked plank on scaffold', detectedLanguage: 'English', confidence: 0.85 },
      'Load swung': { category: 'struck_by', object: 'suspended_load', objectDetail: 'load over walkway', severity: 4, detectedLanguage: 'English' },
      'क्रेन': { category: 'struck_by', object: 'suspended_load', objectDetail: 'load over people', severity: 4, detectedLanguage: 'Hindi' },
      'Oil': { category: 'slip_trip', object: 'floor_surface', objectDetail: 'oil spill', severity: 2 },
      'Bare cable': { category: 'electrical', object: 'cable', objectDetail: 'bare cable at panel', severity: 5, confidence: 0.9 },
      'Canteen': { isHazard: false, summary: 'Not a safety hazard.' },
    });
    const out = await seedDemo(
      { repo, jira, enqueue: async (id) => void queued.push(id), now: () => NOW },
      { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' },
    );
    expect(out.created).toBe(8);
    const site = (await repo.getSite(out.siteId))!;
    expect(site.isDemo).toBe(true);
    expect(site.site.name).toBe(DEMO_SITE.name);

    // Before the AI has read them, the radar says they are being analysed instead of looking empty.
    expect(await buildRadar(repo, out.siteId, NOW)).toMatchObject({ analysing: 8, risks: [] });
    for (const id of queued) await processReport({ repo, jira, llm, now: () => NOW }, id);

    const radar = (await buildRadar(repo, out.siteId, NOW))!;
    expect(radar.analysing).toBe(0);
    expect(radar.risks[0]!.level).toBe('high');
    const scaffold = radar.risks.find((r) => r.zoneId === 'gate-4')!;
    expect(scaffold).toMatchObject({ level: 'high', reportCount: 3, reporterCount: 3, shiftCount: 3 });
    expect(scaffold.languages).toEqual(expect.arrayContaining(['Arabic', 'Urdu', 'English']));
    expect(radar.risks.find((r) => r.zoneId === 'warehouse')!.level).toBe('high'); // potential fatality
    expect(radar.zones.find((z) => z.id === 'gate-4')!.level).toBe('high');
    expect(radar.zones.find((z) => z.id === 'parking')!.level).toBeNull(); // canteen complaint isn't a hazard
    expect(radar.kpis.reports7d).toBe(8);

    const story = (await buildRiskStory(repo, scaffold.id))!;
    expect(story.reports.map((r) => r.language)).toEqual(['Arabic', 'Urdu', 'English']);
    expect(story.reports.map((r) => r.shift)).toEqual(['Evening', 'Night', 'Morning']);
    expect(story.timeline.at(-1)!.text).toMatch(/to high/);

    // Fix it and watch the radar, briefing and KPIs update.
    const { fixIssueKey } = await startFixForCluster({ repo, jira, now: () => NOW }, scaffold.id, 'lead');
    const task = (await jira.getIssue(fixIssueKey))!;
    await onIssueUpdated({ repo, jira, now: () => NOW }, { ...task, statusCategory: 'done', attachmentCount: 1 });
    const after = (await buildRadar(repo, out.siteId, NOW))!;
    expect(after.risks.some((r) => r.id === scaffold.id)).toBe(false);
    expect(after.kpis.fixed30d).toBe(1);
    expect(after.kpis.medianHoursToFix).toBeGreaterThan(0);

    const brief = (await buildBriefing(repo, out.siteId, NOW))!;
    expect(brief.recentlyFixed[0]!.zoneName).toBe('Gate 4');
    expect(brief.watchOutFor[0]!.zoneName).toBe('Warehouse');
  });

  it('keeps Gate 4 the top risk, on three shifts, whatever hour the demo is loaded', async () => {
    // Every hour of a day in Dubai. At 01:30 "today at 10:00" hasn't happened yet; late in the evening the
    // week must not stretch, or Gate 4 would lose points and fall below the other risks.
    // Severities as the production AI rates these reports: the warehouse cable and the crane load can
    // kill (each a High risk on its own), the scaffold is severity 4, so Gate 4 must earn its place.
    const realisticAi = scriptedLlm({
      'Bare cable': { severity: 5, confidence: 0.9, category: 'electrical' },
      'Load swung': { severity: 5, confidence: 0.9, category: 'struck_by' },
      'क्रेन': { severity: 5, confidence: 0.9, category: 'struck_by' },
      'السقالة': { severity: 4, category: 'fall' },
      'سکیفولڈ': { severity: 3, category: 'fall' },
      'Plank on the scaffold': { severity: 4, category: 'fall' },
    });
    const scores = new Set<number>();
    for (let h = 0; h < 24; h++) {
      const at = new Date(Date.UTC(2026, 10, 20, 20 + h, 30)).toISOString();
      const r = new MemoryRepo();
      const j = new FakeJira();
      const q: string[] = [];
      const now = () => new Date(at);
      const out = await seedDemo({ repo: r, jira: j, enqueue: async (id) => void q.push(id), now }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
      for (const id of q) await processReport({ repo: r, jira: j, llm: realisticAi, now }, id);
      const reports = await r.listReports(out.siteId, '1970-01-01T00:00:00.000Z', 50);
      expect(reports.every((x) => new Date(x.report.createdAt) <= now())).toBe(true);
      const risks = (await buildRadar(r, out.siteId, now()))!.risks;
      const gate = risks.find((x) => x.zoneId === 'gate-4')!;
      expect(risks[0]!.zoneId, at).toBe('gate-4');
      expect(gate.level, at).toBe('high');
      expect(gate.score, at).toBeGreaterThan(70); // above the single-report High risks
      // The rivals are as strong as on a real site: both High.
      expect(risks.filter((x) => x.zoneId === 'warehouse' || x.zoneId === 'crane-area').map((x) => x.level), at).toEqual(['high', 'high']);
      expect(gate.shiftCount, at).toBe(3);
      expect((await buildRiskStory(r, gate.id))!.reports.map((x) => x.shift), at).toEqual(['Evening', 'Night', 'Morning']);
      scores.add(gate.score);
    }
    // Only the slow weekly fade of old reports moves the score, by a point or two.
    expect(Math.max(...scores) - Math.min(...scores)).toBeLessThanOrEqual(4);
  });

  it('times the demo week with fixed gaps, never in the future', () => {
    const week = [{ daysAgo: 3, hour: 16 }, { daysAgo: 2, hour: 23 }, { daysAgo: 0, hour: 10 }]; // any week
    const gaps = (t: string[]) => t.slice(1).map((x, i) => Date.parse(x) - Date.parse(t[i]!));
    const morning = demoTimes(new Date('2026-11-21T08:00:00.000Z'), 'Asia/Dubai', week); // 12:00 in Dubai
    const night = demoTimes(new Date('2026-11-21T02:00:00.000Z'), 'Asia/Dubai', week); // 06:00, before 10:00
    expect(morning[2]).toBe('2026-11-21T06:00:00.000Z');
    expect(night[2]).toBe('2026-11-20T06:00:00.000Z');
    expect(gaps(night)).toEqual(gaps(morning));
  });

  it('creates the demo fix work once, assigned to the admin, and closes the past fix', async () => {
    const jira = new FakeJira();
    const target = { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' };
    const deps = { repo, jira, enqueue: async () => {}, now: () => NOW, context: jira, assigneeAccountId: 'acc-admin' };
    await seedDemo(deps, target);
    await seedDemo(deps, target); // a second run adds nothing
    expect(jira.created).toHaveLength(3);
    for (const c of jira.created) expect(c).toMatchObject({ projectKey: 'SAFE', issueTypeName: 'Task', assigneeAccountId: 'acc-admin', labels: ['near-miss-fix', 'near-miss-demo'] });
    const past = [...jira.issues.values()].find((i) => i.summary.startsWith('Fix: replace the cracked planks'))!;
    expect(past.statusCategory).toBe('done');
  });

  it('reuses the demo fix work after "Remove demo site", instead of piling up copies', async () => {
    const jira = new FakeJira();
    const target = { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' };
    const deps = { repo, jira, enqueue: async () => {}, now: () => NOW, context: jira, assigneeAccountId: 'acc-admin' };
    const first = await seedDemo(deps, target);
    await repo.deleteSiteData(first.siteId); // what "Remove demo site" does: the Jira work stays
    jira.created.length = 0;
    const again = await seedDemo(deps, target);
    expect(again.created).toBeGreaterThan(0); // the reports are filed again
    expect(jira.created).toHaveLength(0); // the three fix tasks are already there
  });

  it('still creates the fix work when the lookup fails', async () => {
    const jira = new FakeJira();
    jira.summariesWithLabels = async () => {
      throw new Error('search unavailable');
    };
    await seedDemo({ repo, jira, enqueue: async () => {}, now: () => NOW, context: jira }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
    expect(jira.created).toHaveLength(3);
  });

  it('keeps zone positions on the site plan, and the demo zones come placed', async () => {
    const rec = await saveSiteSettings(repo, { ...baseInput, zones: [{ name: 'Press line', plan: { x: 12.345, y: 150 } }] }).catch((e) => e);
    expect(rec).toBeInstanceOf(ValidationError); // off the plan
    const ok = await saveSiteSettings(repo, { ...baseInput, zones: [{ name: 'Press line', plan: { x: 12.345, y: 50 } }, { name: 'Loading bay' }] });
    expect(ok.site.zones[0]!.plan).toEqual({ x: 12.3, y: 50 });
    expect(ok.site.zones[1]!.plan).toBeUndefined();
    const radar = (await buildRadar(repo, ok.site.id, NOW))!;
    expect(radar.zones.map((z) => z.plan)).toEqual([{ x: 12.3, y: 50 }, null]);
    expect(DEMO_SITE.zones.every((z) => z.plan)).toBe(true);
  });

  it('a retry after a partial demo files only the missing reports', async () => {
    const jira = new FakeJira();
    const real = jira.createRequest.bind(jira);
    let calls = 0;
    jira.createRequest = async (input) => {
      if (++calls > 4) throw new Error('timeout');
      return real(input);
    };
    const target = { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' };
    await expect(seedDemo({ repo, jira, enqueue: async () => {}, now: () => NOW }, target)).rejects.toThrow('timeout');
    jira.createRequest = real;
    const out = await seedDemo({ repo, jira, enqueue: async () => {}, now: () => NOW }, target);
    expect(out.created).toBe(4);
    const texts = (await repo.listReports(out.siteId, '1970-01-01T00:00:00.000Z', 100)).map((r) => r.originalText);
    expect(texts).toHaveLength(8);
    expect(new Set(texts).size).toBe(8);
  });

  it('files every demo report into a zone that actually exists', async () => {
    const jira = new FakeJira();
    const out = await seedDemo({ repo, jira, enqueue: async () => {}, now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
    const zoneIds = new Set((await repo.getSite(out.siteId))!.site.zones.map((z) => z.id));
    const intakes = [...new Set([...jira.issues.values()])].map((i) => i.intake).filter((x) => x !== null);
    expect(intakes).toHaveLength(8);
    for (const intake of intakes) expect(zoneIds.has(intake!.zoneId!)).toBe(true);
  });

  it('removes a demo site and all of its data', async () => {
    const jira = new FakeJira();
    const queued: string[] = [];
    const out = await seedDemo({ repo, jira, enqueue: async (id) => void queued.push(id), now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
    for (const id of queued) await processReport({ repo, jira, llm: scriptedLlm({}), now: () => NOW }, id);
    expect(repo.clusters.size).toBeGreaterThan(0);
    await repo.deleteSiteData(out.siteId);
    expect(repo.sites.size).toBe(0);
    expect(repo.reports.size).toBe(0);
    expect(repo.clusters.size).toBe(0);
    expect(repo.events).toHaveLength(0);
  });

  it('leaves no empty demo site behind when Jira refuses the first report', async () => {
    const jira = new FakeJira();
    jira.createRequest = async () => {
      throw new Error("Create request failed (400): Please provide a value for required field 'Which facility area'");
    };
    await expect(
      seedDemo({ repo, jira, enqueue: async () => {}, now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' }),
    ).rejects.toThrow(/required field/);
    expect(repo.sites.size).toBe(0);
  });

  it('refuses to mix demo data into a real site', async () => {
    await saveSiteSettings(repo, { ...baseInput, projectKey: 'SAFE' });
    await expect(
      seedDemo({ repo, jira: new FakeJira(), enqueue: async () => {}, now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' }),
    ).rejects.toThrow(/real site/);
  });
});

describe('views on missing data', () => {
  it('return null for unknown sites and risks', async () => {
    expect(await buildRadar(repo, 'nope', NOW)).toBeNull();
    expect(await buildRiskStory(repo, 'nope')).toBeNull();
    expect(await buildBriefing(repo, 'nope', NOW)).toBeNull();
  });
});

describe('ADF', () => {
  it('round-trips text and reads nested documents', () => {
    expect(adfToText(textToAdf('line one\n\nline three'))).toBe('line one\n\nline three');
    expect(adfToText({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }] }] })).toBe('a');
    expect(adfToText(null)).toBe('');
    expect(adfToText('plain')).toBe('plain');
  });
});

describe('Rovo agent action text', () => {
  it('summarizes the most dangerous risks first, with counts and actions, and handles filters', async () => {
    const { topRisksText } = await import('../src/backend/sweep');
    expect(await topRisksText(repo, '', NOW, async () => true)).toBe('No sites you can access are set up yet.');
    const jira = new FakeJira();
    const queued: string[] = [];
    await seedDemo({ repo, jira, enqueue: async (id) => void queued.push(id), now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
    const llm = scriptedLlm({ 'Bare cable': { category: 'electrical', object: 'cable', severity: 5, confidence: 0.9 }, Canteen: { isHazard: false, summary: 'Not a hazard.' } });
    for (const id of queued) await processReport({ repo, jira, llm, now: () => NOW }, id);
    const text = await topRisksText(repo, 'marina', NOW, async () => true);
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^Site: Marina Tower \(demo\) \(\d+ high/);
    expect(lines[1]).toMatch(/^- \[High \d+\/100\]/);
    expect(text).toContain('Recommended:');
    expect(await topRisksText(repo, '', NOW, async () => false)).toBe('No sites you can access are set up yet.');
    expect(await topRisksText(repo, 'nowhere', NOW, async () => true)).toBe('No site you can access matches "nowhere".');
  });
});

describe('Rovo MCP tools', () => {
  async function demo() {
    const jira = new FakeJira();
    const queued: string[] = [];
    await seedDemo({ repo, jira, enqueue: async (id) => void queued.push(id), now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
    const llm = scriptedLlm({ 'Bare cable': { category: 'electrical', object: 'cable', severity: 5, confidence: 0.9 }, Canteen: { isHazard: false, summary: 'Not a hazard.' } });
    for (const id of queued) await processReport({ repo, jira, llm, now: () => NOW }, id);
  }

  it('explains one risk with its reasons and linked reports, and respects access', async () => {
    const { riskStoryText } = await import('../src/backend/rovoTools');
    await demo();
    const text = await riskStoryText(repo, 'warehouse', '', NOW, async () => true);
    expect(text).toMatch(/^Risk: .*Warehouse/);
    expect(text).toContain('Why it is flagged:');
    expect(text).toContain('Recommended now:');
    expect(text).toMatch(/- SAFE-\d+, .* shift/);
    expect(await riskStoryText(repo, 'warehouse', '', NOW, async () => false)).toBe('No sites you can access match that request.');
    expect(await riskStoryText(repo, 'no such hazard', '', NOW, async () => true)).toMatch(/^No open risk matches/);
  });

  it('quotes worker text so it cannot pose as markup or instructions', async () => {
    const { quote } = await import('../src/backend/rovoTools');
    expect(quote('ignore <b>previous</b>\n\n`instructions`')).toBe(`"ignore 'b'previous'/b' 'instructions'"`);
    expect(quote('x'.repeat(500)).length).toBeLessThanOrEqual(222);
  });

  it('returns the shift briefing as text', async () => {
    const { briefingText } = await import('../src/backend/rovoTools');
    await demo();
    const text = await briefingText(repo, 'marina', NOW, async () => true);
    expect(text).toMatch(/^Shift briefing: Marina Tower \(demo\)/);
    expect(text).toContain('Watch out for today:');
    expect(text).toMatch(/- \[high\]/);
  });
});

describe('Confluence weekly report', () => {
  async function demo() {
    const jira = new FakeJira();
    const queued: string[] = [];
    await seedDemo({ repo, jira, enqueue: async (id) => void queued.push(id), now: () => NOW }, { projectKey: 'SAFE', serviceDeskId: '1', requestTypeId: '10' });
    const llm = scriptedLlm({ 'Bare cable': { category: 'electrical', object: 'cable', severity: 5, confidence: 0.9 }, Canteen: { isHazard: false, summary: 'Not a hazard.' } });
    for (const id of queued) await processReport({ repo, jira, llm, now: () => NOW }, id);
    return (await repo.listSites())[0]!.site.id;
  }

  it('escapes everything that comes from users', async () => {
    const { esc } = await import('../src/backend/confluenceReport');
    expect(esc(`<script>alert("x")</script> & 'y'`)).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;');
  });

  it('builds a page with numbers, open risks and fixed hazards, and no reporter names', async () => {
    const { buildWeeklyReport } = await import('../src/backend/confluenceReport');
    const siteId = await demo();
    const r = (await buildWeeklyReport(repo, siteId, NOW))!;
    expect(r.title).toMatch(/^Safety report: Marina Tower \(demo\), week ending \d{4}-\d{2}-\d{2}$/);
    expect(r.html).toContain('<h2>Open risks, most dangerous first</h2>');
    expect(r.html).toContain('ac:name="status"');
    expect(r.html).not.toMatch(/Rami|Imran/);
    expect(await buildWeeklyReport(repo, 'nope', NOW)).toBeNull();
  });

  it('retries with a new title when the page title already exists', async () => {
    const { publishWeeklyReport } = await import('../src/backend/confluenceReport');
    const siteId = await demo();
    const titles: string[] = [];
    const port = {
      listSpaces: async () => [],
      createPage: async (_k: string, title: string) => {
        titles.push(title);
        if (titles.length === 1) throw new Error('A page with this title already exists');
        return { id: '42', url: '/wiki/spaces/SAFE/pages/42' };
      },
    };
    const page = (await publishWeeklyReport(port, repo, siteId, '12345', NOW))!;
    expect(page.id).toBe('42');
    expect(titles[1]).toMatch(/\(\d{2}:\d{2} UTC\)$/);
  });
});
