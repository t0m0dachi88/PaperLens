import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeArxivId, parseArxivAtom } from './arxiv.ts';
import {
  clearScrapeCache,
  findPaperSection,
  parseMarkdownSections,
  scrapeArxivPaper,
} from './bloodScraper.ts';
import { createLocalEmbeddingProvider, hybridRankChunks } from './embeddings.ts';
import {
  buildRepresentativeContext,
  chunkSectionSpans,
  cleanExtractedText,
  splitPagesIntoSections,
} from './pdfRag.ts';
import type { ProcessedPaper } from './pdfRag.ts';

test('normalizeArxivId accepts plain IDs, prefixed IDs, and arXiv URLs while rejecting non-arXiv strings', () => {
  assert.equal(normalizeArxivId('1706.03762'), '1706.03762');
  assert.equal(normalizeArxivId('arXiv:1706.03762v7'), '1706.03762v7');
  assert.equal(normalizeArxivId('https://arxiv.org/abs/2305.18290'), '2305.18290');
  assert.equal(normalizeArxivId('https://arxiv.org/pdf/2005.14165.pdf'), '2005.14165');
  assert.equal(normalizeArxivId('https://evil.example.com/ssrf'), null);
  assert.equal(normalizeArxivId('not-an-id'), null);
});

test('parseArxivAtom extracts title, authors, categories, and links from Atom XML', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>http://arxiv.org/abs/1706.03762v7</id>
      <updated>2023-08-02T00:41:18Z</updated>
      <published>2017-06-12T17:57:34Z</published>
      <title>Attention Is All
        You Need</title>
      <summary>We propose the Transformer, based solely on attention mechanisms.</summary>
      <author><name>Ashish Vaswani</name></author>
      <author><name>Noam Shazeer</name></author>
      <category term="cs.CL"/>
      <category term="cs.LG"/>
    </entry>
  </feed>`;
  const papers = parseArxivAtom(xml);
  assert.equal(papers.length, 1);
  assert.equal(papers[0].arxivId, '1706.03762');
  assert.equal(papers[0].title, 'Attention Is All You Need');
  assert.deepEqual(papers[0].authors, ['Ashish Vaswani', 'Noam Shazeer']);
  assert.deepEqual(papers[0].categories, ['cs.CL', 'cs.LG']);
  assert.equal(papers[0].paperUrl, 'https://arxiv.org/abs/1706.03762');
});

test('parseMarkdownSections strips arXiv chrome, preserves empty parent headings, and bundles subsections', () => {
  const md = [
    'arXiv is now an independent nonprofit! [Learn more](https://arxiv.org)',
    '# Computer Science > Computation and Language',
    '# Attention Is All You Need',
    'The dominant sequence transduction models rely on recurrence and convolutions.',
    '## 3 Model Architecture',
    'Most competitive neural sequence transduction models have an encoder-decoder structure. Figure 1 â€£ Model.',
    '### 3.1 Encoder and Decoder Stacks',
    'The encoder is composed of a stack of N = 6 identical layers.',
    '## 6 Results',
    '### 6.1 Machine Translation',
    'On WMT 2014 English-to-German translation, Transformer achieves 28.4 BLEU.',
    'Experimental support, please [view the build logs](https://arxiv.org/logs)',
    '## Instructions for reporting errors',
    'Click here to report a LaTeXML bug.',
  ].join('\n');

  const parsed = parseMarkdownSections(md, 'arXiv:1706.03762');
  assert.equal(parsed.title, 'Attention Is All You Need');
  assert.deepEqual(
    parsed.sections.map((s) => s.heading),
    ['Abstract', '3 Model Architecture', '3.1 Encoder and Decoder Stacks', '6 Results', '6.1 Machine Translation'],
  );

  const arch = findPaperSection(
    {
      arxivId: '1706.03762',
      title: parsed.title,
      sourceUrl: 'https://arxiv.org/html/1706.03762',
      paperUrl: 'https://arxiv.org/abs/1706.03762',
      pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
      extractor: 'blood-browser',
      htmlIncomplete: false,
      scrapedAt: new Date().toISOString(),
      durationMs: 100,
      totalChars: md.length,
      sections: parsed.sections,
    },
    'Model Architecture',
  );
  assert.ok(arch);
  assert.deepEqual(arch.includedSubsections, ['3.1 Encoder and Decoder Stacks']);
  assert.match(arch.content, /Figure 1 ‣ Model/);
  assert.match(arch.content, /stack of N = 6 identical layers/);

  const results = findPaperSection(
    {
      arxivId: '1706.03762',
      title: parsed.title,
      sourceUrl: 'https://arxiv.org/html/1706.03762',
      paperUrl: 'https://arxiv.org/abs/1706.03762',
      pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
      extractor: 'blood-browser',
      htmlIncomplete: false,
      scrapedAt: new Date().toISOString(),
      durationMs: 100,
      totalChars: md.length,
      sections: parsed.sections,
    },
    'Results',
  );
  assert.ok(results);
  assert.match(results.content, /28\.4 BLEU/);
  assert.doesNotMatch(results.content, /view the build logs/i);
});

test('scrapeArxivPaper falls back from html to abs when HTML version is unavailable and caches results', async () => {
  clearScrapeCache();
  const seenUrls: string[] = [];
  const fakeFetcher = async (url: string) => {
    seenUrls.push(url);
    if (url.includes('/html/')) {
      return { markdown: 'No HTML for 9999.99999', extractor: 'blood-browser' as const };
    }
    return {
      markdown: '# Sample Paper\n\n## Abstract\n\nThis paper demonstrates fast zero-Chromium Markdown extraction for MCP servers.',
      extractor: 'blood-browser' as const,
    };
  };

  const first = await scrapeArxivPaper('9999.99999', fakeFetcher);
  assert.equal(first.extractor, 'blood-browser');
  assert.equal(seenUrls.length, 2);
  assert.match(first.sourceUrl, /\/abs\/9999\.99999$/);

  const match = findPaperSection(first, 'abstract');
  assert.ok(match);
  assert.match(match.content, /zero-Chromium/);

  await scrapeArxivPaper('9999.99999', fakeFetcher);
  assert.equal(seenUrls.length, 2);
});

test('PDF RAG pipeline preserves page numbers, chunks sections, embeds, and ranks relevant chunks first', async () => {
  const pages = [
    {
      pageNumber: 1,
      text: 'Abstract\nWe introduce a new transformer archi-\ntecture based solely on self-attention mechanisms for sequence transduction.',
    },
    {
      pageNumber: 4,
      text: '3.2 Scaled Dot-Product Attention\nWe compute the dot products of the query with all keys, divide each by sqrt(d_k), and apply a softmax function to obtain the weights on the values.',
    },
    {
      pageNumber: 8,
      text: '6.1 Machine Translation\nTable 2 summarizes our results on WMT 2014 English-to-German translation where Transformer (big) achieves 28.4 BLEU and English-to-French reaches 41.8 BLEU.',
    },
  ];

  assert.match(cleanExtractedText('archi-\ntecture'), /architecture/);

  const spans = splitPagesIntoSections(pages);
  assert.equal(spans.length, 3);
  assert.equal(spans[1].pageStart, 4);
  assert.equal(spans[2].pageStart, 8);

  const rawChunks = chunkSectionSpans(spans);
  const embedder = createLocalEmbeddingProvider();
  const vectors = await embedder.embed(rawChunks.map((c) => `${c.section}\n${c.text}`));
  const chunks = rawChunks.map((c, i) => ({ ...c, embedding: vectors[i] }));

  const [queryVec] = await embedder.embed(['What does Table 2 demonstrate about WMT 2014 BLEU scores?']);
  const top = hybridRankChunks(chunks, 'What does Table 2 demonstrate about WMT 2014 BLEU scores?', queryVec, 2);
  assert.equal(top[0].chunk.section, '6.1 Machine Translation');
  assert.equal(top[0].chunk.pageStart, 8);

  const paper: ProcessedPaper = {
    arxivId: '1706.03762',
    processingVersion: 'pdf-rag-v1',
    contentHash: 'abc123',
    title: 'Attention Is All You Need',
    authors: ['Ashish Vaswani'],
    published: '2017-06-12',
    categories: ['cs.CL'],
    abstract: 'Abstract',
    paperUrl: 'https://arxiv.org/abs/1706.03762',
    pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
    source: 'pdf',
    embeddingProvider: embedder.name,
    pageCount: 15,
    sectionNames: spans.map((s) => s.section),
    chunks,
    processedAt: new Date().toISOString(),
    durationMs: 12,
  };
  const ctx = buildRepresentativeContext(paper, 5_000);
  assert.match(ctx, /\[Section: 6\.1 Machine Translation \| Page 8\]/);
});
