export async function GET(): Promise<Response> {
  const key = process.env.NEXT_PUBLIC_TENSORPASS_SITE_KEY?.trim();
  if (!key) {
    return new Response('Site key not configured yet.\n', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response(`tensorpass-key=${key}\n`, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
