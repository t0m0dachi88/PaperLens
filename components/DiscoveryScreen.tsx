'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { ConnectButton } from '@tensorpass/aiconnect-react';
import { ArrowRight, FileText, Search } from 'lucide-react';
import { normalizeArxivId } from '../lib/arxiv.ts';
import type { ArxivPaper } from '../lib/arxiv.ts';
import { Badge } from './ui/badge.tsx';
import { Button } from './ui/button.tsx';

const FILTER_TABS = [
  { code: '', label: 'All' },
  { code: 'cs.AI', label: 'AI' },
  { code: 'cs.LG', label: 'ML' },
  { code: 'cs.CL', label: 'NLP' },
  { code: 'cs.DC', label: 'Systems' },
  { code: 'cs.CV', label: 'Vision' },
] as const;

function formatAuthors(authors: string[]): string {
  if (authors.length <= 3) return authors.join(', ');
  return `${authors.slice(0, 3).join(', ')} et al.`;
}

function displayDomain(paper: ArxivPaper, activeCategory: string): string {
  if (activeCategory && paper.categories.includes(activeCategory)) {
    return activeCategory;
  }
  return paper.categories[0] ?? 'cs.AI';
}

export function DiscoveryScreen({
  initialPapers,
  initialQuery,
}: {
  initialPapers: ArxivPaper[];
  initialQuery: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState('');
  const [papers, setPapers] = useState<ArxivPaper[]>(initialPapers);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runSearch(nextQuery: string, nextCategory: string) {
    setSearching(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (nextQuery.trim()) params.set('q', nextQuery.trim());
      if (nextCategory) params.set('category', nextCategory);
      params.set('limit', '8');

      const response = await fetch(`/api/papers?${params.toString()}`);
      const data = (await response.json()) as { papers?: ArxivPaper[]; error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? `Search failed (${response.status})`);
      }
      setPapers(data.papers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const nextCategory = normalizeArxivId(query) ? '' : category;
    if (nextCategory !== category) setCategory(nextCategory);
    void runSearch(query, nextCategory);
  }

  function handleTabClick(code: string) {
    setCategory(code);
    const nextQuery = normalizeArxivId(query) ? '' : query;
    if (nextQuery !== query) setQuery(nextQuery);
    void runSearch(nextQuery, code);
  }

  return (
    <div className="mx-auto max-w-4xl px-5 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 py-4">
        <div className="flex items-baseline gap-3">
          <span className="text-lg font-semibold tracking-tight text-zinc-900">PaperLens</span>
          <span className="text-sm text-zinc-500">AI Research Paper Assistant</span>
        </div>
        <ConnectButton />
      </header>

      <section className="mt-8">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              id="paper-search"
              name="q"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search research topics or paste an arXiv ID (e.g. 1706.03762)…"
              aria-label="Search research papers"
              className="h-10 w-full rounded-lg border border-zinc-200 bg-white pl-10 pr-4 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
            />
          </div>
          <Button type="submit" variant="default" className="h-10 px-5" disabled={searching}>
            {searching ? 'Searching…' : 'Search'}
          </Button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-1" role="tablist" aria-label="Research domain filter">
          {FILTER_TABS.map((tab) => {
            const active = category === tab.code;
            return (
              <button
                key={tab.code || 'all'}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleTabClick(tab.code)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
      </section>

      <section className="mt-6 space-y-3" aria-label="Discovered research papers">
        {papers.length === 0 && !searching && (
          <div className="rounded-xl border border-zinc-200 bg-white py-12 text-center text-sm text-zinc-500">
            No papers matched your search. Try broader keywords or an arXiv ID like{' '}
            <button
              type="button"
              onClick={() => {
                setQuery('1706.03762');
                setCategory('');
                void runSearch('1706.03762', '');
              }}
              className="font-mono underline text-zinc-900 cursor-pointer"
            >
              1706.03762
            </button>
            .
          </div>
        )}

        {papers.map((paper) => (
          <article
            key={paper.arxivId}
            className="group rounded-xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-300"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-zinc-700">arXiv:{paper.arxivId}</span>
                <span>·</span>
                <span>{paper.published}</span>
                <span>·</span>
                <Badge variant="subtle" className="font-mono">
                  {displayDomain(paper, category)}
                </Badge>
              </div>
              {paper.pdfUrl && (
                <Badge variant="success" className="gap-1">
                  <FileText className="h-3 w-3" />
                  PDF available
                </Badge>
              )}
            </div>

            <h2 className="mt-2 text-base font-semibold leading-snug text-zinc-900">
              <Link
                href={`/paper/${encodeURIComponent(paper.arxivId)}`}
                className="hover:underline"
              >
                {paper.title}
              </Link>
            </h2>

            <p className="mt-1 text-xs text-zinc-500">{formatAuthors(paper.authors)}</p>

            <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-zinc-600">
              {paper.summary}
            </p>

            <div className="mt-4 flex items-center justify-between">
              <Link
                href={`/paper/${encodeURIComponent(paper.arxivId)}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800"
              >
                Open workspace
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <a
                href={paper.pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-zinc-500 hover:text-zinc-900 hover:underline"
              >
                Direct PDF ↗
              </a>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
