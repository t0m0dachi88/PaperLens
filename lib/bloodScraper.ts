// Full-paper scraper powered by Blood Browser (@context-dot-dev/blood-browser).
// Strictly restricted to validated arXiv IDs (never accepts arbitrary URLs from models),
// decodes stdout explicitly as UTF-8, strips arXiv chrome/LaTeXML footers, preserves empty
// parent headings (like "6 Results"), and bundles child subsections when reading a parent section.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeArxivId } from './arxiv.ts';

const execFileAsync = promisify(execFile);

export interface PaperSection {
  index: number;
  level: number;
  heading: string;
  charCount: number;
  content: string;
}

export interface ScrapedPaper {
  arxivId: string;
  title: string;
  sourceUrl: string;
  paperUrl: string;
  pdfUrl: string;
  extractor: 'blood-browser' | 'html-fallback';
  htmlIncomplete: boolean;
  scrapedAt: string;
  durationMs: number;
  totalChars: number;
  sections: PaperSection[];
}

export type MarkdownFetcher = (url: string) => Promise<{
  markdown: string;
  extractor: 'blood-browser' | 'html-fallback';
}>;

const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 40;
const MAX_SECTION_CHARS = 10_000;

interface CacheEntry {
  expiresAt: number;
  paper: ScrapedPaper;
}

const globalForCache = globalThis as typeof globalThis & {
  __paperLensScrapeCache?: Map<string, CacheEntry>;
};

function getCache(): Map<string, CacheEntry> {
  if (!globalForCache.__paperLensScrapeCache) {
    globalForCache.__paperLensScrapeCache = new Map();
  }
  return globalForCache.__paperLensScrapeCache;
}

export function clearScrapeCache(): void {
  getCache().clear();
}

function resolveBloodCommand(): { file: string; prefixArgs: string[] } {
  const root = process.cwd();
  const binName = process.platform === 'win32' ? 'blood-browser.exe' : 'blood-browser';
  const platformPkg = `blood-browser-${process.platform}-${process.arch}`;
  const directBin = path.join(root, 'node_modules', '@context-dot-dev', platformPkg, 'bin', binName);
  if (existsSync(directBin)) {
    return { file: directBin, prefixArgs: [] };
  }
  const launcher = path.join(root, 'node_modules', '@context-dot-dev', 'blood-browser', 'launcher.cjs');
  if (existsSync(launcher)) {
    return { file: process.execPath, prefixArgs: [launcher] };
  }
  throw new Error('Blood Browser binary not found in node_modules');
}

export async function runBloodBrowserMarkdown(url: string, timeoutMs = 25_000): Promise<string> {
  const { file, prefixArgs } = resolveBloodCommand();
  // Read raw buffer and decode strictly as UTF-8 to prevent Windows codepage mojibake.
  const { stdout } = await execFileAsync(
    file,
    [...prefixArgs, 'markdown', url],
    {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'buffer',
      env: { ...process.env, BLOOD_BROWSER_NO_UPDATE_NOTIFIER: '1' },
    },
  );
  return new TextDecoder('utf-8').decode(stdout).replace(/\r\n/g, '\n').trim();
}

