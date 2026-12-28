import { normalizeArxivId } from '../../../../../lib/arxiv.ts';
import { hasServerLlm } from '../../../../../lib/llm.ts';
import { buildRepresentativeContext, processArxivPaper } from '../../../../../lib/pdfRag.ts';

export const maxDuration = 60;

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const arxivId = normalizeArxivId(decodeURIComponent(id));
  if (!arxivId) {
    return Response.json(
      { error: `Invalid arXiv ID "${id}". Expected a format like "1706.03762".` },
      { status: 400 },
    );
  }

  try {
    const paper = await processArxivPaper(arxivId);
    const representativeContext = buildRepresentativeContext(paper, 16_000);
    return Response.json(
      {
        arxivId: paper.arxivId,
        processingVersion: paper.processingVersion,
        contentHash: paper.contentHash,
        title: paper.title,
        authors: paper.authors,
        published: paper.published,
        categories: paper.categories,
        abstract: paper.abstract,
        paperUrl: paper.paperUrl,
        pdfUrl: paper.pdfUrl,
        source: paper.source,
        embeddingProvider: paper.embeddingProvider,
        pageCount: paper.pageCount,
        chunkCount: paper.chunks.length,
        sectionNames: paper.sectionNames,
        processedAt: paper.processedAt,
        durationMs: paper.durationMs,
        hasServerLlm: hasServerLlm(),
        representativeContext,
      },
      { headers: { 'Cache-Control': 'public, max-age=300' } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Failed to process paper PDF.' },
      { status: 502 },
    );
  }
}
