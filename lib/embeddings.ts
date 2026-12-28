// Modular, configurable embedding and vector retrieval layer.
// - If EMBEDDING_API_KEY is set, calls an OpenAI-compatible /v1/embeddings endpoint.
// - Otherwise uses a fast, deterministic 384-dim local hybrid token + bigram + trigram vector
//   embedder with cosine similarity + BM25 lexical boost (zero external API keys, Vercel-ready).

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

const LOCAL_DIM = 384;
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for', 'from', 'has', 'have', 'how', 'in',
  'into', 'is', 'it', 'its', 'may', 'of', 'on', 'or', 'our', 'show', 'that', 'the', 'their', 'these', 'this', 'to',
  'use', 'using', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'why', 'with',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

// Fast FNV-1a 32-bit hash for feature hashing into a fixed dense vector.
function fnv1a(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export function embedLocally(text: string, dimensions = LOCAL_DIM): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  const tokens = tokenize(text);

  const addFeature = (feature: string, weight: number) => {
    const h = fnv1a(feature);
    const idx = h % dimensions;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    addFeature(`w:${tok}`, 1.0);
    // Stem-like prefix for morphological recall (e.g. attention / attentive, regularize / regularization).
    if (tok.length >= 5) {
      addFeature(`p:${tok.slice(0, 5)}`, 0.45);
    }
    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]}`, 0.75);
    }
  }

  return l2Normalize(vec);
}

export function createLocalEmbeddingProvider(): EmbeddingProvider {
  return {
    name: 'local-hybrid-384',
    dimensions: LOCAL_DIM,
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((text) => embedLocally(text, LOCAL_DIM));
    },
  };
}

export function createOpenAiEmbeddingProvider(config: {
  apiKey: string;
  baseUrl: string;
  model: string;
}): EmbeddingProvider {
  const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/embeddings`;
  return {
    name: `remote:${config.model}`,
    dimensions: 1536,
    async embed(texts: string[]): Promise<number[][]> {
      if (texts.length === 0) return [];
      const vectors: number[][] = [];
      const BATCH_SIZE = 64;
      for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const batch = texts.slice(i, i + BATCH_SIZE);
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({ model: config.model, input: batch }),
          signal: AbortSignal.timeout(25_000),
        });
        if (!response.ok) {
          throw new Error(`Embedding API returned HTTP ${response.status}`);
        }
        const json = (await response.json()) as {
          data?: { embedding: number[]; index: number }[];
        };
        const sorted = [...(json.data ?? [])].sort((a, b) => a.index - b.index);
        for (const item of sorted) {
          vectors.push(l2Normalize(item.embedding));
        }
      }
      return vectors;
    },
  };
}

export function getEmbeddingProvider(): EmbeddingProvider {
  const apiKey = process.env.EMBEDDING_API_KEY?.trim();
  if (apiKey) {
    return createOpenAiEmbeddingProvider({
      apiKey,
      baseUrl: process.env.EMBEDDING_BASE_URL?.trim() || 'https://api.openai.com/v1',
      model: process.env.EMBEDDING_MODEL?.trim() || 'text-embedding-3-small',
    });
  }
  return createLocalEmbeddingProvider();
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
  }
  return dot;
}

export interface ScoredChunk<T> {
  chunk: T;
  score: number;
}

export function hybridRankChunks<T extends { text: string; section: string; embedding: number[] }>(
  chunks: readonly T[],
  query: string,
  queryEmbedding: readonly number[],
  topK = 5,
): ScoredChunk<T>[] {
  if (chunks.length === 0) return [];

  const queryTokens = tokenize(query);
  const querySet = new Set(queryTokens);

  // Compute document frequency for lightweight BM25-style lexical boost.
  const df = new Map<string, number>();
  const chunkTokens = chunks.map((chunk) => {
    const tokens = tokenize(`${chunk.section} ${chunk.text}`);
    const seen = new Set(tokens);
    for (const tok of seen) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
    return tokens;
  });

  const avgLen = chunkTokens.reduce((sum, t) => sum + t.length, 0) / Math.max(chunks.length, 1);
  const k1 = 1.2;
  const b = 0.75;

  const scored: ScoredChunk<T>[] = chunks.map((chunk, i) => {
    const semantic = cosineSimilarity(queryEmbedding, chunk.embedding);
    const tokens = chunkTokens[i];
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }

    let bm25 = 0;
    for (const qTok of querySet) {
      const freq = tf.get(qTok) ?? 0;
      if (freq === 0) continue;
      const docFreq = df.get(qTok) ?? 0;
      const idf = Math.log(1 + (chunks.length - docFreq + 0.5) / (docFreq + 0.5));
      const denom = freq + k1 * (1 - b + b * (tokens.length / Math.max(avgLen, 1)));
      bm25 += idf * ((freq * (k1 + 1)) / denom);
    }

    // Boost exact heading matches (e.g. "Table 2", "Limitations", "Equations").
    const sectionLower = chunk.section.toLowerCase();
    const headingHit = queryTokens.some((tok) => sectionLower.includes(tok)) ? 0.15 : 0;
    const normalizedBm25 = bm25 / (bm25 + 4);
    const score = semantic * 0.65 + normalizedBm25 * 0.35 + headingHit;

    return { chunk, score };
  });

  return scored.sort((a, b) => b.score - a.score).slice(0, topK);
}
