import {
  CATEGORY_CODES,
  SORT_OPTIONS,
  fetchArxivMetadataById,
  normalizeArxivId,
  searchArxivPapers,
} from '../../../lib/arxiv.ts';
import type { CategoryCode, SortOption } from '../../../lib/arxiv.ts';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const query = url.searchParams.get('q')?.trim() ?? '';
  const rawCat = url.searchParams.get('category')?.trim() ?? '';
  const rawSort = url.searchParams.get('sort')?.trim() ?? 'relevance';
  const rawLimit = Number(url.searchParams.get('limit') ?? '6');

  const category = (CATEGORY_CODES as readonly string[]).includes(rawCat)
    ? (rawCat as CategoryCode)
    : undefined;
  const sort = (SORT_OPTIONS as readonly string[]).includes(rawSort)
    ? (rawSort as SortOption)
    : 'relevance';
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 10) : 6;

  try {
    // If the user typed a direct arXiv ID or arXiv URL in the search box, load that exact paper.
    const directId = query ? normalizeArxivId(query) : null;
    if (directId) {
      const paper = await fetchArxivMetadataById(directId);
      return Response.json(
        { papers: paper ? [paper] : [] },
        { headers: { 'Cache-Control': 'public, max-age=120' } },
      );
    }

    const papers = await searchArxivPapers({
      query: query || 'large language models agents',
      category,
      sort,
      limit,
    });
    return Response.json(
      { papers },
      { headers: { 'Cache-Control': 'public, max-age=120' } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Failed to query arXiv' },
      { status: 502 },
    );
  }
}
