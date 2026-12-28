// Live arXiv search client & category catalog (zero external XML dependencies).

export const RESEARCH_CATEGORIES = [
  { code: 'cs.AI', label: 'Artificial Intelligence' },
  { code: 'cs.LG', label: 'Machine Learning' },
  { code: 'cs.CL', label: 'Computation & Language (NLP)' },
  { code: 'cs.DC', label: 'Distributed & Cluster Computing' },
  { code: 'cs.SE', label: 'Software Engineering' },
  { code: 'cs.CV', label: 'Computer Vision' },
  { code: 'cs.RO', label: 'Robotics' },
  { code: 'stat.ML', label: 'Statistical Machine Learning' },
] as const;

export const CATEGORY_CODES = [
  'cs.AI',
  'cs.LG',
  'cs.CL',
  'cs.DC',
  'cs.SE',
  'cs.CV',
  'cs.RO',
  'stat.ML',
] as const;

export type CategoryCode = (typeof CATEGORY_CODES)[number];

export const SORT_OPTIONS = ['relevance', 'submittedDate', 'lastUpdatedDate'] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

export interface ArxivPaper {
  arxivId: string;
  title: string;
  authors: string[];
  published: string;
  updated: string;
  categories: string[];
  summary: string;
  paperUrl: string;
  htmlUrl: string;
  pdfUrl: string;
}

const ARXIV_ID_PATTERN = /^\d{4}\.\d{4,5}(?:v\d+)?$/;

export function normalizeArxivId(input: string): string | null {
  let cleaned = input.trim();
  // Accept plain IDs ("1706.03762"), "arXiv:1706.03762", or arxiv.org URLs pasted in UI.
  cleaned = cleaned.replace(/^arxiv:\s*/i, '');
  const urlMatch = cleaned.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}(?:v\d+)?)/i);
  if (urlMatch) {
    cleaned = urlMatch[1];
  }
  cleaned = cleaned.replace(/\.pdf$/i, '');
  return ARXIV_ID_PATTERN.test(cleaned) ? cleaned : null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function tagText(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  return match ? collapseWhitespace(decodeXmlEntities(match[1])) : '';
}

export function parseArxivAtom(xml: string): ArxivPaper[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
  const papers: ArxivPaper[] = [];

  for (const entry of entries) {
    const rawId = tagText(entry, 'id');
    const idMatch = rawId.match(/\/abs\/(\d{4}\.\d{4,5}(?:v\d+)?)/i);
    if (!idMatch) {
      continue;
    }
    const versionedId = idMatch[1];
    const baseId = versionedId.replace(/v\d+$/, '');
    const title = tagText(entry, 'title');
    if (!title) {
      continue;
    }

    const authorMatches = [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)];
    const authors = authorMatches
      .map((m) => collapseWhitespace(decodeXmlEntities(m[1])))
      .filter(Boolean)
      .slice(0, 8);

    const catMatches = [...entry.matchAll(/<category\s+[^>]*term="([^"]+)"/gi)];
    const categories = [...new Set(catMatches.map((m) => m[1]))].slice(0, 5);

    const published = tagText(entry, 'published').slice(0, 10);
    const updated = tagText(entry, 'updated').slice(0, 10);
    const fullSummary = tagText(entry, 'summary');
    const summary = fullSummary.length > 420 ? `${fullSummary.slice(0, 417).trimEnd()}...` : fullSummary;

    papers.push({
      arxivId: baseId,
      title,
      authors,
      published,
      updated,
      categories,
      summary,
      paperUrl: `https://arxiv.org/abs/${baseId}`,
      htmlUrl: `https://arxiv.org/html/${versionedId}`,
      pdfUrl: `https://arxiv.org/pdf/${baseId}.pdf`,
    });
  }

  return papers;
}

export interface SearchPapersOptions {
  query?: string;
  category?: CategoryCode;
  sort?: SortOption;
  limit?: number;
  fetchImpl?: typeof fetch;
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the',
  'this', 'to', 'with', 'you', 'your', 'all',
]);

export async function searchArxivPapers(options: SearchPapersOptions): Promise<ArxivPaper[]> {
  const limit = Math.min(Math.max(options.limit ?? 6, 1), 10);
  const sortBy = options.sort ?? 'relevance';
  const queryText = options.query?.trim() ?? '';
  const terms: string[] = [];

  if (queryText) {
    const rawTokens = queryText
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((token) => token.length > 0);
    const meaningful = rawTokens.filter((token) => !STOP_WORDS.has(token.toLowerCase()));
    const tokens = (meaningful.length > 0 ? meaningful : rawTokens).slice(0, 6);
    for (const token of tokens) {
      terms.push(`all:${encodeURIComponent(token)}`);
    }
  }
  if (options.category) {
    terms.push(`cat:${encodeURIComponent(options.category)}`);
  }
  if (terms.length === 0) {
    terms.push('cat:cs.AI');
  }

  // arXiv's Atom query parser expects literal `+AND+` without parentheses.
  const searchQuery = terms.join('+AND+');
  const url = `https://export.arxiv.org/api/query?search_query=${searchQuery}&start=0&max_results=${limit}&sortBy=${encodeURIComponent(sortBy)}&sortOrder=descending`;
  const runFetch = options.fetchImpl ?? fetch;
  const response = await runFetch(url, {
    headers: { 'User-Agent': 'PaperLens/0.1 (AI Connect + Blood Browser)' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`arXiv API returned HTTP ${response.status}`);
  }
  const xml = await response.text();
  return parseArxivAtom(xml);
}

export async function fetchArxivMetadataById(
  arxivId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ArxivPaper | null> {
  const normalized = normalizeArxivId(arxivId);
  if (!normalized) {
    return null;
  }
  const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(normalized)}`;
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': 'PaperLens/0.1 (AI Connect + Blood Browser)' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`arXiv API returned HTTP ${response.status}`);
  }
  const papers = parseArxivAtom(await response.text());
  return papers[0] ?? null;
}
