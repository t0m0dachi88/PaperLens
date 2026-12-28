'use client';

import type { ReactNode } from 'react';

export function slugifyHeading(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/^\d+\.\s*/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Lightweight inline formatting (**bold**, `code`) without raw HTML injection.
function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold text-zinc-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.82em] text-zinc-800">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export function StructuredMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const nodes: ReactNode[] = [];
  let listItems: string[] = [];
  let keyCounter = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    nodes.push(
      <ul key={`list-${keyCounter++}`} className="my-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-zinc-700">
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      flushList();
      const title = h2[1].trim();
      nodes.push(
        <h2
          key={`h2-${keyCounter++}`}
          id={`sec-${slugifyHeading(title)}`}
          className="mt-6 scroll-mt-16 border-b border-zinc-100 pb-1.5 text-base font-semibold tracking-tight text-zinc-900 first:mt-0"
        >
          {title}
        </h2>,
      );
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      flushList();
      nodes.push(
        <h3 key={`h3-${keyCounter++}`} className="mt-4 text-sm font-semibold text-zinc-900">
          {h3[1].trim()}
        </h3>,
      );
      continue;
    }
    const bullet = line.match(/^[-*•]\s+(.+)$/) ?? line.match(/^\d+[.)]\s+(.+)$/);
    if (bullet) {
      listItems.push(bullet[1]);
      continue;
    }
    flushList();
    nodes.push(
      <p key={`p-${keyCounter++}`} className="my-2 text-sm leading-relaxed text-zinc-700">
        {renderInline(line)}
      </p>,
    );
  }
  flushList();

  return <div className="space-y-1">{nodes}</div>;
}
