# PaperLens — AI-Powered Research Paper Assistant

Minimal, Vercel-ready AI research paper assistant built with **Next.js (React + TypeScript)**, **Tailwind CSS**, **[TensorPass AI Connect](https://github.com/tensorpass/aiconnect)**, **[Blood Browser](https://github.com/context-dot-dev/blood-browser)**, and a Node.js **PDF RAG pipeline** (`pdfjs-dist` + configurable embeddings + hybrid vector retrieval).

Discover arXiv papers, view the PDF side-by-side with a structured 10-section AI explanation and 5-part grounded analysis, and chat interactively using RAG with clickable section & page citations.

## Three Primary Screens

1. **Discovery (`/`)** — Search arXiv topics or exact arXiv IDs with domain filters (`All`, `AI`, `ML`, `NLP`, `Systems`, `Vision`), showing title, authors, abstract, publication date, domain, and PDF availability.
2. **Paper Workspace (`/paper/[id]`)** — Clean split-screen:
   - **Left:** Paper metadata, same-origin embedded PDF viewer (`/api/paper/[id]/pdf`), and page navigation (`Prev / Page X of N / Next`).
   - **Right:**
     - **Explanation:** Streamed 10-section structured guide (`Simple Overview`, `Research Problem`, `Objectives`, `Methodology`, `Technical Concepts`, `Equations`, `Experiments`, `Results`, `Limitations`, `Conclusion`) with section jump navigation.
     - **Analysis:** Grounded breakdown (`Key Contributions`, `Main Findings`, `Important Technical Concepts`, `Research Limitations`, `Potential Future Research Directions`).
3. **AI Research Chat (`AI Chat` tab in Workspace)** — Streaming RAG chat powered by TensorPass `<AiChatInline>` + stateless Streamable HTTP MCP (`/api/mcp`). Retrieves top-K relevant PDF chunks with exact section & page citations; clicking any source pill jumps the PDF viewer straight to that page.

## AI Engineering & RAG Pipeline

```text
Paper PDF (arXiv)
  -> Per-Page Text Extraction (pdfjs-dist, preserves page numbers; Blood Browser fallback)
  -> Document Cleaning & Heading Detection
  -> Semantic Chunking (overlapping chunks with section + pageStart/pageEnd metadata)
  -> Embedding Generation (configurable OpenAI-compatible API or built-in local 384-dim hybrid vectors)
  -> Hybrid Vector + BM25 Retrieval (/api/mcp -> retrieve_paper_chunks)
  -> LLM (visitor's own AI via TensorPass AI Wallet, or optional configurable server LLM)
  -> Streamed Grounded Answer with Clickable Page Citations
```

## Architecture & Key Files

- **Existing Scrapers (preserved untouched):** `lib/arxiv.ts` (arXiv Atom search), `lib/bloodScraper.ts` (Blood Browser Markdown scraper)
- **PDF RAG & Embeddings:** `lib/pdfRag.ts`, `lib/embeddings.ts`
- **Separated Prompts:** `lib/prompts.ts`
- **Configurable LLM Layer:** `lib/llm.ts` (optional server-side OpenAI-compatible streaming) + TensorPass AI Connect (`client.fetch` & `<AiChatInline>`)
- **Serverless API Routes:**
  - `GET /api/papers` — arXiv discovery search
  - `GET /api/paper/[id]/process` — PDF download, per-page extraction, chunking, embedding, and versioned caching (`pdf-rag-v1`)
  - `GET /api/paper/[id]/pdf` — validated same-origin PDF proxy for the embedded viewer
  - `POST /api/paper/[id]/generate` — optional server-side streaming for Explanation/Analysis when `LLM_API_KEY` is configured
  - `POST /api/mcp` — stateless Streamable HTTP MCP server (`list_research_categories`, `search_papers`, `retrieve_paper_chunks`, `get_paper_outline`, `read_paper_section`)
  - `GET /mcp/server-card`, `GET /.well-known/ai-catalog.json`, `GET /.well-known/tensorpass-site.txt`

## Setup & Local Development

Requires **Node.js 22+** (tested on Node 26).

```bash
npm install
cp .env.example .env.local
npm test
npm run typecheck
npm run dev
```

Open `http://localhost:3000`.

### Environment Variables

All environment variables are **optional** for a zero-cost TensorPass demo:

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_TENSORPASS_SITE_KEY` | Optional | Public site key from `https://plan.tensorpass.app/sites` enabling Free Answers & TensorPass Explore verification at `/.well-known/tensorpass-site.txt`. |
| `LLM_API_KEY` | Optional | Server-side OpenAI-compatible API key (OpenAI, OpenRouter, Groq, etc.) if you want Explanation/Analysis to stream without AI Wallet. Leave unset to run 100% on visitors' own AI via TensorPass AI Wallet. |
| `LLM_BASE_URL` | Optional | Defaults to `https://api.openai.com/v1`. |
| `LLM_MODEL` | Optional | Defaults to `gpt-4o-mini`. |
| `EMBEDDING_API_KEY` | Optional | OpenAI-compatible API key for remote embeddings. Leave unset to use the built-in deterministic 384-dim hybrid vector embedder. |
| `EMBEDDING_BASE_URL` | Optional | Defaults to `https://api.openai.com/v1`. |
| `EMBEDDING_MODEL` | Optional | Defaults to `text-embedding-3-small`. |

## Vercel Deployment

1. Push this repository to GitHub (e.g. `t0m0dachi88/paperlens-aiconnect`).
2. Import the repository in [Vercel](https://vercel.com/new) (Framework Preset: **Next.js** — auto-detected).
3. *(Optional)* Add `NEXT_PUBLIC_TENSORPASS_SITE_KEY` (and optional `LLM_API_KEY` / `EMBEDDING_API_KEY`) under **Project Settings → Environment Variables**.
4. Deploy. All routes run as Vercel Serverless Functions with no separate backend server or database required.

## Known Limitations

- **Serverless in-memory cache:** Processed PDF chunks and embeddings are cached in Node process memory (`arxivId:pdf-rag-v1`) per warm serverless instance. Cold starts re-extract the PDF (~1–3s for typical arXiv papers); for high-traffic production, plug Redis or Vercel Postgres (`pgvector`) into `lib/pdfRag.ts`.
- **Scanned / image-only PDFs:** `pdfjs-dist` extracts embedded text layers; image-only scanned PDFs without OCR text fall back to arXiv's HTML/abstract scrape via Blood Browser.
- **Browser PDF viewer page jumps:** Embedded PDF `#page=N` navigation uses the browser's native PDF viewer (works cleanly in desktop Chrome, Edge, and Firefox; mobile browsers may open the direct PDF link instead).
