// Small, safe Markdown parser for chat answers. It returns a token tree (never HTML),
// so model output can't inject markup. Supports: headings, paragraphs, bullet/numbered
// lists, fenced code (also while still streaming), blockquotes, rules, and inline
// **bold**, *italic*, `code`, ~~strike~~ and [links](https://...).

export function parseInline(text) {
  const out = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*|__[^_\n]+?__)|(~~[^~\n]+?~~)|(\*[^*\s][^*\n]*?\*|(?<![\w])_[^_\s][^_\n]*?_(?![\w]))|(\[[^\]\n]+\]\((https?:\/\/|mailto:|tel:)[^)\s]+\))|((?:https?:\/\/)[^\s<>()]+[^\s<>().,!?;:'"])/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    const token = m[0];
    if (m[1]) out.push({ type: 'code', text: token.slice(1, -1) });
    else if (m[2]) out.push({ type: 'strong', children: parseInline(token.slice(2, -2)) });
    else if (m[3]) out.push({ type: 'del', children: parseInline(token.slice(2, -2)) });
    else if (m[4]) out.push({ type: 'em', children: parseInline(token.slice(1, -1)) });
    else if (m[5]) {
      const close = token.indexOf('](');
      out.push({ type: 'link', href: token.slice(close + 2, -1), children: parseInline(token.slice(1, close)) });
    } else if (m[7]) out.push({ type: 'link', href: token, children: [{ type: 'text', text: token }] });
    last = m.index + token.length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

export function parseMarkdown(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  const isBlockStart = l => /^(#{1,6}\s|```|>\s?|\s*[-*+]\s+|\s*\d+[.)]\s+|(-{3,}|\*{3,}|_{3,})\s*$)/.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = line.match(/^```\s*([\w#+.-]*)\s*$/);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i++]);
      const closed = i < lines.length;
      i++;
      blocks.push({ type: 'code', lang: fence[1].toLowerCase(), text: code.join('\n'), closed });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { blocks.push({ type: 'heading', level: Math.min(heading[1].length + 2, 6), children: parseInline(heading[2].trim()) }); i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { blocks.push({ type: 'hr' }); i++; continue; }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push({ type: 'quote', children: parseMarkdown(quote.join('\n')) });
      continue;
    }
    const listMatch = line.match(/^\s*([-*+]|\d+[.)])\s+/);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[1]);
      const start = ordered ? parseInt(listMatch[1], 10) : 1;
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
        if (m && /\d/.test(m[1]) === ordered) { items.push(m[2]); i++; continue; }
        // continuation line of the previous item
        if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !isBlockStart(lines[i].trim() ? lines[i].trimStart() : lines[i])) { items[items.length - 1] += ' ' + lines[i].trim(); i++; continue; }
        break;
      }
      blocks.push({ type: 'list', ordered, start, items: items.map(t => parseInline(t)) });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++].trim());
    if (!para.length) { para.push(line.trim()); i++; }
    blocks.push({ type: 'paragraph', children: parseInline(para.join(' ')) });
  }
  return blocks;
}

const SAFE_HREF = /^(https?:|mailto:|tel:)/i;
export function safeHref(href) {
  return SAFE_HREF.test(href || '') ? href : null;
}
