// Full Vercel-compatible PDF processing & RAG pipeline:
//   Paper PDF -> Per-page Text Extraction (pdfjs-dist) -> Document Cleaning ->
//   Heading-Aware Semantic Chunking -> Embedding Generation -> Vector + Hybrid Retrieval
//
// Falls back cleanly to existing Blood Browser scraper if a PDF is unavailable or fails parsing,
// and caches processed documents keyed by arxivId + PROCESSING_VERSION + contentHash.

import { createHash } from 'node:crypto';
import { fetchArxivMetadataById, normalizeArxivId } from './arxiv.ts';
import type { ArxivPaper } from './arxiv.ts';
import { scrapeArxivPaper } from './bloodScraper.ts';
import { getEmbeddingProvider, hybridRankChunks } from './embeddings.ts';
import type { EmbeddingProvider } from './embeddings.ts';

export const PROCESSING_VERSION = 'pdf-rag-v1';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const TARGET_CHUNK_CHARS = 1_100;
const OVERLAP_CHARS = 160;
const MAX_CACHED_PAPERS = 25;

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface PaperChunk {
  id: string;
  index: number;
  section: string;
  pageStart: number;
  pageEnd: number;
  text: string;
  charCount: number;
  tokenEstimate: number;
  embedding: number[];
}

export interface ProcessedPaper {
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
  sectionNames: string[];
  chunks: PaperChunk[];
  processedAt: string;
  durationMs: number;
}

export interface RetrievedChunk {
  id: string;
  section: string;
  pageStart: number;
  pageEnd: number;
  score: number;
  text: string;
}

const globalForRag = globalThis as typeof globalThis & {
  __paperLensProcessedCache?: Map<string, ProcessedPaper>;
};

function getProcessedCache(): Map<string, ProcessedPaper> {
  if (!globalForRag.__paperLensProcessedCache) {
    globalForRag.__paperLensProcessedCache = new Map();
  }
  return globalForRag.__paperLensProcessedCache;
}

export function clearProcessedPaperCache(): void {
  getProcessedCache().clear();
}

