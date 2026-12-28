# PaperLens

**An AI-powered research paper assistant built with [TensorPass AI Connect](https://github.com/tensorpass/aiconnect), [Blood Browser](https://github.com/context-dot-dev/blood-browser), and a Vercel-ready PDF RAG pipeline.**

Discover live arXiv papers, inspect the PDF side-by-side with a structured 10-section AI explanation and grounded analysis, and ask follow-up questions backed by semantic chunk retrieval with clickable page citations.

Visitors bring their own ChatGPT, Claude, Gemini, Grok, or OpenRouter account through **TensorPass AI Wallet** — zero inference bill and zero provider API keys required on the server (with optional server-side LLM and embedding configuration).

---

## Features

### 1. Research Paper Discovery (`/`)
- Live arXiv search by topic keyword or direct arXiv ID / URL (e.g. `1706.03762`)
- Domain filters (`All`, `AI`, `ML`, `NLP`, `Systems`, `Vision`)
- Displays title, authors, abstract preview, publication date, research domain, and PDF availability

### 2. Split-Screen Paper Workspace (`/paper/[id]`)
- **Left pane:** Paper metadata, same-origin embedded PDF viewer (`/api/paper/[id]/pdf`), and page navigation (`Prev / Page X of N / Next`)
- **Right pane — Explanation:** Streamed 10-section explanation with section jump navigation:
  1. Simple Overview
  2. Research Problem
  3. Objectives
  4. Methodology
  5. Technical Concepts
  6. Equations
  7. Experiments
  8. Results
  9. Limitations
  10. Conclusion
- **Right pane — Analysis:** Grounded breakdown of Key Contributions, Main Findings, Important Technical Concepts, Research Limitations, and Potential Future Research Directions

### 3. RAG AI Research Chat (`AI Chat` tab)
- Conversational streaming chat powered by `@tensorpass/aiconnect-react` (`<AiChatInline>`) and a stateless Streamable HTTP MCP server (`/api/mcp`)
- Retrieves only the top relevant PDF chunks per question (never dumps the full paper on every turn)
- Renders clickable **source citation pills** (`Section · p. N`) under each answer that jump the PDF viewer straight to the referenced page
- Conversation history, suggested research questions, and one-click fresh conversation (`New chat`)

---

## Architecture

```text
arXiv PDF
  └─▶ Per-Page Text Extraction (pdfjs-dist; Blood Browser HTML fallback)
        └─▶ Cleaning & Section Heading Detection
              └─▶ Overlapping Semantic Chunking (section + pageStart/pageEnd)
                    └─▶ Embedding Generation (configurable API or built-in 384-dim hybrid vectors)
                          └─▶ Hybrid Vector + BM25 Retrieval (MCP: retrieve_paper_chunks)
                                └─▶ LLM (TensorPass AI Wallet or optional server LLM)
                                      └─▶ Streamed Grounded Answer with Page Citations
```

### Tech Stack
- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4
- **AI & MCP:** `@tensorpass/aiconnect`, `@tensorpass/aiconnect-react`, `@modelcontextprotocol/sdk`
- **Paper Scraping & PDF Processing:** arXiv Atom API (`lib/arxiv.ts`), `@context-dot-dev/blood-browser` (`lib/bloodScraper.ts`), `pdfjs-dist` (`lib/pdfRag.ts`)
- **Retrieval & Prompts:** Modular embeddings (`lib/embeddings.ts`), separated prompts (`lib/prompts.ts`), configurable LLM streaming (`lib/llm.ts`)

### MCP Tools (`/api/mcp`)

| Tool | Purpose |
| --- | --- |
| `list_research_categories` | Returns supported arXiv category codes and sort options |
| `search_papers` | Searches live arXiv papers by query, category, and sort order |
| `retrieve_paper_chunks` | Runs semantic + BM25 retrieval over indexed PDF chunks with exact section & page numbers |
| `get_paper_outline` | Scrapes a paper's clean section outline using Blood Browser |
| `read_paper_section` | Reads a full section (bundling subsections) from the Blood-Browser-scraped Markdown |

Discovery endpoints published automatically:
- `<link rel="mcp" href="/mcp/server-card" />`
- `/mcp/server-card` (`application/mcp-server-card+json`)
- `/.well-known/ai-catalog.json` (`application/ai-catalog+json`)
- `/.well-known/tensorpass-site.txt` (when `NEXT_PUBLIC_TENSORPASS_SITE_KEY` is set)

---

## Quick Start (Local Development)

**Prerequisites:** Node.js 22+ (tested on Node 26).

```bash
git clone https://github.com/t0m0dachi88/PaperLens.git
cd PaperLens
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`, connect your AI account with [AI Wallet](https://tensorpass.app) (or configure `LLM_API_KEY` in `.env.local`), and select any paper.

### Scripts

```bash
npm test           # Run unit, RAG pipeline, and MCP route tests (14 tests)
npm run typecheck  # Strict TypeScript check
npm run build      # Production Next.js build
npm run start      # Start production server
```

### Verify MCP Server with TensorPass `mcp-check`

While the app is running on `http://localhost:3000`:

```bash
node path/to/aiconnect/integrations/claude-code/skills/aiconnect-mcp-tools/scripts/mcp-check.mjs \
  --url http://localhost:3000/api/mcp \
  --calls ./mcp-check-calls.json
```

---

## Environment Variables

All environment variables are optional for a zero-cost TensorPass demo. Never expose server API keys with `NEXT_PUBLIC_`.

| Variable | Default | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_TENSORPASS_SITE_KEY` | *(unset)* | Public site key from `https://plan.tensorpass.app/sites` for Free Answers and TensorPass Explore domain verification. |
| `LLM_API_KEY` | *(unset)* | Optional server-side OpenAI-compatible API key (OpenAI, OpenRouter, Groq, etc.) for streaming Explanation & Analysis without AI Wallet. |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Base URL for the optional server-side LLM provider. |
| `LLM_MODEL` | `gpt-4o-mini` | Model ID for the optional server-side LLM provider. |
| `EMBEDDING_API_KEY` | *(unset)* | Optional OpenAI-compatible API key for remote embeddings. When unset, uses the built-in deterministic 384-dim hybrid vector embedder. |
| `EMBEDDING_BASE_URL` | `https://api.openai.com/v1` | Base URL for the optional embedding provider. |
| `EMBEDDING_MODEL` | `text-embedding-3-small` | Model ID for the optional embedding provider. |

---

## Deployment on Vercel

PaperLens is designed for single-project serverless deployment on Vercel with no separate backend server or database to manage.

1. Push the repository to GitHub.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository (**Framework Preset:** Next.js).
3. *(Optional)* Add `NEXT_PUBLIC_TENSORPASS_SITE_KEY` (and optional `LLM_API_KEY` / `EMBEDDING_API_KEY`) under **Settings → Environment Variables**.
4. Click **Deploy**.
5. *(Optional)* Verify `https://<your-domain>/.well-known/tensorpass-site.txt` and `https://<your-domain>/mcp/server-card` after deployment.

---

## Known Limitations

- **Ephemeral serverless cache:** Processed PDF chunks and embeddings are cached in memory per warm serverless instance (keyed by `arxivId:pdf-rag-v1` + content hash). Cold starts re-extract the PDF (~1–3 seconds for typical papers). For multi-instance persistence, back `lib/pdfRag.ts` with Redis or Postgres (`pgvector`).
- **Scanned / image-only PDFs:** `pdfjs-dist` extracts embedded text layers; PDFs without a text layer automatically fall back to arXiv's HTML/abstract scrape via Blood Browser.
- **Mobile PDF viewer navigation:** Inline `#page=N` jumps rely on desktop browser PDF viewers (Chrome, Edge, Firefox). Mobile browsers can use the `PDF ↗` button to open the document directly.

---

## License

Apache-2.0
