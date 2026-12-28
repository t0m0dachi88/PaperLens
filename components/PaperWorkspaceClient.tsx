'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AiChatInline,
  ConnectButton,
  useAiConnect,
} from '@tensorpass/aiconnect-react';
import type { AiModuleHandle, ChatTurn } from '@tensorpass/aiconnect-react';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSearch,
  Loader2,
  MessageSquare,
  RefreshCw,
  Square,
} from 'lucide-react';
import { chatPolicy } from '../lib/chatPolicy.ts';
import {
  ANALYSIS_SECTIONS,
  EXPLANATION_SECTIONS,
  SUGGESTED_PAPER_QUESTIONS,
  buildPaperAnalysisMessages,
  buildPaperExplanationMessages,
  buildWorkspaceChatSystemPrompt,
} from '../lib/prompts.ts';
import { StructuredMarkdown, slugifyHeading } from './StructuredMarkdown.tsx';
import { WalletStatusControl } from './WalletStatusControl.tsx';
import { Badge } from './ui/badge.tsx';
import { Button } from './ui/button.tsx';

export interface ProcessedPaperPayload {
  arxivId: string;
  processingVersion: string;
  contentHash: string;
  title: string;
  authors: string[];
  published: string;
  categories: string[];
  abstract: string;
  paperUrl: string;
  pdfUrl: string;
  source: 'pdf' | 'blood-browser-fallback';
  embeddingProvider: string;
  pageCount: number;
  chunkCount: number;
  sectionNames: string[];
  processedAt: string;
  durationMs: number;
  hasServerLlm: boolean;
  representativeContext: string;
}

type WorkspaceTab = 'explanation' | 'analysis' | 'chat';

interface CitedSource {
  section: string;
  pageStart: number;
  pageEnd: number;
}

function extractCitationsFromTurn(turn: ChatTurn): CitedSource[] {
  const seen = new Map<string, CitedSource>();
  for (const tool of turn.tools) {
    if (tool.call.name !== 'retrieve_paper_chunks' || !tool.result) continue;
    try {
      const parsed = JSON.parse(tool.result) as {
        chunks?: { section?: string; pageStart?: number; pageEnd?: number }[];
      };
      for (const chunk of parsed.chunks ?? []) {
        if (!chunk.section || typeof chunk.pageStart !== 'number') continue;
        const key = `${chunk.section}:${chunk.pageStart}`;
        if (!seen.has(key)) {
          seen.set(key, {
            section: chunk.section,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd ?? chunk.pageStart,
          });
        }
      }
    } catch {
      // Ignore non-JSON error strings.
    }
  }
  return [...seen.values()].slice(0, 6);
}

