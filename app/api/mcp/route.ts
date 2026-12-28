// PaperLens stateless Streamable HTTP MCP server at /api/mcp.
// - Live arXiv discovery (existing scraper)
// - PDF semantic chunking + vector/hybrid RAG retrieval with section & page citations
// - Full-paper Markdown section reading via Blood Browser (existing scraper)
// - Stateless WebStandardStreamableHTTPServerTransport (SSE enabled, 16 KB body cap, 405 on GET/DELETE)
// - Bounded per-IP rate limiting (60 req/min on x-real-ip) and server-side checkToolResult() guard

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { checkToolResult } from '@tensorpass/aiconnect/guards';
import { z } from 'zod';
import {
  CATEGORY_CODES,
  RESEARCH_CATEGORIES,
  SORT_OPTIONS,
  normalizeArxivId,
  searchArxivPapers,
} from '../../../lib/arxiv.ts';
import { findPaperSection, scrapeArxivPaper } from '../../../lib/bloodScraper.ts';
import { chatPolicy } from '../../../lib/chatPolicy.ts';
import { processArxivPaper, retrieveRelevantChunks } from '../../../lib/pdfRag.ts';
import { createRateLimit, tooManyRequests, visitorAddress } from '../../../lib/rateLimit.mjs';

const MAX_BODY_BYTES = 16_384;
const READ_ONLY_LOCAL = { readOnlyHint: true, openWorldHint: false };
const READ_ONLY_WEB = { readOnlyHint: true, openWorldHint: true };

const rateLimit = createRateLimit({ limit: 60, windowMs: 60_000 });

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  isError,
});

const checked = (value: string) => (
  checkToolResult(value, chatPolicy).ok
    ? text(value)
    : text('This result is not available.', true)
);

function parseNumberInput(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : value;
  }
  return value;
}

