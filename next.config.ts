import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  turbopack: { root: import.meta.dirname },
  outputFileTracingRoot: import.meta.dirname,
  serverExternalPackages: ['@context-dot-dev/blood-browser', 'pdfjs-dist'],
};

export default nextConfig;