export function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    // Rejoin hyphenated line breaks typical of two-column academic PDFs.
    .replace(/([a-zA-Z])-\n([a-zA-Z])/g, '$1$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const NUMBERED_HEADING = /^(?:(?:\d+(?:\.\d+)*|[IVX]+|[A-Z])\.?\s+)([A-Z][A-Za-z0-9 ,:/()\-]{2,70})$/;
const NAMED_HEADING = /^(Abstract|Introduction|Background|Related Work|Preliminaries|Methodology|Method|Methods|Approach|Model Architecture|Architecture|Experiments|Experimental Setup|Evaluation|Results|Discussion|Ablation Study|Limitations|Conclusion|Conclusions|Acknowledgments|Acknowledgements|References|Appendix)$/i;

export function detectHeading(line: string): string | null {
  const trimmed = line.trim();
  if (trimmed.length < 3 || trimmed.length > 80) return null;
  if (/[.!?]$/.test(trimmed)) return null;
  if (NAMED_HEADING.test(trimmed)) return trimmed;
  if (NUMBERED_HEADING.test(trimmed)) return trimmed;
  return null;
}

export interface RawSectionSpan {
  section: string;
  pageStart: number;
  pageEnd: number;
  text: string;
}

export function splitPagesIntoSections(pages: readonly ExtractedPage[]): RawSectionSpan[] {
  const spans: RawSectionSpan[] = [];
  let currentSection = 'Abstract & Overview';
  let pageStart = pages[0]?.pageNumber ?? 1;
  let pageEnd = pageStart;
  let buffer: string[] = [];

  const flush = () => {
    const text = cleanExtractedText(buffer.join('\n'));
    if (text.length >= 40) {
      spans.push({ section: currentSection, pageStart, pageEnd, text });
    }
    buffer = [];
  };

  for (const page of pages) {
    const cleaned = cleanExtractedText(page.text);
    const lines = cleaned.split('\n');
    for (const line of lines) {
      const heading = detectHeading(line);
      if (heading) {
        flush();
        currentSection = heading;
        pageStart = page.pageNumber;
        pageEnd = page.pageNumber;
      } else {
        if (buffer.length === 0) {
          pageStart = page.pageNumber;
        }
        pageEnd = page.pageNumber;
        buffer.push(line);
      }
    }
  }
  flush();
  return spans;
}

export function chunkSectionSpans(
  spans: readonly RawSectionSpan[],
  targetChars = TARGET_CHUNK_CHARS,
  overlapChars = OVERLAP_CHARS,
): Omit<PaperChunk, 'embedding'>[] {
  const chunks: Omit<PaperChunk, 'embedding'>[] = [];

  for (const span of spans) {
    const paragraphs = span.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let current = '';

    const pushChunk = (text: string) => {
      const cleaned = text.trim();
      if (cleaned.length < 30) return;
      const index = chunks.length;
      chunks.push({
        id: `chunk-${index + 1}`,
        index,
        section: span.section,
        pageStart: span.pageStart,
        pageEnd: span.pageEnd,
        text: cleaned,
        charCount: cleaned.length,
        tokenEstimate: Math.ceil(cleaned.length / 4),
      });
    };

    for (const para of paragraphs) {
      if (current.length + para.length + 2 <= targetChars) {
        current = current ? `${current}\n\n${para}` : para;
        continue;
      }

      if (current) {
        pushChunk(current);
        const tail = current.slice(-overlapChars).trim();
        current = tail ? `${tail}\n\n${para}` : para;
      } else {
        current = para;
      }

      // Slice oversized single paragraphs cleanly at sentence/word boundaries.
      while (current.length > targetChars * 1.35) {
        let cut = current.lastIndexOf('. ', targetChars);
        if (cut < targetChars * 0.5) {
          cut = current.lastIndexOf(' ', targetChars);
        }
        if (cut < 100) {
          cut = targetChars;
        }
        const piece = current.slice(0, cut + 1).trim();
        pushChunk(piece);
        current = current.slice(Math.max(0, cut + 1 - overlapChars)).trim();
      }
    }
    if (current) {
      pushChunk(current);
    }
  }

  return chunks;
}

export async function extractPdfPages(pdfBuffer: Uint8Array): Promise<ExtractedPage[]> {
  // Validate %PDF- header before passing to pdfjs.
  if (
    pdfBuffer.length < 5
    || pdfBuffer[0] !== 0x25
    || pdfBuffer[1] !== 0x50
    || pdfBuffer[2] !== 0x44
    || pdfBuffer[3] !== 0x46
  ) {
    throw new Error('Downloaded file is not a valid PDF document.');
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: pdfBuffer,
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdf = await loadingTask.promise;
  try {
    const pages: ExtractedPage[] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = item.str;
        const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          if (currentLine.trim()) {
            lines.push(currentLine.trim());
          }
          currentLine = text;
        } else {
          currentLine += (currentLine && text && !currentLine.endsWith(' ') && !text.startsWith(' ') ? ' ' : '') + text;
        }
        if (y !== null) {
          lastY = y;
        }
      }
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }
      pages.push({ pageNumber: pageNum, text: lines.join('\n') });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

async function downloadPdfBuffer(pdfUrl: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const response = await fetchImpl(pdfUrl, {
    headers: {
      'User-Agent': 'PaperLens/0.1 (Research Assistant)',
      Accept: 'application/pdf',
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    throw new Error(`PDF download returned HTTP ${response.status}`);
  }
  const declaredLen = Number(response.headers.get('content-length') ?? '0');
  if (declaredLen > MAX_PDF_BYTES) {
    throw new Error(`PDF exceeds ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB safety limit.`);
  }
  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_PDF_BYTES) {
    throw new Error(`PDF exceeds ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB safety limit.`);
  }
  return new Uint8Array(arrayBuffer);
}

export interface ProcessPaperOptions {
  fetchImpl?: typeof fetch;
  embeddingProvider?: EmbeddingProvider;
  metadata?: ArxivPaper | null;
}

export async function processArxivPaper(
  rawArxivId: string,
  options: ProcessPaperOptions = {},
): Promise<ProcessedPaper> {
  const arxivId = normalizeArxivId(rawArxivId);
  if (!arxivId) {
    throw new Error(`Invalid arXiv ID "${rawArxivId}".`);
  }

  const cache = getProcessedCache();
  const cacheKey = `${arxivId}:${PROCESSING_VERSION}`;
  const existing = cache.get(cacheKey);
  if (existing) {
    return existing;
  }

  const started = Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const embedder = options.embeddingProvider ?? getEmbeddingProvider();

  const metadata = options.metadata !== undefined
    ? options.metadata
    : await fetchArxivMetadataById(arxivId, fetchImpl).catch(() => null);

  const pdfUrl = metadata?.pdfUrl ?? `https://arxiv.org/pdf/${arxivId}.pdf`;
  const paperUrl = metadata?.paperUrl ?? `https://arxiv.org/abs/${arxivId}`;

  let source: ProcessedPaper['source'] = 'pdf';
  let pageCount = 1;
  let spans: RawSectionSpan[] = [];
  let fallbackTitle = metadata?.title ?? `arXiv:${arxivId}`;

  try {
    const buffer = await downloadPdfBuffer(pdfUrl, fetchImpl);
    const pages = await extractPdfPages(buffer);
    pageCount = pages.length;
    spans = splitPagesIntoSections(pages);
    if (spans.length === 0) {
      throw new Error('No readable text could be extracted from PDF.');
    }
  } catch {
    // Graceful fallback to our existing Blood Browser HTML/abs scraper.
    source = 'blood-browser-fallback';
    const scraped = await scrapeArxivPaper(arxivId);
    fallbackTitle = scraped.title || fallbackTitle;
    pageCount = Math.max(1, Math.ceil(scraped.totalChars / 3200));
    spans = scraped.sections.map((sec, idx) => ({
      section: sec.heading,
      pageStart: Math.min(pageCount, Math.floor((idx / Math.max(scraped.sections.length, 1)) * pageCount) + 1),
      pageEnd: Math.min(pageCount, Math.floor(((idx + 1) / Math.max(scraped.sections.length, 1)) * pageCount) + 1),
      text: sec.content,
    }));
  }

  const rawChunks = chunkSectionSpans(spans);
  const contentHash = createHash('sha256')
    .update(rawChunks.map((c) => c.text).join('\n'))
    .digest('hex')
    .slice(0, 16);

  let vectors: number[][];
  let providerName = embedder.name;
  try {
    vectors = await embedder.embed(rawChunks.map((c) => `${c.section}\n${c.text}`));
  } catch {
    // If a configured remote embedding API fails transiently, degrade gracefully to local vectors.
    const { createLocalEmbeddingProvider } = await import('./embeddings.ts');
    const local = createLocalEmbeddingProvider();
    providerName = `${local.name} (fallback)`;
    vectors = await local.embed(rawChunks.map((c) => `${c.section}\n${c.text}`));
  }

  const chunks: PaperChunk[] = rawChunks.map((chunk, i) => ({
    ...chunk,
    embedding: vectors[i] ?? [],
  }));

  const sectionNames = [...new Set(chunks.map((c) => c.section))];

  const processed: ProcessedPaper = {
    arxivId,
    processingVersion: PROCESSING_VERSION,
    contentHash,
    title: metadata?.title ?? fallbackTitle,
    authors: metadata?.authors ?? [],
    published: metadata?.published ?? '',
    categories: metadata?.categories ?? [],
    abstract: metadata?.summary ?? chunks[0]?.text.slice(0, 420) ?? '',
    paperUrl,
    pdfUrl,
    source,
    embeddingProvider: providerName,
    pageCount,
    sectionNames,
    chunks,
    processedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };

  if (cache.size >= MAX_CACHED_PAPERS) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(cacheKey, processed);

  return processed;
}

export async function retrieveRelevantChunks(
  paper: ProcessedPaper,
  query: string,
  topK = 5,
  embedder: EmbeddingProvider = getEmbeddingProvider(),
): Promise<RetrievedChunk[]> {
  let queryVec: number[];
  try {
    [queryVec] = await embedder.embed([query]);
  } catch {
    const { createLocalEmbeddingProvider } = await import('./embeddings.ts');
    [queryVec] = await createLocalEmbeddingProvider().embed([query]);
  }

  const ranked = hybridRankChunks(paper.chunks, query, queryVec, topK);
  return ranked.map(({ chunk, score }) => ({
    id: chunk.id,
    section: chunk.section,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    score: Number(score.toFixed(4)),
    text: chunk.text,
  }));
}

// Selects representative, token-bounded excerpts across the whole paper for Explanation & Analysis
// so long papers never exceed LLM context limits.
export function buildRepresentativeContext(paper: ProcessedPaper, maxChars = 16_000): string {
  const picked: PaperChunk[] = [];
  const usedIds = new Set<string>();
  let total = 0;

  const tryAdd = (chunk: PaperChunk | undefined) => {
    if (!chunk || usedIds.has(chunk.id)) return;
    const formattedLen = chunk.text.length + 60;
    if (total + formattedLen > maxChars) return;
    usedIds.add(chunk.id);
    picked.push(chunk);
    total += formattedLen;
  };

  // Always include opening chunks (Abstract / Intro).
  for (const chunk of paper.chunks.slice(0, 3)) {
    tryAdd(chunk);
  }

  // Prioritize key sections: Method, Equations/Model, Experiments, Results, Limitations, Conclusion.
  const priorityMatchers = [
    /method|approach|architecture|model|algorithm/i,
    /attention|equation|formulation|objective|loss/i,
    /experiment|setup|dataset|training|evaluation/i,
    /result|table|performance|ablation|finding/i,
    /limitation|weakness|discussion|future|conclusion/i,
  ];
  for (const matcher of priorityMatchers) {
    const matches = paper.chunks.filter((c) => matcher.test(c.section)).slice(0, 2);
    for (const m of matches) {
      tryAdd(m);
    }
  }

  // Fill remaining budget evenly across non-reference chunks.
  const bodyChunks = paper.chunks.filter((c) => !/^references|acknowledg/i.test(c.section));
  const step = Math.max(1, Math.floor(bodyChunks.length / 8));
  for (let i = 0; i < bodyChunks.length; i += step) {
    tryAdd(bodyChunks[i]);
  }

  picked.sort((a, b) => a.index - b.index);
  return picked
    .map((c) => `[Section: ${c.section} | Page ${c.pageStart === c.pageEnd ? c.pageStart : `${c.pageStart}-${c.pageEnd}`}]\n${c.text}`)
    .join('\n\n---\n\n');
}
