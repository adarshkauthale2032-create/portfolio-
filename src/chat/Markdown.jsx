import React, { useMemo, useState } from 'react';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import json from 'highlight.js/lib/languages/json';
import sql from 'highlight.js/lib/languages/sql';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import java from 'highlight.js/lib/languages/java';
import { Check, Copy } from 'lucide-react';
import { parseMarkdown, safeHref } from './lib/markdown.mjs';
import { copyText } from './lib/clipboard.mjs';

const LANGS = { javascript, typescript, python, bash, json, sql, css, xml, yaml, dockerfile, java };
Object.entries(LANGS).forEach(([name, lang]) => hljs.registerLanguage(name, lang));
const ALIASES = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', html: 'xml', yml: 'yaml', docker: 'dockerfile' };

function Inline({ nodes }) {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'strong': return <strong key={i}><Inline nodes={n.children}/></strong>;
      case 'em': return <em key={i}><Inline nodes={n.children}/></em>;
      case 'del': return <del key={i}><Inline nodes={n.children}/></del>;
      case 'code': return <code key={i} className="md-inline-code">{n.text}</code>;
      case 'link': {
        const href = safeHref(n.href);
        return href ? <a key={i} href={href} target="_blank" rel="noopener noreferrer nofollow"><Inline nodes={n.children}/></a> : <Inline key={i} nodes={n.children}/>;
      }
      default: return <React.Fragment key={i}>{n.text}</React.Fragment>;
    }
  });
}

function CodeBlock({ lang, text }) {
  const [copied, setCopied] = useState(false);
  const language = ALIASES[lang] || lang;
  // hljs escapes the source, so its HTML output is safe to inject.
  const html = useMemo(() => (hljs.getLanguage(language) ? hljs.highlight(text, { language, ignoreIllegals: true }).value : null), [language, text]);
  return <div className="md-code">
    <div className="md-code-head"><span>{lang || 'code'}</span>
      <button type="button" onClick={async () => { if (await copyText(text)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }} aria-label="Copy code">{copied ? <Check size={13}/> : <Copy size={13}/>}{copied ? 'Copied' : 'Copy'}</button>
    </div>
    <pre><code className={html ? `hljs language-${language}` : 'hljs'} {...(html ? { dangerouslySetInnerHTML: { __html: html } } : { children: text })}/></pre>
  </div>;
}

function Blocks({ blocks }) {
  return blocks.map((b, i) => {
    switch (b.type) {
      case 'heading': { const H = `h${b.level}`; return <H key={i} className="md-heading"><Inline nodes={b.children}/></H>; }
      case 'code': return <CodeBlock key={i} lang={b.lang} text={b.text}/>;
      case 'list': { const L = b.ordered ? 'ol' : 'ul'; return <L key={i} start={b.ordered && b.start !== 1 ? b.start : undefined}>{b.items.map((item, j) => <li key={j}><Inline nodes={item}/></li>)}</L>; }
      case 'quote': return <blockquote key={i}><Blocks blocks={b.children}/></blockquote>;
      case 'hr': return <hr key={i}/>;
      default: return <p key={i}><Inline nodes={b.children}/></p>;
    }
  });
}

export function Markdown({ text }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className="md"><Blocks blocks={blocks}/></div>;
}