async function consumeOpenAiSse(
  response: Response,
  onDelta: (chunk: string) => void,
): Promise<void> {
  if (!response.body) {
    throw new Error('Empty streaming response from AI provider.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload) as {
            choices?: { delta?: { content?: string | null } }[];
          };
          const text = json.choices?.[0]?.delta?.content;
          if (text) onDelta(text);
        } catch {
          // Ignore keepalive chunks.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function consumePlainTextStream(
  response: Response,
  onDelta: (chunk: string) => void,
): Promise<void> {
  if (!response.body) {
    throw new Error('Empty streaming response.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (chunk) onDelta(chunk);
    }
  } finally {
    reader.releaseLock();
  }
}

export function PaperWorkspaceClient({
  arxivId,
  initialMeta,
}: {
  arxivId: string;
  initialMeta: {
    title: string;
    authors: string[];
    published: string;
    categories: string[];
    pdfUrl: string;
    paperUrl: string;
  } | null;
}) {
  const { client, state } = useAiConnect();
  const isConnected = state.status === 'connected';

  const [paper, setPaper] = useState<ProcessedPaperPayload | null>(null);
  const [processing, setProcessing] = useState(true);
  const [processError, setProcessError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('explanation');
  const [page, setPage] = useState(1);

  const [explanationMd, setExplanationMd] = useState('');
  const [analysisMd, setAnalysisMd] = useState('');
  const [generatingMode, setGeneratingMode] = useState<'explanation' | 'analysis' | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const chatRef = useRef<AiModuleHandle>(null);
  const explanationScrollRef = useRef<HTMLDivElement>(null);

  const loadProcessedPaper = useCallback(async () => {
    setProcessing(true);
    setProcessError(null);
    try {
      const response = await fetch(`/api/paper/${encodeURIComponent(arxivId)}/process`);
      const data = (await response.json()) as ProcessedPaperPayload & { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? `Paper processing failed (${response.status})`);
      }
      setPaper(data);
    } catch (err) {
      setProcessError(err instanceof Error ? err.message : 'Failed to process paper PDF.');
    } finally {
      setProcessing(false);
    }
  }, [arxivId]);

  useEffect(() => {
    void loadProcessedPaper();
  }, [loadProcessedPaper]);

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setGeneratingMode(null);
  }, []);

  const runGeneration = useCallback(
    async (mode: 'explanation' | 'analysis') => {
      if (!paper) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setGeneratingMode(mode);
      setGenError(null);
      if (mode === 'explanation') setExplanationMd('');
      else setAnalysisMd('');

      const append = (delta: string) => {
        if (mode === 'explanation') {
          setExplanationMd((prev) => prev + delta);
        } else {
          setAnalysisMd((prev) => prev + delta);
        }
      };

      try {
        // Primary: stream through the visitor's connected AI Wallet (zero server cost).
        if (isConnected) {
          const input = {
            arxivId: paper.arxivId,
            title: paper.title,
            authors: paper.authors,
            published: paper.published,
            contextText: paper.representativeContext,
          };
          const messages = mode === 'analysis'
            ? buildPaperAnalysisMessages(input)
            : buildPaperExplanationMessages(input);

          const response = await client.fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              stream: true,
              temperature: 0.2,
              messages,
            }),
            signal: controller.signal,
          });
          if (!response.ok) {
            const detail = await response.text().catch(() => '');
            throw new Error(`AI Wallet returned HTTP ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`);
          }
          await consumeOpenAiSse(response, append);
          return;
        }

        // Fallback: optional server-side configurable LLM provider when LLM_API_KEY is configured.
        if (paper.hasServerLlm) {
          const response = await fetch(`/api/paper/${encodeURIComponent(paper.arxivId)}/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode }),
            signal: controller.signal,
          });
          if (!response.ok) {
            const errJson = (await response.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error ?? `Generation failed (${response.status})`);
          }
          await consumePlainTextStream(response, append);
          return;
        }

        setGenError('Connect your AI account using the button above to generate the explanation.');
      } catch (err) {
        if (controller.signal.aborted) return;
        setGenError(err instanceof Error ? err.message : 'Generation failed.');
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setGeneratingMode(null);
        }
      }
    },
    [client, isConnected, paper],
  );

  // Clean up any active stream on unmount.
  useEffect(() => () => abortRef.current?.abort(), []);

  const totalPages = paper?.pageCount ?? 1;
  const clampedPage = Math.min(Math.max(page, 1), totalPages);

  const jumpToPage = useCallback(
    (nextPage: number) => {
      setPage(Math.min(Math.max(nextPage, 1), Math.max(totalPages, 1)));
    },
    [totalPages],
  );

  const scrollToHeading = useCallback((headingTitle: string) => {
    const id = `sec-${slugifyHeading(headingTitle)}`;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const workspaceSystemPrompt = useMemo(() => {
    if (!paper) return chatPolicy.instructions;
    return buildWorkspaceChatSystemPrompt({
      arxivId: paper.arxivId,
      title: paper.title,
      authors: paper.authors,
      published: paper.published,
      pageCount: paper.pageCount,
      sections: paper.sectionNames,
    });
  }, [paper]);

  const renderToolResults = useCallback(
    (turn: ChatTurn) => {
      const citations = extractCitationsFromTurn(turn);
      if (citations.length === 0) return null;
      return (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2">
          <span className="text-[11px] font-medium text-zinc-500">Sources:</span>
          {citations.map((src, idx) => (
            <button
              key={`${src.section}-${src.pageStart}-${idx}`}
              type="button"
              onClick={() => jumpToPage(src.pageStart)}
              className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-700 transition-colors hover:border-zinc-400 hover:bg-zinc-100 cursor-pointer"
              title="Jump PDF viewer to this page"
            >
              {src.section} · p. {src.pageStart}
              {src.pageEnd > src.pageStart ? `–${src.pageEnd}` : ''}
            </button>
          ))}
        </div>
      );
    },
    [jumpToPage],
  );

  const title = paper?.title ?? initialMeta?.title ?? `arXiv:${arxivId}`;
  const authors = paper?.authors ?? initialMeta?.authors ?? [];
  const published = paper?.published ?? initialMeta?.published ?? '';
  const categories = paper?.categories ?? initialMeta?.categories ?? [];
  const pdfUrl = paper?.pdfUrl ?? initialMeta?.pdfUrl ?? `https://arxiv.org/pdf/${arxivId}.pdf`;
  const pdfIframeSrc = `/api/paper/${encodeURIComponent(arxivId)}/pdf#page=${clampedPage}&view=FitH`;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1520px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Discovery
            </Link>
            <span className="text-zinc-300">/</span>
            <span className="shrink-0 font-mono text-xs text-zinc-600">arXiv:{arxivId}</span>
            <h1 className="truncate text-sm font-semibold text-zinc-900 max-w-md lg:max-w-xl" title={title}>
              {title}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            {processing ? (
              <Badge variant="subtle" className="gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin" />
                Indexing PDF…
              </Badge>
            ) : paper ? (
              <Badge variant="success">
                {paper.pageCount} pages · {paper.chunkCount} chunks
              </Badge>
            ) : null}
            <WalletStatusControl />
          </div>
        </div>
      </header>

      {processError && (
        <div className="mx-auto mt-4 w-full max-w-[1520px] px-4">
          <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <span>{processError}</span>
            <Button size="sm" onClick={() => void loadProcessedPaper()}>
              Retry
            </Button>
          </div>
        </div>
      )}

      <div className="mx-auto grid w-full max-w-[1520px] flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        {/* LEFT PANE: Paper info + PDF Viewer + Page Navigation */}
        <section
          aria-label="Paper PDF Viewer"
          className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white lg:col-span-6 lg:h-[calc(100vh-88px)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5">
            <div className="min-w-0 text-xs text-zinc-500">
              {authors.length > 0 && (
                <span className="truncate block max-w-xs sm:max-w-sm">
                  {authors.slice(0, 3).join(', ')}
                  {authors.length > 3 ? ' et al.' : ''}
                  {published ? ` · ${published}` : ''}
                  {categories[0] ? ` · ${categories[0]}` : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={clampedPage <= 1}
                onClick={() => jumpToPage(clampedPage - 1)}
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <label className="flex items-center gap-1 text-xs text-zinc-600">
                <span>Page</span>
                <input
                  id="pdf-page-input"
                  name="page"
                  type="number"
                  min={1}
                  max={totalPages}
                  value={clampedPage}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 1) jumpToPage(n);
                  }}
                  className="h-7 w-12 rounded border border-zinc-200 px-1.5 text-center font-mono text-xs text-zinc-900"
                />
                <span>/ {totalPages}</span>
              </label>
              <Button
                size="sm"
                variant="outline"
                disabled={clampedPage >= totalPages}
                onClick={() => jumpToPage(clampedPage + 1)}
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <a
                href={pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-1 inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                title="Open PDF in new tab"
              >
                PDF
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          <div className="relative flex-1 bg-zinc-100 min-h-[520px]">
            <iframe
              key={pdfIframeSrc}
              src={pdfIframeSrc}
              title={`PDF Viewer for ${title}`}
              className="h-full w-full border-0"
            />
          </div>
        </section>

        {/* RIGHT PANE: Explanation | Analysis | AI Chat */}
        <section
          aria-label="AI Understanding and Research Chat"
          className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white lg:col-span-6 lg:h-[calc(100vh-88px)]"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2">
            <div className="flex items-center gap-1" role="tablist" aria-label="Workspace mode">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'explanation'}
                onClick={() => setActiveTab('explanation')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'explanation'
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Explanation
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'analysis'}
                onClick={() => setActiveTab('analysis')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'analysis'
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                <FileSearch className="h-3.5 w-3.5" />
                Analysis
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'chat'}
                onClick={() => setActiveTab('chat')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'chat'
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                AI Chat
              </button>
            </div>

            {activeTab !== 'chat' && (
              <div className="flex items-center gap-1.5">
                {generatingMode === activeTab ? (
                  <Button size="sm" variant="outline" onClick={stopGeneration}>
                    <Square className="h-3 w-3" />
                    Stop
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={processing || !paper}
                    onClick={() => void runGeneration(activeTab)}
                  >
                    <RefreshCw className="h-3 w-3" />
                    {activeTab === 'explanation'
                      ? explanationMd
                        ? 'Regenerate'
                        : 'Generate explanation'
                      : analysisMd
                        ? 'Regenerate'
                        : 'Generate analysis'}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* TAB 1: 10-SECTION EXPLANATION */}
          {activeTab === 'explanation' && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <nav
                aria-label="Explanation sections"
                className="flex flex-wrap gap-1 border-b border-zinc-100 bg-zinc-50/70 px-3 py-2"
              >
                {EXPLANATION_SECTIONS.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => scrollToHeading(`${sec.number}. ${sec.title}`)}
                    className="rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900 cursor-pointer"
                  >
                    {sec.number}. {sec.title}
                  </button>
                ))}
              </nav>

              <div ref={explanationScrollRef} className="flex-1 overflow-y-auto px-5 py-4">
                {genError && (
                  <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    {genError}
                  </div>
                )}

                {explanationMd ? (
                  <StructuredMarkdown markdown={explanationMd} />
                ) : generatingMode === 'explanation' ? (
                  <div className="flex items-center gap-2 py-12 text-sm text-zinc-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating 10-section explanation from processed PDF chunks…
                  </div>
                ) : (
                  <div className="py-10 text-center">
                    <p className="text-sm font-medium text-zinc-900">
                      Structured 10-Section Paper Explanation
                    </p>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-500">
                      Covers Simple Overview, Research Problem, Objectives, Methodology, Technical Concepts,
                      Equations, Experiments, Results, Limitations, and Conclusion — grounded with section and page
                      citations.
                    </p>
                    <div className="mt-5 flex justify-center gap-2">
                      {!isConnected && !paper?.hasServerLlm ? (
                        <ConnectButton />
                      ) : (
                        <Button
                          variant="default"
                          disabled={processing || !paper}
                          onClick={() => void runGeneration('explanation')}
                        >
                          {processing ? 'Indexing PDF…' : 'Generate 10-section explanation'}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: GROUNDED PAPER ANALYSIS */}
          {activeTab === 'analysis' && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <nav
                aria-label="Analysis sections"
                className="flex flex-wrap gap-1 border-b border-zinc-100 bg-zinc-50/70 px-3 py-2"
              >
                {ANALYSIS_SECTIONS.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => scrollToHeading(sec.title)}
                    className="rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900 cursor-pointer"
                  >
                    {sec.title}
                  </button>
                ))}
              </nav>

              <div className="flex-1 overflow-y-auto px-5 py-4">
                {genError && (
                  <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    {genError}
                  </div>
                )}

                {analysisMd ? (
                  <StructuredMarkdown markdown={analysisMd} />
                ) : generatingMode === 'analysis' ? (
                  <div className="flex items-center gap-2 py-12 text-sm text-zinc-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Analyzing contributions, findings, limitations, and future directions…
                  </div>
                ) : (
                  <div className="py-10 text-center">
                    <p className="text-sm font-medium text-zinc-900">Grounded Paper Analysis</p>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-500">
                      Extracts key contributions, main findings, core technical concepts, acknowledged limitations,
                      and potential future research directions directly from this paper.
                    </p>
                    <div className="mt-5 flex justify-center gap-2">
                      {!isConnected && !paper?.hasServerLlm ? (
                        <ConnectButton />
                      ) : (
                        <Button
                          variant="default"
                          disabled={processing || !paper}
                          onClick={() => void runGeneration('analysis')}
                        >
                          {processing ? 'Indexing PDF…' : 'Generate paper analysis'}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3 (SCREEN 3): RAG AI RESEARCH CHAT */}
          <div className={activeTab === 'chat' ? 'flex-1 overflow-hidden' : 'hidden'}>
            <AiChatInline
              ref={chatRef}
              mcp="/api/mcp"
              system={workspaceSystemPrompt}
              guards={chatPolicy}
              title={`Chat · arXiv:${arxivId}`}
              intro="Ask any question about this paper. Relevant PDF chunks are retrieved with section and page citations."
              placeholder="Ask about methodology, equations, Table 2, limitations…"
              suggestions={[...SUGGESTED_PAPER_QUESTIONS]}
              toolLabels={{
                retrieve_paper_chunks: 'Retrieving relevant PDF chunks',
                get_paper_outline: 'Reading paper outline',
                read_paper_section: 'Reading paper section',
                search_papers: 'Searching arXiv',
                list_research_categories: 'Checking categories',
              }}
              renderToolResults={renderToolResults}
              credit
            />
          </div>
        </section>
      </div>
    </div>
  );
}
