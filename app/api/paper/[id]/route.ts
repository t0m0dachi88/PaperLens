import { normalizeArxivId } from '../../../../lib/arxiv.ts';
import { scrapeArxivPaper } from '../../../../lib/bloodScraper.ts';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const normalized = normalizeArxivId(decodeURIComponent(id));
  if (!normalized) {
    return Response.json(
      { error: `Invalid arXiv ID "${id}". Expected a format like "1706.03762".` },
      { status: 400 },
    );
  }

  try {
    const paper = await scrapeArxivPaper(normalized);
    return Response.json(
      {
        arxivId: paper.arxivId,
        title: paper.title,
        extractor: paper.extractor,
        htmlIncomplete: paper.htmlIncomplete,
        durationMs: paper.durationMs,
        totalChars: paper.totalChars,
        sourceUrl: paper.sourceUrl,
        paperUrl: paper.paperUrl,
        pdfUrl: paper.pdfUrl,
        sections: paper.sections.slice(0, 50).map((s) => ({
          index: s.index,
          level: s.level,
          heading: s.heading,
          charCount: s.charCount,
          preview: s.content.slice(0, 260),
        })),
      },
      { headers: { 'Cache-Control': 'public, max-age=300' } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Could not scrape paper' },
      { status: 502 },
    );
  }
}
