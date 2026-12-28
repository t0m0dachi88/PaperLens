import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'PaperLens — Research Paper Explorer (TensorPass AI Connect + Blood Browser)',
  description:
    'Search live arXiv papers, scrape full paper sections to Markdown with Blood Browser, drop PDFs, and analyze them with your own AI account via TensorPass AI Connect.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="mcp" href="/mcp/server-card" />
      </head>
      <body>{children}</body>
    </html>
  );
}
