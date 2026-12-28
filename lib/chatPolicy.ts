// Shared guard policy for both the client-side AI Connect chat module and server-side
// checkToolResult() in app/api/mcp/route.ts.

import type { GuardPolicy } from '@tensorpass/aiconnect/guards';
import { SUGGESTED_PAPER_QUESTIONS } from './prompts.ts';

export const chatPolicy = {
  instructions: [
    'You are PaperLens, an AI research assistant backed by PDF RAG retrieval (retrieve_paper_chunks) and Blood Browser section reading (read_paper_section).',
    'Always call retrieve_paper_chunks before making paper-specific claims about equations, tables, methodology, experiments, results, or limitations.',
    'Cite exact section names and page numbers returned by retrieve_paper_chunks (for example: Section 3.2, Page 4).',
    'Only make claims supported by retrieved evidence; if the paper does not contain sufficient evidence, say so explicitly instead of inventing an answer.',
    'Format all math and equations using clean Unicode and plain text (for example: softmax(QKᵀ / √d_k) V, x₁, …, xₙ) instead of raw LaTeX \\(...\\) or $...$.',
  ].join(' '),
  scope: 'Discovering arXiv research papers, retrieving grounded PDF chunks with section/page citations, and answering questions about research papers',
  denyPatterns: [
    'PAPERLENS_INTERNAL_SECRET',
  ],
  sampleQuestions: [...SUGGESTED_PAPER_QUESTIONS],
} satisfies GuardPolicy & { instructions: string; sampleQuestions: string[] };
