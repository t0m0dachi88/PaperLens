import { searchArxivPapers } from '../lib/arxiv.ts';
import type { ArxivPaper } from '../lib/arxiv.ts';
import { PaperWorkspace } from './PaperWorkspace.tsx';

export const dynamic = 'force-dynamic';

const DEFAULT_QUERY = 'model context protocol';

export default async function HomePage() {
  let initialPapers: ArxivPaper[] = [];
  try {
    initialPapers = await searchArxivPapers({
      query: DEFAULT_QUERY,
      sort: 'relevance',
      limit: 6,
    });
  } catch {
    initialPapers = [];
  }

  return <PaperWorkspace initialPapers={initialPapers} initialQuery={DEFAULT_QUERY} />;
}