function htmlToSimpleMarkdown(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<\/(p|div|li|tr|blockquote|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"');
  return cleaned
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

export async function fetchPageMarkdown(url: string): Promise<{
  markdown: string;
  extractor: 'blood-browser' | 'html-fallback';
}> {
  try {
    const markdown = await runBloodBrowserMarkdown(url);
    if (markdown.length > 120) {
      return { markdown, extractor: 'blood-browser' };
    }
  } catch {
    // Fall through to lightweight HTTP fallback so the app stays resilient on any host.
  }
  const response = await fetch(url, {
    headers: { 'User-Agent': 'PaperLens/0.1 (AI Connect + Blood Browser)' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while fetching ${url}`);
  }
  return { markdown: htmlToSimpleMarkdown(await response.text()), extractor: 'html-fallback' };
}

const IGNORED_HEADINGS = /^(?:skip to|search|submit|donate|log in|access paper|submission history|bibliographic|references and citations|code, data and media|demos|recommenders|arxivlabs|about arxiv|instructions for reporting errors|report issue|report github issue|back to arxiv)/i;

// Strip arXiv HTML footer / LaTeXML boilerplate from scraped section text.
function cleanSectionBody(raw: string): string {
  return raw
    .replace(/Experimental support,\s*please\s*\[?view the build logs[\s\S]*$/i, '')
    .replace(/Generated\s+on\s+.*by\s+\[?L\s*A\s*T\s*E\s*xml[\s\S]*$/i, '')
    .replace(/Generated\s+by\s+\[?L\s*A\s*T\s*E\s*xml[\s\S]*$/i, '')
    // Repair occasional UTF-8-as-Latin1 mojibake from upstream arXiv HTML attributes (e.g. â€£ -> ‣).
    .replaceAll('â€£', '‣')
    .replaceAll('â€”', '—')
    .replaceAll('â€“', '–')
    .replaceAll('â€™', '’')
    .replaceAll('â€œ', '“')
    .replaceAll('â€\u009d', '”')
    .trim();
}

function detectIncompleteHtml(markdown: string): boolean {
  const tail = markdown.slice(-2500).toLowerCase();
  return (
    tail.includes('conversion failed')
    || tail.includes('fatal error')
    || tail.includes('document may be incomplete')
    || tail.includes('failed to convert')
  );
}

interface RawBlock {
  level: number;
  heading: string;
  content: string;
  isTitleBlock: boolean;
}

export function parseMarkdownSections(markdown: string, fallbackTitle: string): {
  title: string;
  sections: PaperSection[];
  htmlIncomplete: boolean;
} {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const htmlIncomplete = detectIncompleteHtml(normalized);
  const lines = normalized.split('\n');

  let title = fallbackTitle;
  const blocks: RawBlock[] = [];
  let sawPaperHeading = false;
  let currentHeading = '';
  let currentLevel = 1;
  let currentIsTitle = false;
  let buffer: string[] = [];

  const flush = () => {
    if (!sawPaperHeading || !currentHeading) {
      buffer = [];
      return;
    }
    const content = cleanSectionBody(buffer.join('\n'));
    if (!IGNORED_HEADINGS.test(currentHeading)) {
      blocks.push({
        level: currentLevel,
        heading: currentIsTitle ? 'Abstract' : currentHeading,
        content,
        isTitleBlock: currentIsTitle,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const match = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (match) {
      const level = match[1].length;
      const headingText = match[2].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
      if (!headingText) {
        continue;
      }
      // Skip arXiv subject breadcrumbs like "# Computer Science > Computation and Language".
      if (level === 1 && headingText.includes('>')) {
        continue;
      }
      if (IGNORED_HEADINGS.test(headingText)) {
        flush();
        currentHeading = '';
        continue;
      }
      if (!sawPaperHeading && level === 1) {
        sawPaperHeading = true;
        title = headingText;
        currentHeading = headingText;
        currentLevel = 2;
        currentIsTitle = true;
        buffer = [];
        continue;
      }
      if (!sawPaperHeading) {
        // Ignore pre-title arXiv chrome/banners before the paper starts.
        continue;
      }
      flush();
      currentHeading = headingText;
      currentLevel = level;
      currentIsTitle = false;
    } else if (sawPaperHeading) {
      buffer.push(line);
    }
  }
  flush();

  // Keep sections that either have meaningful content OR are level-2 parents followed by level-3 children
  // (e.g., "## 6 Results" directly above "### 6.1 Machine Translation").
  const sections: PaperSection[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const hasChild = block.level <= 2 && blocks[i + 1]?.level > block.level && !blocks[i + 1].isTitleBlock;
    if (block.content.length < 25 && !hasChild) {
      continue;
    }
    sections.push({
      index: sections.length + 1,
      level: block.level,
      heading: block.heading,
      charCount: block.content.length,
      content: block.content,
    });
  }

  if (sections.length === 0 && normalized.trim().length > 0) {
    const content = cleanSectionBody(normalized);
    sections.push({
      index: 1,
      level: 2,
      heading: 'Overview',
      charCount: content.length,
      content,
    });
  }

  return { title, sections, htmlIncomplete };
}

function looksLikeMissingHtmlPaper(markdown: string): boolean {
  const sample = markdown.slice(0, 900).toLowerCase();
  return (
    markdown.length < 400
    || sample.includes('no html for')
    || sample.includes('html is not available')
    || sample.includes('404 not found')
  );
}

export async function scrapeArxivPaper(
  rawArxivId: string,
  fetcher: MarkdownFetcher = fetchPageMarkdown,
): Promise<ScrapedPaper> {
  const arxivId = normalizeArxivId(rawArxivId);
  if (!arxivId) {
    throw new Error(`Invalid arXiv ID "${rawArxivId}". Use a format like "1706.03762" or "2303.08774".`);
  }

  const cache = getCache();
  const cached = cache.get(arxivId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.paper;
  }

  const started = Date.now();
  const htmlUrl = `https://arxiv.org/html/${arxivId}`;
  const absUrl = `https://arxiv.org/abs/${arxivId}`;

  let sourceUrl = htmlUrl;
  let result: { markdown: string; extractor: 'blood-browser' | 'html-fallback' };
  try {
    result = await fetcher(htmlUrl);
    if (looksLikeMissingHtmlPaper(result.markdown)) {
      sourceUrl = absUrl;
      result = await fetcher(absUrl);
    }
  } catch {
    sourceUrl = absUrl;
    result = await fetcher(absUrl);
  }

  const { title, sections, htmlIncomplete } = parseMarkdownSections(result.markdown, `arXiv:${arxivId}`);
  const paper: ScrapedPaper = {
    arxivId,
    title,
    sourceUrl,
    paperUrl: absUrl,
    pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
    extractor: result.extractor,
    htmlIncomplete,
    scrapedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    totalChars: result.markdown.length,
    sections,
  };

  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) {
      cache.delete(oldestKey);
    }
  }
  cache.set(arxivId, { expiresAt: Date.now() + CACHE_TTL_MS, paper });

  return paper;
}

export function findPaperSection(paper: ScrapedPaper, query: string): {
  section: PaperSection;
  content: string;
  includedSubsections: string[];
  truncated: boolean;
} | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return null;
  }

  const numeric = /^\d+$/.test(q) ? Number(q) : null;
  let matchIndex = numeric !== null
    ? paper.sections.findIndex((s) => s.index === numeric)
    : paper.sections.findIndex((s) => s.heading.toLowerCase() === q);

  if (matchIndex < 0) {
    matchIndex = paper.sections.findIndex((s) => s.heading.toLowerCase().includes(q));
  }
  if (matchIndex < 0) {
    const tokens = q.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      matchIndex = paper.sections.findIndex((s) => {
        const lower = s.heading.toLowerCase();
        return tokens.every((token) => lower.includes(token));
      });
    }
  }
  if (matchIndex < 0) {
    return null;
  }

  const section = paper.sections[matchIndex];
  const parts: string[] = [];
  if (section.content) {
    parts.push(section.content);
  }

  // If this is a parent section (e.g. "3 Model Architecture" or "6 Results"), bundle its direct
  // child subsections (e.g. 3.1-3.5 or 6.1-6.3) so the model gets the full section in one call.
  const includedSubsections: string[] = [];
  for (let i = matchIndex + 1; i < paper.sections.length; i += 1) {
    const next = paper.sections[i];
    if (next.level <= section.level) {
      break;
    }
    includedSubsections.push(next.heading);
    parts.push(`### ${next.heading}\n\n${next.content}`);
  }

  const combined = parts.join('\n\n').trim();
  const truncated = combined.length > MAX_SECTION_CHARS;
  const content = truncated
    ? `${combined.slice(0, MAX_SECTION_CHARS).trimEnd()}\n\n[Truncated at ${MAX_SECTION_CHARS} chars]`
    : combined;

  return { section, content, includedSubsections, truncated };
}
