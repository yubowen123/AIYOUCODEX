/**
 * The Markdown an agent writes in a reply, read into blocks and spans for the conversation to draw.
 * Only what replies use: paragraphs, headings, lists, quotes, code, rules; bold, italic, inline code
 * and links. Anything else stays as the text it is. Nothing here is ever turned into HTML.
 */

export type Span =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; spans: Span[] }
  | { kind: 'em'; spans: Span[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string; spans: Span[] }
  | { kind: 'break' };

export type Block =
  | { kind: 'paragraph'; spans: Span[] }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; spans: Span[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'code'; text: string; language?: string }
  | { kind: 'rule' };

/** Where a link may lead: the web and mail, nothing that runs. */
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** The inline marks, tried in this order at each place: code first, so nothing inside it is read as a mark. */
const MARKS: { open: RegExp; read: (match: RegExpExecArray) => Span | null }[] = [
  { open: /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/, read: (match) => ({ kind: 'code', text: match[2].replace(/^ (.+) $/, '$1') }) },
  {
    open: /^\[([^\]\n]+)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"\n]*")?\s*\)/,
    read: (match) => (SAFE_LINK.test(match[2]) ? { kind: 'link', href: match[2], spans: inline(match[1]) } : null),
  },
  { open: /^\*\*(?=\S)([\s\S]*?\S)\*\*/, read: (match) => ({ kind: 'strong', spans: inline(match[1]) }) },
  { open: /^__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}])/u, read: (match) => ({ kind: 'strong', spans: inline(match[1]) }) },
  { open: /^\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/, read: (match) => ({ kind: 'em', spans: inline(match[1]) }) },
  { open: /^_(?=[^\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}_])/u, read: (match) => ({ kind: 'em', spans: inline(match[1]) }) },
];

/** The spans of a stretch of text. A line break in it stays a line break: replies are written line by line. */
export function inline(text: string): Span[] {
  const spans: Span[] = [];
  let plain = '';
  const flush = () => {
    if (plain) spans.push({ kind: 'text', text: plain });
    plain = '';
  };
  for (let at = 0; at < text.length; ) {
    const here = text[at];
    if (here === '\n') {
      flush();
      spans.push({ kind: 'break' });
      at += 1;
      continue;
    }
    if (here === '\\' && at + 1 < text.length && /[\\`*_[\](){}#+\-.!>~|]/.test(text[at + 1])) {
      plain += text[at + 1];
      at += 2;
      continue;
    }
    // An underscore inside a word (snake_case, a file name) is a letter, not a mark.
    const inWord = here === '_' && at > 0 && /[\p{L}\p{N}]/u.test(text[at - 1]);
    let read: { span: Span; length: number } | null = null;
    if (!inWord && (here === '`' || here === '[' || here === '*' || here === '_')) {
      const rest = text.slice(at);
      for (const mark of MARKS) {
        const match = mark.open.exec(rest);
        const span = match ? mark.read(match) : null;
        if (match && span) {
          read = { span, length: match[0].length };
          break;
        }
      }
    }
    if (read) {
      flush();
      spans.push(read.span);
      at += read.length;
    } else {
      plain += here;
      at += 1;
    }
  }
  flush();
  return spans;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;

/** Whether a line opens a block of its own, and so ends the paragraph before it. */
const opensBlock = (line: string) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);

export function parseMarkdown(source: string): Block[] {
  return blocksOf(source.replace(/\r\n?/g, '\n').split('\n'));
}

function blocksOf(lines: string[]): Block[] {
  const blocks: Block[] = [];
  for (let at = 0; at < lines.length; ) {
    const line = lines[at];
    if (line.trim() === '') {
      at += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      at += 1;
      // A fence left open runs to the end: a reply cut short still shows its code as code.
      while (at < lines.length && !new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}[ \\t]*$`).test(lines[at])) body.push(lines[at++]);
      at += 1;
      blocks.push({ kind: 'code', text: body.join('\n'), ...(fence[2] ? { language: fence[2] } : {}) });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', level: Math.min(4, heading[1].length) as 1 | 2 | 3 | 4, spans: inline(heading[2]) });
      at += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      at += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (at < lines.length && QUOTE.test(lines[at])) quoted.push((QUOTE.exec(lines[at++]) as RegExpExecArray)[1]);
      blocks.push({ kind: 'quote', blocks: blocksOf(quoted) });
      continue;
    }
    const first = ITEM.exec(line);
    if (first) {
      const ordered = /\d/.test(first[2]);
      const items: Block[][] = [];
      while (at < lines.length) {
        const item = ITEM.exec(lines[at]);
        if (!item || /\d/.test(item[2]) !== ordered) break;
        // What belongs to an item is indented to where its text begins; a blank line inside it does not end it.
        const indent = item[1].length + item[2].length + Math.min(4, item[3].length);
        const body = [item[4]];
        at += 1;
        while (at < lines.length) {
          const next = lines[at];
          if (next.trim() === '') {
            const after = lines[at + 1];
            if (after === undefined || after.trim() === '' || after.search(/\S/) < indent) break;
            body.push('');
          } else if (next.search(/\S/) >= indent) body.push(next.slice(indent));
          else if (!opensBlock(next)) body.push(next.trim());
          else break;
          at += 1;
        }
        items.push(blocksOf(body));
        // One blank line between items keeps them in one list.
        if (at < lines.length && lines[at].trim() === '' && ITEM.test(lines[at + 1] ?? '')) at += 1;
      }
      blocks.push({ kind: 'list', ordered, start: ordered ? Number.parseInt(first[2], 10) : 1, items });
      continue;
    }
    const paragraph = [line.trim()];
    at += 1;
    while (at < lines.length && lines[at].trim() !== '' && !opensBlock(lines[at])) paragraph.push(lines[at++].trim());
    blocks.push({ kind: 'paragraph', spans: inline(paragraph.join('\n')) });
  }
  return blocks;
}
