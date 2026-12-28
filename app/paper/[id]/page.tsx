import { notFound } from 'next/navigation';
import { PaperWorkspaceClient } from '../../../components/PaperWorkspaceClient.tsx';
import { fetchArxivMetadataById, normalizeArxivId } from '../../../lib/arxiv.ts';

export const dynamic = 'force-dynamic';

export default async function PaperWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const arxivId = normalizeArxivId(decodeURIComponent(id));
  if (!arxivId) {
    notFound();
  }

  const meta = await fetchArxivMetadataById(arxivId).catch(() => null);
  return (
    <PaperWorkspaceClient
      arxivId={arxivId}
      initialMeta={
        meta
          ? {
              title: meta.title,
              authors: meta.authors,
              published: meta.published,
              categories: meta.categories,
              pdfUrl: meta.pdfUrl,
              paperUrl: meta.paperUrl,
            }
          : null
      }
    />
  );
}
