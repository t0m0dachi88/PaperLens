import assert from 'node:assert/strict';
import test from 'node:test';
import { McpToolSource, discoverMcpServer } from '@tensorpass/aiconnect';
import { GET as getCatalog } from '../../.well-known/ai-catalog.json/route.ts';
import { GET as getServerCard } from '../../mcp/server-card/route.ts';
import { DELETE, GET, POST } from './route.ts';

const MCP_URL = 'http://localhost:3000/api/mcp';
let nextId = 1;

async function rpc(method: string, params: Record<string, unknown> = {}, ip = '198.51.100.1') {
  const response = await POST(new Request(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-real-ip': ip,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  assert.equal(response.headers.get('mcp-session-id'), null);
  const data = (await response.text()).split('\n').find((line) => line.startsWith('data: '));
  assert.ok(data, 'SSE stream carries JSON-RPC result');
  return JSON.parse(data.slice('data: '.length)).result;
}

test('initialize answers with paperlens serverInfo and stateless transport', async () => {
  const result = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'paperlens-test', version: '0.1.0' },
  });
  assert.equal(result.serverInfo.name, 'paperlens');
});

test('tools/list exposes 5 read-only research and RAG tools', async () => {
  const { tools } = await rpc('tools/list');
  const names = tools.map((t: { name: string }) => t.name);
  assert.deepEqual(names, [
    'list_research_categories',
    'search_papers',
    'retrieve_paper_chunks',
    'get_paper_outline',
    'read_paper_section',
  ]);
  for (const tool of tools as { name: string; annotations?: { readOnlyHint?: boolean } }[]) {
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} should be readOnlyHint: true`);
  }
});

test('list_research_categories returns valid categories and sort options', async () => {
  const res = await rpc('tools/call', { name: 'list_research_categories', arguments: {} });
  assert.equal(res.isError, false);
  const parsed = JSON.parse(res.content[0].text);
  assert.ok(parsed.categories.some((c: { code: string }) => c.code === 'cs.AI'));
  assert.ok(parsed.sortOptions.includes('submittedDate'));
});

test('get_paper_outline and read_paper_section reject invalid arXiv IDs safely', async () => {
  const badOutline = await rpc('tools/call', {
    name: 'get_paper_outline',
    arguments: { arxivId: 'https://evil.test/steal' },
  });
  assert.equal(badOutline.isError, true);
  assert.match(badOutline.content[0].text, /invalid arxiv id/i);

  const badSection = await rpc('tools/call', {
    name: 'read_paper_section',
    arguments: { arxivId: 'not-valid', section: 'Results' },
  });
  assert.equal(badSection.isError, true);
  assert.match(badSection.content[0].text, /invalid arxiv id/i);
});

test('McpToolSource lists and invokes tools end-to-end through /api/mcp', async () => {
  const source = new McpToolSource(MCP_URL, 'paperlens-test', {
    fetch: (url, init) => POST(new Request(url, init)),
    announce: false,
  });
  const listed = await source.listTools();
  assert.equal(listed.length, 5);
  const raw = await source.callTool('list_research_categories', {});
  assert.equal(typeof raw, 'string');
  assert.match(raw as string, /cs\.AI/);
});

test('discoverMcpServer discovers /api/mcp via Server Card link and .well-known AI Catalog', async () => {
  const origin = 'http://localhost:3000';
  const localFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const req = new Request(url);
    if (url.endsWith('/mcp/server-card')) return getServerCard(req);
    if (url.endsWith('/.well-known/ai-catalog.json')) return getCatalog(req);
    return new Response('Not found', { status: 404 });
  };
  const viaLink = await discoverMcpServer({ origin, links: ['/mcp/server-card'], fetch: localFetch });
  const viaCatalog = await discoverMcpServer({ origin, fetch: localFetch });
  assert.equal(viaLink?.found, 'link');
  assert.equal(viaLink?.endpoint, `${origin}/api/mcp`);
  assert.equal(viaCatalog?.found, 'catalog');
  assert.equal(viaCatalog?.endpoint, `${origin}/api/mcp`);
});

test('GET and DELETE return 405 Method Not Allowed', () => {
  assert.equal(GET().status, 405);
  assert.equal(DELETE().status, 405);
});

test('rate limiter enforces 60 req/min with 429 and Retry-After', async () => {
  const postFrom = (ip: string, body: string) => POST(new Request(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-real-ip': ip,
    },
    body,
  }));
  const ping = () => JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'ping' });

  for (let i = 0; i < 60; i += 1) {
    const res = await postFrom('198.51.100.41', ping());
    assert.equal(res.status, 200);
    await res.text();
  }
  const refused = await postFrom('198.51.100.41', ping());
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('retry-after')) >= 1);

  const other = await postFrom('198.51.100.42', ping());
  assert.equal(other.status, 200);
  await other.text();
});

test('request bodies exceeding 16 KB return 413 Payload Too Large', async () => {
  const base = JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'ping' });
  const oversized = base + ' '.repeat(16_385 - Buffer.byteLength(base));
  const res = await POST(new Request(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-real-ip': '198.51.100.55',
    },
    body: oversized,
  }));
  assert.equal(res.status, 413);
});
