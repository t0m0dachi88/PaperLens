import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeArxivId, parseArxivAtom } from './arxiv.ts';
import {
  clearScrapeCache,
  findPaperSection,
  parseMarkdownSections,
  scrapeArxivPaper,
} from './bloodScraper.ts';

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
  // Chrome & "Instructions for reporting errors" stripped; title block relabeled Abstract; empty "6 Results" preserved.
  assert.deepEqual(
    parsed.sections.map((s) => s.heading),
    ['Abstract', '3 Model Architecture', '3.1 Encoder and Decoder Stacks', '6 Results', '6.1 Machine Translation'],
  );

  // Reading parent "3 Model Architecture" repairs mojibake and bundles 3.1 subsection.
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

  // Reading empty parent "6 Results" bundles 6.1 and strips LaTeXML footer.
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

  // Second call hits cache without invoking fetcher again.
  await scrapeArxivPaper('9999.99999', fakeFetcher);
  assert.equal(seenUrls.length, 2);
});
