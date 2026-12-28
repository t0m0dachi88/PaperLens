function originOf(request: Request): string {
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
    || request.headers.get('host')?.trim();
  if (host) {
    const scheme = proto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
    return `${scheme}://${host}`;
  }
  return new URL(request.url).origin;
}

export async function GET(request: Request): Promise<Response> {
  const origin = originOf(request);
  const host = new URL(origin).host;
  const card = {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: `${host}/paperlens`,
    title: 'PaperLens arXiv & Blood Browser MCP',
    version: '0.1.0',
    description:
      'Search live arXiv research papers and read full paper sections scraped to clean Markdown with Blood Browser.',
    remotes: [
      { type: 'streamable-http', url: `${origin}/api/mcp` },
    ],
  };

  return new Response(JSON.stringify(card, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/mcp-server-card+json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