function createPaperLensServer(): McpServer {
  const server = new McpServer({ name: 'paperlens', version: '0.2.0' });

  server.registerTool('list_research_categories', {
    title: 'List supported research categories',
    description:
      'List the supported arXiv category codes (such as cs.AI, cs.LG, cs.CL, cs.DC) and accepted sort options '
      + 'for search_papers. Call this when you need to confirm valid filter values before searching.',
    inputSchema: {},
    annotations: READ_ONLY_LOCAL,
  }, async () => checked(JSON.stringify({
    categories: RESEARCH_CATEGORIES,
    sortOptions: SORT_OPTIONS,
    sampleArxivIds: ['1706.03762', '2303.08774', '2005.14165'],
  })));

  server.registerTool('search_papers', {
    title: 'Search arXiv research papers',
    description:
      'Search live arXiv research papers by topic query and optional category or sort order. Each filter narrows '
      + 'results, so send only the filters the visitor named. Returns JSON entries with arxivId, title, authors, '
      + 'published date, categories, abstract summary, paperUrl, and pdfUrl. If [] is returned, relax one filter '
      + 'and search again.',
    inputSchema: {
      query: z.string().trim().min(1).max(120)
        .describe('Topic keywords or paper title to search for (max 120 chars).'),
      category: z.enum(CATEGORY_CODES).optional()
        .describe('Optional arXiv category filter (e.g. cs.AI, cs.LG, cs.CL, cs.DC). Omit for all categories.'),
      sort: z.enum(SORT_OPTIONS).optional()
        .describe('Sort order: relevance (default), submittedDate (newest first), or lastUpdatedDate.'),
      limit: z.preprocess(parseNumberInput, z.number().int().min(1).max(10).optional())
        .describe('Maximum papers to return (1-10, default 5).'),
    },
    annotations: READ_ONLY_WEB,
  }, async ({ query, category, sort, limit }) => {
    try {
      const papers = await searchArxivPapers({ query, category, sort, limit: limit ?? 5 });
      return checked(JSON.stringify(papers));
    } catch (error) {
      return text(
        `Could not search arXiv right now: ${error instanceof Error ? error.message : 'network error'}.`,
        true,
      );
    }
  });

  server.registerTool('retrieve_paper_chunks', {
    title: 'Retrieve relevant PDF chunks with citations (RAG)',
    description:
      'Perform semantic and hybrid vector retrieval over a processed arXiv paper PDF and return the top relevant '
      + 'chunks with exact section names and page numbers (pageStart, pageEnd). Always call this before answering '
      + 'paper-specific questions about equations, tables, methodology, results, or limitations.',
    inputSchema: {
      arxivId: z.string().trim().min(7).max(24)
        .describe('arXiv paper identifier such as "1706.03762".'),
      query: z.string().trim().min(2).max(240)
        .describe('Focused question or concept to retrieve from the paper (e.g. "Table 2 BLEU scores", "scaled dot-product attention equation").'),
      topK: z.preprocess(parseNumberInput, z.number().int().min(1).max(8).optional())
        .describe('Number of most relevant chunks to retrieve (1-8, default 5).'),
    },
    annotations: READ_ONLY_WEB,
  }, async ({ arxivId, query, topK }) => {
    const normalized = normalizeArxivId(arxivId);
    if (!normalized) {
      return text(`Invalid arXiv ID "${arxivId}". Provide an ID like "1706.03762".`, true);
    }
    try {
      const paper = await processArxivPaper(normalized);
      const chunks = await retrieveRelevantChunks(paper, query, topK ?? 5);
      return checked(JSON.stringify({
        arxivId: paper.arxivId,
        title: paper.title,
        pageCount: paper.pageCount,
        totalChunks: paper.chunks.length,
        source: paper.source,
        embeddingProvider: paper.embeddingProvider,
        paperUrl: paper.paperUrl,
        pdfUrl: paper.pdfUrl,
        chunks,
      }));
    } catch (error) {
      return text(
        `Could not retrieve chunks for arXiv:${normalized}: ${error instanceof Error ? error.message : 'processing failed'}.`,
        true,
      );
    }
  });

  server.registerTool('get_paper_outline', {
    title: 'Scrape full paper outline with Blood Browser',
    description:
      'Scrape an arXiv paper into clean Markdown using Blood Browser and return its title, paperUrl, pdfUrl, '
      + 'extractor used, htmlIncomplete flag, and numbered list of section headings. Call this first when you do '
      + 'not yet know which section heading or index to read.',
    inputSchema: {
      arxivId: z.string().trim().min(7).max(24)
        .describe('arXiv paper identifier such as "1706.03762" or "2303.08774".'),
    },
    annotations: READ_ONLY_WEB,
  }, async ({ arxivId }) => {
    const normalized = normalizeArxivId(arxivId);
    if (!normalized) {
      return text(`Invalid arXiv ID "${arxivId}". Provide an ID like "1706.03762".`, true);
    }
    try {
      const paper = await scrapeArxivPaper(normalized);
      const outline = {
        arxivId: paper.arxivId,
        title: paper.title,
        extractor: paper.extractor,
        htmlIncomplete: paper.htmlIncomplete,
        durationMs: paper.durationMs,
        totalChars: paper.totalChars,
        paperUrl: paper.paperUrl,
        pdfUrl: paper.pdfUrl,
        sections: paper.sections.slice(0, 40).map((s) => ({
          index: s.index,
          level: s.level,
          heading: s.heading,
          charCount: s.charCount,
        })),
      };
      return checked(JSON.stringify(outline));
    } catch (error) {
      return text(
        `Could not scrape arXiv:${normalized}: ${error instanceof Error ? error.message : 'scrape failed'}.`,
        true,
      );
    }
  });

  server.registerTool('read_paper_section', {
    title: 'Read a scraped paper section',
    description:
      'Return the full Markdown text of one section (automatically including its subsections for top-level '
      + 'headings, bounded to 10,000 characters) from a Blood-Browser-scraped arXiv paper. Pass the arxivId and '
      + 'either a section heading keyword (such as "Model Architecture", "Results", "Conclusion") or a 1-based '
      + 'section index.',
    inputSchema: {
      arxivId: z.string().trim().min(7).max(24)
        .describe('arXiv paper identifier such as "1706.03762".'),
      section: z.string().trim().min(1).max(80)
        .describe('Section heading keyword or 1-based section index.'),
    },
    annotations: READ_ONLY_WEB,
  }, async ({ arxivId, section }) => {
    const normalized = normalizeArxivId(arxivId);
    if (!normalized) {
      return text(`Invalid arXiv ID "${arxivId}". Provide an ID like "1706.03762".`, true);
    }
    try {
      const paper = await scrapeArxivPaper(normalized);
      const found = findPaperSection(paper, section);
      if (!found) {
        const available = paper.sections.slice(0, 15).map((s) => `${s.index}: ${s.heading}`).join('; ');
        return text(
          `Section "${section}" was not found in arXiv:${normalized}. Available sections: ${available}`,
          true,
        );
      }
      return checked(JSON.stringify({
        arxivId: paper.arxivId,
        title: paper.title,
        extractor: paper.extractor,
        htmlIncomplete: paper.htmlIncomplete,
        paperUrl: paper.paperUrl,
        pdfUrl: paper.pdfUrl,
        sectionIndex: found.section.index,
        heading: found.section.heading,
        includedSubsections: found.includedSubsections,
        truncated: found.truncated,
        content: found.content,
      }));
    } catch (error) {
      return text(
        `Could not read section from arXiv:${normalized}: ${error instanceof Error ? error.message : 'scrape failed'}.`,
        true,
      );
    }
  });

  return server;
}

export async function POST(request: Request): Promise<Response> {
  const allowed = rateLimit(visitorAddress(request.headers, 'x-real-ip'));
  if (!allowed.ok) {
    return tooManyRequests(allowed.retryAfterSeconds);
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  await createPaperLensServer().connect(transport);
  return transport.handleRequest(request);
}

function methodNotAllowed(): Response {
  return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'POST' } });
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
