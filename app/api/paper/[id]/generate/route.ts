import { normalizeArxivId } from '../../../../../lib/arxiv.ts';
import { hasServerLlm, streamServerChat } from '../../../../../lib/llm.ts';
import { buildRepresentativeContext, processArxivPaper } from '../../../../../lib/pdfRag.ts';
import { buildPaperAnalysisMessages, buildPaperExplanationMessages } from '../../../../../lib/prompts.ts';

export const maxDuration = 60;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!hasServerLlm()) {
    return Response.json(
      { error: 'No server LLM_API_KEY configured. Use TensorPass AI Wallet to stream directly.' },
      { status: 501 },
    );
  }

  const { id } = await context.params;
  const arxivId = normalizeArxivId(decodeURIComponent(id));
  if (!arxivId) {
    return Response.json({ error: 'Invalid arXiv ID.' }, { status: 400 });
  }

  let body: { mode?: string } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const mode = body.mode === 'analysis' ? 'analysis' : 'explanation';

  try {
    const paper = await processArxivPaper(arxivId);
    const input = {
      arxivId: paper.arxivId,
      title: paper.title,
      authors: paper.authors,
      published: paper.published,
      contextText: buildRepresentativeContext(paper, 16_000),
    };
    const messages = mode === 'analysis'
      ? buildPaperAnalysisMessages(input)
      : buildPaperExplanationMessages(input);

    const stream = await streamServerChat(messages, request.signal);
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Generation failed.' },
      { status: 502 },
    );
  }
}
