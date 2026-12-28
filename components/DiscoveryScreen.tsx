'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileSearch,
  FileText,
  MessageSquareQuote,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { normalizeArxivId } from '../lib/arxiv.ts';
import type { ArxivPaper } from '../lib/arxiv.ts';
import { WalletStatusControl } from './WalletStatusControl.tsx';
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

const SAMPLE_PAPERS = [
  { id: '1706.03762', label: 'Attention Is All You Need' },
  { id: '2005.14165', label: 'GPT-3 Few-Shot Learners' },
  { id: '2305.18290', label: 'Direct Preference Optimization' },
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
    <div className="min-h-screen">
      {/* Minimal Sticky Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-6">
            <Link href="/" className="text-base font-semibold tracking-tight text-zinc-900">
              PaperLens
            </Link>
            <nav className="hidden items-center gap-5 text-xs font-medium text-zinc-500 sm:flex">
              <a href="#how-it-works" className="hover:text-zinc-900">
                How it works
              </a>
              <a href="#discover" className="hover:text-zinc-900">
                Discover papers
              </a>
            </nav>
          </div>
          <WalletStatusControl />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-20">
        {/* Clean Editorial Landing Hero */}
        <section className="border-b border-zinc-200 py-14 sm:py-16">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs text-zinc-600">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Bring your own AI via TensorPass — no subscription or API key needed
            </div>

            <h1 className="mt-5 text-3xl font-semibold tracking-tight text-zinc-900 sm:text-4xl sm:leading-[1.15]">
              Understand any research paper side-by-side with your own AI.
            </h1>

            <p className="mt-4 text-base leading-relaxed text-zinc-600">
              PaperLens searches live arXiv papers, indexes the PDF by section and page number, generates a
              structured 10-section explanation, and lets you ask grounded RAG questions with clickable page
              citations.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 flex max-w-2xl gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                id="paper-search"
                name="q"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search a topic or paste an arXiv ID (e.g. 1706.03762)…"
                aria-label="Search research papers"
                className="h-11 w-full rounded-lg border border-zinc-300 bg-white pl-10 pr-4 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <Button type="submit" variant="default" className="h-11 px-5" disabled={searching}>
              {searching ? 'Searching…' : 'Search'}
            </Button>
          </form>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
            <span>Try directly:</span>
            {SAMPLE_PAPERS.map((sample) => (
              <Link
                key={sample.id}
                href={`/paper/${sample.id}`}
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-zinc-700 transition-colors hover:border-zinc-400 hover:text-zinc-900"
              >
                {sample.label} <span className="font-mono text-zinc-400">({sample.id})</span>
              </Link>
            ))}
          </div>
        </section>

        {/* How It Works — 3 Minimal Steps */}
        <section id="how-it-works" className="border-b border-zinc-200 py-10">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <FileSearch className="h-4 w-4 text-zinc-700" />
                1. Discover &amp; Index PDF
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">
                Search live arXiv papers by topic or ID. PaperLens extracts every page, preserves headings, and
                builds a semantic chunk index automatically.
              </p>
            </div>

            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <BookOpen className="h-4 w-4 text-zinc-700" />
                2. Structured Understanding
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">
                Read the PDF beside a 10-section AI breakdown (overview, methodology, equations, experiments,
                results, limitations) and grounded analysis.
              </p>
            </div>

            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <MessageSquareQuote className="h-4 w-4 text-zinc-700" />
                3. RAG Chat with Citations
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">
                Ask about any equation, table, or assumption. Answers retrieve exact chunks via MCP and render
                clickable page citations that jump the PDF viewer.
              </p>
            </div>
          </div>
        </section>

        {/* Screen 1: Live Paper Discovery List */}
        <section id="discover" className="pt-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">Discover Papers</h2>
              <p className="text-xs text-zinc-500">Select any paper to open its PDF workspace and AI chat</p>
            </div>

            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Research domain filter">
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
          </div>

          {error && <p className="mt-4 text-sm text-red-700">{error}</p>}

          <div className="mt-5 space-y-3" aria-label="Discovered research papers">
            {papers.length === 0 && !searching && (
              <div className="rounded-xl border border-zinc-200 bg-white py-12 text-center text-sm text-zinc-500">
                No papers matched your search. Try broader keywords or open{' '}
                <Link href="/paper/1706.03762" className="font-mono underline text-zinc-900">
                  1706.03762
                </Link>
                .
              </div>
            )}

            {papers.map((paper) => (
              <article
                key={paper.arxivId}
                className="rounded-xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-300"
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

                <h3 className="mt-2 text-base font-semibold leading-snug text-zinc-900">
                  <Link href={`/paper/${encodeURIComponent(paper.arxivId)}`} className="hover:underline">
                    {paper.title}
                  </Link>
                </h3>

                <p className="mt-1 text-xs text-zinc-500">{formatAuthors(paper.authors)}</p>

                <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-zinc-600">{paper.summary}</p>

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
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200 bg-white py-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 text-xs text-zinc-500">
          <span>PaperLens — Open-source AI research assistant</span>
          <span>
            Powered by{' '}
            <a href="https://tensorpass.app" target="_blank" rel="noreferrer" className="underline hover:text-zinc-900">
              TensorPass AI Connect
            </a>{' '}
            &amp; arXiv
          </span>
        </div>
      </footer>
    </div>
  );
}
