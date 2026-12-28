import { searchArxivPapers } from '../lib/arxiv.ts';
import type { ArxivPaper } from '../lib/arxiv.ts';
import { DiscoveryScreen } from '../components/DiscoveryScreen.tsx';

export const dynamic = 'force-dynamic';

const DEFAULT_QUERY = 'attention transformer';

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

  return <DiscoveryScreen initialPapers={initialPapers} initialQuery={DEFAULT_QUERY} />;
}
