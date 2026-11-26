/**
 * "Create starter procedures": a "Safe work procedures" page with one short
 * starter procedure per common hazard, so a new site sees the right procedure
 * (and its owner) in every risk story from day one. Created as the clicking
 * admin in a Confluence space they choose; clearly marked as starters to review.
 */
import { ConfluenceUnavailableError, esc, type ConfluencePort } from '../confluenceReport';

export const HUB_TITLE = 'Safe work procedures';

const STARTERS: Array<{ title: string; intro: string; steps: string[] }> = [
  {
    title: 'Scaffold inspection and tagging',
    intro: 'Applies to every scaffold on site, including mobile towers and stair towers.',
    steps: [
      'A competent person inspects the scaffold before first use, after any change, after high wind, and at least every 7 days.',
      'Check base plates, ties, bracing, guard rails, toe boards and every plank. A cracked or loose plank fails the inspection.',
      'Green tag: safe to use. Red tag: do not use. No tag: treat it as red.',
      'When a worker reports a problem: red-tag the scaffold, tape off the access, and assign the repair.',
      'Re-tag green only after the repair is checked. Attach a photo of the repair to the fix task.',
    ],
  },
  {
    title: 'Working at height and fall protection',
    intro: 'Any work where a person could fall 1.8 m (6 ft) or more.',
    steps: [
      'Use guard rails (top rail, mid rail, toe board) on every open edge first.',
      'Where guard rails are not possible, use a harness clipped to a rated anchor. Never clip to a guard rail.',
      'Cover and mark every floor opening.',
      'Stop work and report any missing or damaged guard rail at once.',
    ],
  },
  {
    title: 'Lifting operations and crane safety',
    intro: 'Every lift needs a lift plan and an appointed person.',
    steps: [
      'Set up an exclusion zone under the load path. No one walks under a suspended load.',
      'Check slings and shackles before each lift and remove damaged gear.',
      'The banksman stops the lift if anyone enters the exclusion zone.',
    ],
  },
  {
    title: 'Electrical isolation (lockout/tagout)',
    intro: 'Before work on any electrical panel, machine or cable.',
    steps: [
      'Isolate, lock and tag the supply. Each worker applies their own lock.',
      'Prove dead with a tested voltage tester.',
      'Tape off bare or damaged cables until an electrician makes them safe.',
    ],
  },
  {
    title: 'Housekeeping, slips and trips',
    intro: 'Keep walkways, stairs and work areas clear.',
    steps: ['Clean up spills at once and put out a wet floor sign.', 'Keep walkways and stairs clear of materials and cables.', 'Report oil, water or debris on stairs as a near miss.'],
  },
];

const NOTE = '<p><em>Starter procedure created by Near-Miss Radar. Review it with your safety manager and adapt it to your site.</em></p>';

function pageHtml(s: (typeof STARTERS)[number]): string {
  return `${NOTE}<p>${esc(s.intro)}</p><ol>${s.steps.map((x) => `<li><p>${esc(x)}</p></li>`).join('')}</ol>`;
}

function hubHtml(titles: string[]): string {
  const links = titles.map((t) => `<li><p><ac:link><ri:page ri:content-title="${esc(t)}" /></ac:link></p></li>`).join('');
  return `<p>The safety procedures for our sites. Near-Miss Radar shows the matching procedure in each risk story.</p><ul>${links}</ul>${NOTE}`;
}

/** Creates the hub and its starter pages; returns the hub, ready to link as the site's procedures page. */
export async function createStarterProcedures(port: ConfluencePort, spaceId: string): Promise<{ pageId: string; title: string; url: string }> {
  if (!port.updatePage) throw new ConfluenceUnavailableError("Starter procedures can't be created here.");
  const hub = await port.createPage(spaceId, HUB_TITLE, '<p>Adding procedures…</p>');
  const titles: string[] = [];
  for (const s of STARTERS) {
    await port.createPage(spaceId, s.title, pageHtml(s), hub.id);
    titles.push(s.title);
  }
  // Links are added last so every one points at a page that exists.
  await port.updatePage(hub.id, HUB_TITLE, hubHtml(titles));
  return { pageId: hub.id, title: HUB_TITLE, url: hub.url };
}
