'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AiConnect } from '@tensorpass/aiconnect';
import {
  AiChatInline,
  AiConnectProvider,
  ConnectButton,
} from '@tensorpass/aiconnect-react';
import type { AiModuleHandle } from '@tensorpass/aiconnect-react';
import '@tensorpass/aiconnect-react/styles.css';
import { normalizeArxivId } from '../lib/arxiv.ts';
import type { ArxivPaper } from '../lib/arxiv.ts';
import { chatPolicy } from '../lib/chatPolicy.ts';

interface OutlineSection {
  index: number;
  level: number;
  heading: string;
}

interface ScrapedOutline {
  arxivId: string;
  extractor: 'blood-browser' | 'html-fallback';
  htmlIncomplete?: boolean;
  durationMs: number;
  sections: OutlineSection[];
}

const FILTER_TABS = [
  { code: '', label: 'All' },
  { code: 'cs.AI', label: 'AI' },
  { code: 'cs.LG', label: 'ML' },
  { code: 'cs.CL', label: 'NLP' },
  { code: 'cs.DC', label: 'Systems' },
  { code: 'cs.CV', label: 'Vision' },
] as const;

function createClient() {
  return new AiConnect({ siteKey: process.env.NEXT_PUBLIC_TENSORPASS_SITE_KEY });
}

function formatAuthors(authors: string[]): string {
  if (authors.length <= 3) return authors.join(', ');
  return `${authors.slice(0, 3).join(', ')} et al.`;
}

function displayCategory(paper: ArxivPaper, activeCategory: string): string | null {
  if (activeCategory && paper.categories.includes(activeCategory)) {
    return activeCategory;
  }
  return paper.categories[0] ?? null;
}

