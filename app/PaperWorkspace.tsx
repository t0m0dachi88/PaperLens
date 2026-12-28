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
import { RESEARCH_CATEGORIES } from '../lib/arxiv.ts';
import type { ArxivPaper, SortOption } from '../lib/arxiv.ts';
import { chatPolicy } from '../lib/chatPolicy.ts';

interface OutlineSection {
  index: number;
  level: number;
  heading: string;
  charCount: number;
  preview: string;
}

interface ScrapedOutline {
  arxivId: string;
  title: string;
  extractor: 'blood-browser' | 'html-fallback';
  durationMs: number;
  totalChars: number;
  sections: OutlineSection[];
}

const FEATURED_IDS = [
  { id: '1706.03762', label: '1706.03762 · Attention Is All You Need' },
  { id: '2005.14165', label: '2005.14165 · GPT-3 Few-Shot Learners' },
  { id: '2305.18290', label: '2305.18290 · Direct Preference Optimization' },
];

function createClient() {
  return new AiConnect({ siteKey: process.env.NEXT_PUBLIC_TENSORPASS_SITE_KEY });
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
  const [sort, setSort] = useState<SortOption>('relevance');
  const [papers, setPapers] = useState<ArxivPaper[]>(initialPapers);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [outlines, setOutlines] = useState<Record<string, ScrapedOutline>>({});
  const [scrapingId, setScrapingId] = useState<string | null>(null);
  const [scrapeError, setScrapeError] = useState<Record<string, string>>({});

  const chatRef = useRef<AiModuleHandle>(null);

  async function runSearch(nextQuery: string, nextCategory: string, nextSort: SortOption) {
    setSearching(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams();
      if (nextQuery.trim()) params.set('q', nextQuery.trim());
      if (nextCategory) params.set('category', nextCategory);
      params.set('sort', nextSort);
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
    void runSearch(query, category, sort);
  }

  function handleCategoryClick(code: string) {
    const next = category === code ? '' : code;
    setCategory(next);
    void runSearch(query, next, sort);
  }

  function handleQuickLoad(arxivId: string) {
    setQuery(arxivId);
    setCategory('');
    void runSearch(arxivId, '', sort);
  }

  async function handleScrapeOutline(arxivId: string) {
    setScrapingId(arxivId);
    setScrapeError((prev) => ({ ...prev, [arxivId]: '' }));
    try {
      const response = await fetch(`/api/paper/${encodeURIComponent(arxivId)}`);
      const data = (await response.json()) as ScrapedOutline & { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? `Scrape failed (${response.status})`);
      }
      setOutlines((prev) => ({ ...prev, [arxivId]: data }));
    } catch (error) {
      setScrapeError((prev) => ({
        ...prev,
        [arxivId]: error instanceof Error ? error.message : 'Could not scrape outline',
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
            <div className="brand-row">
              <span className="brand-name">PaperLens</span>
              <span className="pill pill-accent">TensorPass AI Connect</span>
              <span className="pill pill-blood">Blood Browser MCP Scraper</span>
            </div>
            <p className="subtitle">
              Search live arXiv papers, scrape full sections to Markdown with Blood Browser, or drop any PDF —
              powered by your own ChatGPT, Claude, Gemini, or OpenRouter account.
            </p>
          </div>
          <ConnectButton />
        </header>

        <div className="workspace-grid">
          <main>
            <section className="search-panel" aria-label="Search arXiv papers">
              <form className="search-form" onSubmit={handleSubmit}>
                <input
                  type="search"
                  className="search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search topic (e.g. model context protocol) or paste an arXiv ID like 1706.03762…"
                  aria-label="Search arXiv query or paper ID"
                />
                <select
                  className="select"
                  value={sort}
                  aria-label="Sort papers"
                  onChange={(e) => {
                    const nextSort = e.target.value as SortOption;
                    setSort(nextSort);
                    void runSearch(query, category, nextSort);
                  }}
                >
                  <option value="relevance">Most relevant</option>
                  <option value="submittedDate">Newest submitted</option>
                  <option value="lastUpdatedDate">Recently updated</option>
                </select>
                <button type="submit" className="btn btn-primary" disabled={searching}>
                  {searching ? 'Searching…' : 'Search arXiv'}
                </button>
              </form>

              <div className="chip-row" role="group" aria-label="Filter by arXiv category">
                <button
                  type="button"
                  className={`chip ${category === '' ? 'chip-active' : ''}`}
                  onClick={() => handleCategoryClick('')}
                >
                  All CS/AI
                </button>
                {RESEARCH_CATEGORIES.map((cat) => (
                  <button
                    key={cat.code}
                    type="button"
                    className={`chip ${category === cat.code ? 'chip-active' : ''}`}
                    onClick={() => handleCategoryClick(cat.code)}
                    title={cat.label}
                  >
                    {cat.code}
                  </button>
                ))}
              </div>

              <div className="quick-bar">
                <span>Quick load:</span>
                {FEATURED_IDS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="chip"
                    onClick={() => handleQuickLoad(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            {searchError && <div className="error-banner">{searchError}</div>}

            <section className="paper-list" aria-label="Search results">
              {papers.length === 0 && !searching && (
                <div className="paper-card">
                  <p className="subtitle">No papers matched that query. Try broader keywords or paste an arXiv ID.</p>
                </div>
              )}

              {papers.map((paper) => {
                const outline = outlines[paper.arxivId];
                const isScraping = scrapingId === paper.arxivId;
                const err = scrapeError[paper.arxivId];

                return (
                  <article key={paper.arxivId} className="paper-card">
                    <div className="paper-meta">
                      <span className="pill mono">arXiv:{paper.arxivId}</span>
                      <span>Published {paper.published}</span>
                      {paper.categories.slice(0, 3).map((cat) => (
                        <span key={cat} className="pill mono">{cat}</span>
                      ))}
                    </div>

                    <h2 className="paper-title">{paper.title}</h2>
                    <div className="paper-authors">
                      {paper.authors.join(', ')}
                      {paper.authors.length >= 8 ? ' et al.' : ''}
                    </div>
                    <p className="paper-summary">{paper.summary}</p>

                    <div className="paper-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-accent"
                        onClick={() =>
                          askAi(
                            `Read the outline and key sections of arXiv:${paper.arxivId} ("${paper.title}"), then summarize its core contribution, methodology, and main results.`,
                          )
                        }
                      >
                        Explain with AI
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isScraping}
                        onClick={() => void handleScrapeOutline(paper.arxivId)}
                      >
                        {isScraping
                          ? 'Scraping with Blood Browser…'
                          : outline
                            ? `Re-scrape Outline (${outline.sections.length} sections)`
                            : 'Scrape Outline (Blood Browser)'}
                      </button>
                      <a
                        className="btn btn-sm"
                        href={paper.paperUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        arXiv
                      </a>
                      <a
                        className="btn btn-sm"
                        href={paper.pdfUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        PDF
                      </a>
                    </div>

                    {err && <div className="error-banner">{err}</div>}

                    {outline && (
                      <div className="outline-box">
                        <div className="outline-head">
                          <span>
                            Scraped <strong>{outline.sections.length}</strong> sections (
                            {outline.totalChars.toLocaleString()} chars) via{' '}
                            <code className="mono">{outline.extractor}</code> in{' '}
                            <strong>{outline.durationMs} ms</strong>
                          </span>
                          <span>Click any section to ask AI</span>
                        </div>
                        <div className="section-chips">
                          {outline.sections.slice(0, 18).map((sec) => (
                            <button
                              key={sec.index}
                              type="button"
                              className="section-btn"
                              onClick={() =>
                                askAi(
                                  `Read section "${sec.heading}" (index ${sec.index}) of arXiv:${paper.arxivId} and explain the key details clearly.`,
                                )
                              }
                            >
                              {sec.index}. {sec.heading}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          </main>

          <aside className="chat-column" aria-label="PaperLens AI Connect Assistant">
            <div className="chat-card">
              <AiChatInline
                ref={chatRef}
                mcp="/api/mcp"
                system={chatPolicy.instructions}
                guards={chatPolicy}
                attachments={{}}
                title="Ask PaperLens AI"
                intro="Ask about any arXiv paper, compare methods, or drop a research PDF / equation screenshot."
                placeholder="Ask about a paper, arXiv ID, or drop a PDF…"
                suggestions={chatPolicy.sampleQuestions}
                toolLabels={{
                  list_research_categories: 'Checking research categories',
                  search_papers: 'Searching live arXiv papers',
                  get_paper_outline: 'Scraping full paper outline with Blood Browser',
                  read_paper_section: 'Reading scraped paper section',
                }}
                credit
              />
            </div>

            <div className="helper-note">
              <strong>How this works:</strong> Your own AI calls PaperLens&apos;s stateless MCP server at{' '}
              <code>/api/mcp</code>, which searches arXiv and uses{' '}
              <strong>Blood Browser</strong> (a 26 MB zero-Chromium headless browser) to convert full papers into clean
              Markdown sections on demand.
              <div className="discovery-row">
                <a className="pill mono" href="/mcp/server-card" target="_blank" rel="noreferrer">
                  /mcp/server-card
                </a>
                <a className="pill mono" href="/.well-known/ai-catalog.json" target="_blank" rel="noreferrer">
                  /.well-known/ai-catalog.json
                </a>
                <span className="pill mono">POST /api/mcp</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </AiConnectProvider>
  );
}
