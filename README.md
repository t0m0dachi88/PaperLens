# PaperLens — Research Paper Explorer (TensorPass AI Connect + Blood Browser)

Search live **arXiv** research papers, scrape full paper sections to clean Markdown with **[Blood Browser](https://github.com/context-dot-dev/blood-browser)** (a 26 MB zero-Chromium headless browser), or drop your own research PDFs — powered by your visitors' own ChatGPT, Claude, Gemini, Grok, or OpenRouter accounts via **[TensorPass AI Connect](https://github.com/tensorpass/aiconnect)**.

Zero LLM API keys held on the server. Zero inference bill for the site owner.

## How It Works

```mermaid
sequenceDiagram
    participant UI as PaperLens UI + AiChatInline
    participant Wallet as Visitor AI Wallet / Provider
    participant MCP as Next.js /api/mcp (Stateless Streamable HTTP)
    participant Blood as Blood Browser + arXiv
    UI->>Wallet: connect() & ask about a paper (or drop a PDF)
    UI->>MCP: tools/list (4 read-only tools)
    Wallet-->>UI: tool_call (search_papers / get_paper_outline / read_paper_section)
    UI->>MCP: tools/call
    MCP->>Blood: live arXiv search or Blood Browser Markdown scrape
    Blood-->>MCP: structured paper sections (cached 15 min)
    MCP-->>UI: guarded SSE tool result
    UI->>Wallet: grounded paper section text
    Wallet-->>UI: cited explanation
```

## MCP Tools (`/api/mcp`)

| Tool | Annotations | Purpose |
| --- | --- | --- |
| `list_research_categories` | `readOnlyHint: true` | Lists supported arXiv categories (`cs.AI`, `cs.LG`, `cs.CL`, `cs.DC`, `cs.SE`, `cs.CV`, `cs.RO`, `stat.ML`) and valid sort options. |
| `search_papers` | `readOnlyHint: true`, `openWorldHint: true` | Searches live arXiv papers by `query`, optional `category`, `sort`, and `limit` (`1–10`). |
| `get_paper_outline` | `readOnlyHint: true`, `openWorldHint: true` | Scrapes an arXiv paper (`arxiv.org/html/<id>`, falling back to `/abs/<id>`) into clean Markdown via **Blood Browser** and returns its numbered section outline. |
| `read_paper_section` | `readOnlyHint: true`, `openWorldHint: true` | Returns the full Markdown text of a requested section (bounded to 10,000 chars) from the Blood-Browser-scraped paper. |

## Security & TensorPass Best Practices

- **No SSRF:** MCP tools never take arbitrary URLs from the model — only validated arXiv IDs (`^\d{4}\.\d{4,5}(?:v\d+)?$`).
- **Stateless Streamable HTTP MCP:** `WebStandardStreamableHTTPServerTransport` with `sessionIdGenerator: undefined`, SSE streaming, `16 KB` body cap (`413`), `60 req/min` per-IPv4/IPv6 `/64` rate limiter (`429`), and `405` on `GET`/`DELETE`.
- **Server + Client Guards:** Shared `GuardPolicy` checked via `checkToolResult()` before leaving `/api/mcp`.
- **Native PDF & Image Attachments:** `<AiChatInline attachments={{}} />` lets visitors drop local research PDFs or equation screenshots directly into chat.
- **Full MCP Discovery:** `<link rel="mcp" href="/mcp/server-card" />`, `/mcp/server-card` (`application/mcp-server-card+json`), `/.well-known/ai-catalog.json` (`application/ai-catalog+json`), and `/.well-known/tensorpass-site.txt`.

## Run Locally

```bash
npm install
npm test
npm run typecheck
npm run dev
```

Open `http://localhost:3000`.

### Verify Live MCP Server with TensorPass `mcp-check`

While the app is running on port 3000:

```bash
node ../aiconnect/integrations/claude-code/skills/aiconnect-mcp-tools/scripts/mcp-check.mjs \
  --url http://localhost:3000/api/mcp \
  --calls ./mcp-check-calls.json
```
