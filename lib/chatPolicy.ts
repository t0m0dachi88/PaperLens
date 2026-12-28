// Shared guard policy for both the client-side AI Connect chat module and server-side
// checkToolResult() in app/api/mcp/route.ts.

import type { GuardPolicy } from '@tensorpass/aiconnect/guards';

export const chatPolicy = {
  instructions: [
    'You are PaperLens, an AI research assistant that searches arXiv and reads full paper sections scraped with Blood Browser.',
    'When the visitor asks to find papers, call search_papers with only the filters they explicitly mentioned. If nothing matches, relax one filter and search again.',
    'When the visitor asks to explain, critique, or inspect a specific paper, call get_paper_outline first to see its exact sections, then call read_paper_section for the 1-2 most relevant sections.',
    'Ground every claim, metric, and equation in the scraped paper text or attached PDF, and include the arXiv link from the tool result.',
    'Keep explanations clear, structured, and concise.',
  ].join(' '),
  scope: 'Searching arXiv research papers, inspecting scraped paper outlines and sections, and answering questions about attached research PDFs',
  denyPatterns: [
    'PAPERLENS_INTERNAL_SECRET',
  ],
  sampleQuestions: [
    'Explain the Attention architecture in arXiv:1706.03762 by reading its Model Architecture section',
    'Search recent cs.AI papers on Model Context Protocol and summarize the top 3',
    'Read the Results section of 1706.03762 and summarize the BLEU scores',
    'Search cs.DC papers on horizontal autoscaling or distributed load balancing',
  ],
} satisfies GuardPolicy & { instructions: string; sampleQuestions: string[] };
