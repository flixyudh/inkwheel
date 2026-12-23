import type { ReactNode } from 'react';

/** A small, safe Markdown renderer for the legal pages: headings, paragraphs, lists, bold, links. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*)|(\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2]) out.push(<b key={`${key}b${i++}`}>{m[2]}</b>);
    else if (m[4] && m[5]) {
      const href = m[5];
      const safe = /^(https:\/\/|mailto:|\/)/.test(href) ? href : '#';
      out.push(<a key={`${key}a${i++}`} href={safe} target={safe.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">{m[4]}</a>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ src }: { src: string }) {
  const blocks: ReactNode[] = [];
  const lines = src.replace(/\r/g, '').split('\n');
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push(<p key={`p${blocks.length}`} className="body">{inline(para.join(' '), `p${blocks.length}`)}</p>);
    if (list.length) blocks.push(<ul key={`u${blocks.length}`} className="body">{list.map((l, i) => <li key={i}>{inline(l, `l${blocks.length}${i}`)}</li>)}</ul>);
    para = [];
    list = [];
  };
  for (const line of lines) {
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const lvl = h[1]!.length;
      const Tag = (lvl === 1 ? 'h1' : lvl === 2 ? 'h2' : 'h3') as 'h1';
      blocks.push(<Tag key={`h${blocks.length}`} className={lvl === 1 ? 'headline' : 'title'}>{inline(h[2]!, `h${blocks.length}`)}</Tag>);
    } else if (/^\s*[-*]\s+/.test(line)) {
      if (para.length) flush();
      list.push(line.replace(/^\s*[-*]\s+/, ''));
    } else if (!line.trim()) flush();
    else {
      if (list.length) flush();
      para.push(line.trim());
    }
  }
  flush();
  return <div className="md col">{blocks}</div>;
}
