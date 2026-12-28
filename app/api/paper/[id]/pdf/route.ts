// Same-origin PDF proxy for validated arXiv IDs so the embedded PDF viewer renders cleanly
// without third-party X-Frame-Options or CORS blocks.

import { normalizeArxivId } from '../../../../../lib/arxiv.ts';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const arxivId = normalizeArxivId(decodeURIComponent(id));
  if (!arxivId) {
    return Response.json({ error: 'Invalid arXiv ID.' }, { status: 400 });
  }

  try {
    const upstream = await fetch(`https://arxiv.org/pdf/${arxivId}.pdf`, {
      headers: {
        'User-Agent': 'PaperLens/0.1 (Research Assistant)',
        Accept: 'application/pdf',
      },
      signal: AbortSignal.timeout(25_000),
    });
    if (!upstream.ok || !upstream.body) {
      return Response.json(
        { error: `PDF is unavailable from arXiv (HTTP ${upstream.status}).` },
        { status: upstream.status === 404 ? 404 : 502 },
      );
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${arxivId}.pdf"`,
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Could not fetch PDF.' },
      { status: 502 },
    );
  }
}
