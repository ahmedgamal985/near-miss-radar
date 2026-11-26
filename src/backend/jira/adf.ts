/** Atlassian Document Format helpers (Jira Cloud rich text). */

interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
}

const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'tableRow', 'panel']);

/** Plain text from an ADF document (or a plain string, for older APIs). */
export function adfToText(doc: unknown): string {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc;
  const out: string[] = [];
  const walk = (n: AdfNode) => {
    if (n.type === 'text' && typeof n.text === 'string') out.push(n.text);
    else if (n.type === 'hardBreak') out.push('\n');
    else if (n.type === 'mention') out.push('@');
    for (const c of n.content ?? []) walk(c);
    if (n.type && BLOCKS.has(n.type)) out.push('\n');
  };
  walk(doc as AdfNode);
  return out.join('').replace(/\n{3,}/g, '\n\n').trim();
}

/** ADF document with one paragraph per line (empty lines kept as spacing). */
export function textToAdf(text: string): Record<string, unknown> {
  const paragraphs = text.split('\n').map((line) =>
    line.length > 0 ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph', content: [] },
  );
  return { type: 'doc', version: 1, content: paragraphs.length ? paragraphs : [{ type: 'paragraph', content: [] }] };
}
