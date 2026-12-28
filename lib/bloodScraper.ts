// Full-paper scraper powered by Blood Browser (@context-dot-dev/blood-browser).
// Strictly restricted to validated arXiv IDs (never accepts arbitrary URLs from models),
// renders arXiv HTML papers into clean Markdown, parses section outlines, and caches results.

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
  const { stdout } = await execFileAsync(
    file,
    [...prefixArgs, 'markdown', url],
    {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, BLOOD_BROWSER_NO_UPDATE_NOTIFIER: '1' },
    },
  );
  return stdout.replace(/\r\n/g, '\n').trim();
}

// Lightweight fallback if a serverless runtime cannot spawn native binaries.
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
    // Fall through to lightweight HTTP fallback so the app remains resilient on any host.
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

const IGNORED_HEADINGS = /^(?:skip to|search|submit|donate|log in|access paper|submission history|bibliographic|references and citations|code, data and media|demos|recommenders|arxivlabs|about arxiv)/i;

export function parseMarkdownSections(markdown: string, fallbackTitle: string): {
  title: string;
  sections: PaperSection[];
} {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections: PaperSection[] = [];
  let title = fallbackTitle;
  let currentHeading = 'Overview';
  let currentLevel = 1;
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    if (content.length >= 25 && !IGNORED_HEADINGS.test(currentHeading)) {
      sections.push({
        index: sections.length + 1,
        level: currentLevel,
        heading: currentHeading,
        charCount: content.length,
        content,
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
      if (level === 1 && !IGNORED_HEADINGS.test(headingText) && !headingText.includes('>')) {
        if (title === fallbackTitle) {
          title = headingText;
        }
      }
      flush();
      currentHeading = headingText;
      currentLevel = level;
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (sections.length === 0 && markdown.trim().length > 0) {
    const content = markdown.trim();
    sections.push({
      index: 1,
      level: 1,
      heading: title,
      charCount: content.length,
      content,
    });
  }

  return { title, sections };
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

  const { title, sections } = parseMarkdownSections(result.markdown, `arXiv:${arxivId}`);
  const paper: ScrapedPaper = {
    arxivId,
    title,
    sourceUrl,
    paperUrl: absUrl,
    pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
    extractor: result.extractor,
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
  truncated: boolean;
} | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return null;
  }

  // Allow numeric section index ("3") or case-insensitive substring match ("Model Architecture").
  const numeric = /^\d+$/.test(q) ? Number(q) : null;
  let match = numeric !== null
    ? paper.sections.find((s) => s.index === numeric)
    : paper.sections.find((s) => s.heading.toLowerCase() === q);

  if (!match) {
    match = paper.sections.find((s) => s.heading.toLowerCase().includes(q));
  }
  if (!match) {
    const tokens = q.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      match = paper.sections.find((s) => {
        const lower = s.heading.toLowerCase();
        return tokens.every((token) => lower.includes(token));
      });
    }
  }
  if (!match) {
    return null;
  }

  const truncated = match.content.length > MAX_SECTION_CHARS;
  const content = truncated
    ? `${match.content.slice(0, MAX_SECTION_CHARS).trimEnd()}\n\n[Truncated at ${MAX_SECTION_CHARS} chars]`
    : match.content;

  return { section: match, content, truncated };
}
