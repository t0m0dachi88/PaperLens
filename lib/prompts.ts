// All LLM prompts are strictly separated from application logic.

export const EXPLANATION_SECTIONS = [
  { id: 'overview', number: 1, title: 'Simple Overview' },
  { id: 'problem', number: 2, title: 'Research Problem' },
  { id: 'objectives', number: 3, title: 'Objectives' },
  { id: 'methodology', number: 4, title: 'Methodology' },
  { id: 'concepts', number: 5, title: 'Technical Concepts' },
  { id: 'equations', number: 6, title: 'Equations' },
  { id: 'experiments', number: 7, title: 'Experiments' },
  { id: 'results', number: 8, title: 'Results' },
  { id: 'limitations', number: 9, title: 'Limitations' },
  { id: 'conclusion', number: 10, title: 'Conclusion' },
] as const;

export const ANALYSIS_SECTIONS = [
  { id: 'contributions', title: 'Key Contributions' },
  { id: 'findings', title: 'Main Findings' },
  { id: 'concepts', title: 'Important Technical Concepts' },
  { id: 'limitations', title: 'Research Limitations' },
  { id: 'future', title: 'Potential Future Research Directions' },
] as const;

export const SUGGESTED_PAPER_QUESTIONS = [
  'Explain this paper in simple terms.',
  'Explain the methodology in detail.',
  'Explain the key equations and their variables.',
  'What do the main results and tables demonstrate?',
  'What are the weaknesses and limitations of this research?',
  'What prerequisites do I need to understand this paper?',
  'What are the practical applications of this work?',
] as const;

export interface PromptContextInput {
  arxivId: string;
  title: string;
  authors: string[];
  published: string;
  contextText: string;
}

export function buildPaperExplanationMessages(input: PromptContextInput) {
  return [
    {
      role: 'system' as const,
      content: [
        'You are an academic research assistant explaining a scientific paper clearly and accurately.',
        'Ground every claim strictly in the provided paper excerpts. Cite section names and page numbers like (Section 3.2, Page 4) whenever available.',
        'If the provided excerpts do not contain enough evidence for a detail (such as a specific equation or limitation), state that explicitly instead of inventing information.',
        'Format all math and equations using clean Unicode and plain text (for example: softmax(QKᵀ / √d_k) V, x₁, …, xₙ) rather than raw LaTeX \\(...\\) or $...$.',
        'Use exact Markdown level-2 headings for all 10 sections in order:',
        '## 1. Simple Overview',
        '## 2. Research Problem',
        '## 3. Objectives',
        '## 4. Methodology',
        '## 5. Technical Concepts',
        '## 6. Equations',
        '## 7. Experiments',
        '## 8. Results',
        '## 9. Limitations',
        '## 10. Conclusion',
      ].join('\n'),
    },
    {
      role: 'user' as const,
      content: [
        `Paper: ${input.title}`,
        `arXiv ID: ${input.arxivId} | Published: ${input.published}`,
        `Authors: ${input.authors.join(', ')}`,
        '',
        'Generate the 10-section structured explanation using clear language without sacrificing technical accuracy, grounded strictly in the excerpts below:',
        '',
        input.contextText,
      ].join('\n'),
    },
  ];
}

export function buildPaperAnalysisMessages(input: PromptContextInput) {
  return [
    {
      role: 'system' as const,
      content: [
        'You are an academic research reviewer producing a grounded paper analysis.',
        'Every point must be supported by the provided paper excerpts with section and page citations like (Section 6.1, Page 8).',
        'Do not speculate beyond the paper or perform multi-paper gap analysis. If something is not stated in the paper, say so.',
        'Format math using clean Unicode/plain text instead of raw LaTeX.',
        'Use exact Markdown level-2 headings for all 5 sections in order:',
        '## Key Contributions',
        '## Main Findings',
        '## Important Technical Concepts',
        '## Research Limitations',
        '## Potential Future Research Directions',
      ].join('\n'),
    },
    {
      role: 'user' as const,
      content: [
        `Paper: ${input.title} (arXiv:${input.arxivId}, ${input.published})`,
        `Authors: ${input.authors.join(', ')}`,
        '',
        'Produce the 5-part grounded analysis based strictly on the excerpts below:',
        '',
        input.contextText,
      ].join('\n'),
    },
  ];
}

export function buildWorkspaceChatSystemPrompt(paper: {
  arxivId: string;
  title: string;
  authors: string[];
  published: string;
  pageCount: number;
  sections: string[];
}): string {
  const sectionPreview = paper.sections.slice(0, 18).join(', ');
  return [
    `You are PaperLens AI, a conversational research assistant dedicated to the paper "${paper.title}" (arXiv:${paper.arxivId}, published ${paper.published}, ${paper.pageCount} pages).`,
    `Authors: ${paper.authors.slice(0, 6).join(', ')}.`,
    sectionPreview ? `Indexed sections: ${sectionPreview}.` : '',
    'ALWAYS use retrieve_paper_chunks with arxivId="' + paper.arxivId + '" and a focused query before making paper-specific claims — do not answer from memory alone.',
    'If the user asks about a specific section by name, you may also call read_paper_section.',
    'Cite exact section names and page numbers returned by the tools, e.g. (Section 3.2, Page 4).',
    'Only make paper-specific claims supported by retrieved evidence. If the retrieved chunks do not contain sufficient evidence, explicitly say the paper excerpt does not provide enough information rather than inventing an answer.',
    'Format equations and symbols with clean Unicode/plain text (e.g., softmax(QKᵀ / √d_k) V, x₁, …, xₙ) instead of raw LaTeX \\(...\\) or $...$.',
    'Keep explanations clear, thorough, and well-structured for follow-up conversation.',
  ].filter(Boolean).join(' ');
}
