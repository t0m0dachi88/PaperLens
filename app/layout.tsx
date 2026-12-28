import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AiProviderShell } from '../components/AiProviderShell.tsx';
import './globals.css';

export const metadata: Metadata = {
  title: 'PaperLens — AI Research Paper Assistant',
  description:
    'Discover arXiv research papers, read PDFs side-by-side with structured AI explanations, and ask grounded RAG questions with section and page citations.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="mcp" href="/mcp/server-card" />
      </head>
      <body className="min-h-screen bg-stone-50 text-zinc-900">
        <AiProviderShell>{children}</AiProviderShell>
      </body>
    </html>
  );
}
