/** Renders the light markdown the AI layer returns (## headings, bullets, **bold**). */
export function Prose({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];

  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith('**') && part.endsWith('**')
        ? <strong key={i}>{part.slice(2, -2)}</strong>
        : <span key={i}>{part}</span>,
    );

  const flush = (key: string) => {
    if (!list.length) return;
    blocks.push(<ul key={`ul${key}`}>{list.map((li, i) => <li key={i}>{inline(li)}</li>)}</ul>);
    list = [];
  };

  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line) { flush(String(i)); return; }
    if (/^#{1,3}\s+/.test(line)) {
      flush(String(i));
      blocks.push(<h2 key={i}>{line.replace(/^#{1,3}\s+/, '')}</h2>);
    } else if (/^[-*]\s+/.test(line)) {
      list.push(line.replace(/^[-*]\s+/, ''));
    } else {
      flush(String(i));
      blocks.push(<p key={i}>{inline(line)}</p>);
    }
  });
  flush('end');

  return <div className="prose">{blocks}</div>;
}