export function PaperWorkspace({
  initialPapers,
  initialQuery,
}: {
  initialPapers: ArxivPaper[];
  initialQuery: string;
}) {
  const [client] = useState(createClient);
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<string>('');
  const [papers, setPapers] = useState<ArxivPaper[]>(initialPapers);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [outlines, setOutlines] = useState<Record<string, ScrapedOutline>>({});
  const [openOutlineId, setOpenOutlineId] = useState<string | null>(null);
  const [showSubsections, setShowSubsections] = useState<Record<string, boolean>>({});
  const [scrapingId, setScrapingId] = useState<string | null>(null);
  const [scrapeError, setScrapeError] = useState<Record<string, string>>({});

  const chatRef = useRef<AiModuleHandle>(null);

  async function runSearch(nextQuery: string, nextCategory: string) {
    setSearching(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams();
      if (nextQuery.trim()) params.set('q', nextQuery.trim());
      if (nextCategory) params.set('category', nextCategory);
      params.set('limit', '6');

      const response = await fetch(`/api/papers?${params.toString()}`);
      const data = (await response.json()) as { papers?: ArxivPaper[]; error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? `Search failed (${response.status})`);
      }
      setPapers(data.papers ?? []);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // Searching an exact arXiv ID should not look filtered by a stale category tab.
    const nextCategory = normalizeArxivId(query) ? '' : category;
    if (nextCategory !== category) {
      setCategory(nextCategory);
    }
    void runSearch(query, nextCategory);
  }

  function handleTabClick(code: string) {
    setCategory(code);
    // If an exact arXiv ID is in the search box, clear it so switching tabs browses that category.
    const nextQuery = normalizeArxivId(query) ? '' : query;
    if (nextQuery !== query) {
      setQuery(nextQuery);
    }
    void runSearch(nextQuery, code);
  }

  async function handleToggleOutline(arxivId: string) {
    if (openOutlineId === arxivId) {
      setOpenOutlineId(null);
      return;
    }
    if (outlines[arxivId]) {
      setOpenOutlineId(arxivId);
      return;
    }
    setScrapingId(arxivId);
    setScrapeError((prev) => ({ ...prev, [arxivId]: '' }));
    try {
      const response = await fetch(`/api/paper/${encodeURIComponent(arxivId)}`);
      const data = (await response.json()) as ScrapedOutline & { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? `Scrape failed (${response.status})`);
      }
      setOutlines((prev) => ({ ...prev, [arxivId]: data }));
      setOpenOutlineId(arxivId);
    } catch (error) {
      setScrapeError((prev) => ({
        ...prev,
        [arxivId]: error instanceof Error ? error.message : 'Could not load outline',
      }));
    } finally {
      setScrapingId(null);
    }
  }

  function askAi(prompt: string) {
    chatRef.current?.ask(prompt);
  }

  return (
    <AiConnectProvider client={client} locale="en">
      <div className="shell">
        <header className="header">
          <div className="brand">
            <span className="brand-name">PaperLens</span>
            <span className="brand-tagline">Search &amp; read arXiv papers with your own AI</span>
          </div>
          <ConnectButton />
        </header>

        <div className="layout">
          <main>
            <form className="search-bar" onSubmit={handleSubmit}>
              <input
                id="paper-search"
                name="q"
                type="search"
                className="search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search arXiv topic or paste ID (e.g. 1706.03762)…"
                aria-label="Search arXiv papers"
              />
              <button type="submit" className="btn btn-primary" disabled={searching}>
                {searching ? 'Searching…' : 'Search'}
              </button>
            </form>

            <div className="filter-tabs" role="tablist" aria-label="Category filter">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.code || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={category === tab.code}
                  className={`tab ${category === tab.code ? 'tab-active' : ''}`}
                  onClick={() => handleTabClick(tab.code)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {searchError && <p className="error-text">{searchError}</p>}

            <section className="paper-list" aria-label="Papers">
              {papers.length === 0 && !searching && (
                <div className="empty-state">No papers found. Try another keyword or an arXiv ID like 1706.03762.</div>
              )}

              {papers.map((paper) => {
                const outline = outlines[paper.arxivId];
                const isOpen = openOutlineId === paper.arxivId && Boolean(outline);
                const isScraping = scrapingId === paper.arxivId;
                const err = scrapeError[paper.arxivId];
                const catLabel = displayCategory(paper, category);

                const topLevel = outline ? outline.sections.filter((s) => s.level <= 2) : [];
                const subCount = outline ? outline.sections.length - topLevel.length : 0;
                const expanded = Boolean(showSubsections[paper.arxivId]);
                const visibleSections = outline
                  ? (expanded || topLevel.length === 0 ? outline.sections : topLevel)
                  : [];

                return (
                  <article key={paper.arxivId} className="paper-card">
                    <div className="paper-meta">
                      <span className="mono">{paper.arxivId}</span>
                      <span>·</span>
                      <span>{paper.published.slice(0, 4)}</span>
                      {catLabel && (
                        <>
                          <span>·</span>
                          <span className="mono">{catLabel}</span>
                        </>
                      )}
                    </div>

                    <h2 className="paper-title">{paper.title}</h2>
                    <div className="paper-authors">{formatAuthors(paper.authors)}</div>
                    <p className="paper-summary">{paper.summary}</p>

                    <div className="paper-actions">
                      <button
                        type="button"
                        className="btn btn-xs btn-primary"
                        onClick={() =>
                          askAi(
                            `Read the outline and key sections of arXiv:${paper.arxivId} ("${paper.title}") and summarize its contribution, method, and results.`,
                          )
                        }
                      >
                        Ask AI
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        disabled={isScraping}
                        onClick={() => void handleToggleOutline(paper.arxivId)}
                      >
                        {isScraping ? 'Loading…' : isOpen ? 'Hide outline' : 'Outline'}
                      </button>
                      <a
                        className="text-link"
                        href={paper.pdfUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        PDF ↗
                      </a>
                    </div>

                    {err && <p className="error-text">{err}</p>}

                    {isOpen && outline && (
                      <div className="outline-box">
                        <div className="outline-meta">
                          {outline.sections.length} sections · scraped with {outline.extractor} ({outline.durationMs} ms)
                          {outline.htmlIncomplete
                            ? ' · HTML looks partial (drop PDF in chat for full text)'
                            : ' — click a section to ask AI'}
                        </div>
                        <div className="section-list">
                          {visibleSections.map((sec) => (
                            <button
                              key={sec.index}
                              type="button"
                              className={`section-pill ${sec.level >= 3 ? 'section-pill-sub' : ''}`}
                              onClick={() =>
                                askAi(
                                  `Call read_paper_section directly for arXiv:${paper.arxivId} with section "${sec.index}" ("${sec.heading}") and explain it clearly.`,
                                )
                              }
                            >
                              {sec.heading}
                            </button>
                          ))}
                          {subCount > 0 && (
                            <button
                              type="button"
                              className="section-toggle"
                              onClick={() =>
                                setShowSubsections((prev) => ({ ...prev, [paper.arxivId]: !expanded }))
                              }
                            >
                              {expanded ? 'Hide subsections' : `+${subCount} subsections`}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          </main>

          <aside className="chat-sticky" aria-label="PaperLens AI Assistant">
            <div className="chat-frame">
              <AiChatInline
                ref={chatRef}
                mcp="/api/mcp"
                system={chatPolicy.instructions}
                guards={chatPolicy}
                attachments={{}}
                title="PaperLens AI"
                intro="Ask about any paper or drop a PDF to analyze it with your own AI."
                placeholder="Ask about a paper or drop a PDF…"
                suggestions={chatPolicy.sampleQuestions}
                toolLabels={{
                  list_research_categories: 'Checking categories',
                  search_papers: 'Searching arXiv',
                  get_paper_outline: 'Reading paper outline',
                  read_paper_section: 'Reading paper section',
                }}
                credit
              />
            </div>
          </aside>
        </div>
      </div>
    </AiConnectProvider>
  );
}
