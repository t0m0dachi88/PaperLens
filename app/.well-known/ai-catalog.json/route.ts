function hostOf(request: Request): string {
  return request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
    || request.headers.get('host')?.trim()
    || new URL(request.url).host;
}

export async function GET(request: Request): Promise<Response> {
  const host = hostOf(request).replace(/:\d+$/, '');
  const catalog = {
    specVersion: '1.0',
    entries: [
      {
        identifier: `urn:air:${host}:mcp:paperlens`,
        type: 'application/mcp-server-card+json',
        url: '/mcp/server-card',
      },
    ],
  };

  return new Response(JSON.stringify(catalog, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/ai-catalog+json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
