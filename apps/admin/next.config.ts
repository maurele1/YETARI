import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@yetari/ui', '@yetari/api-client'],
  poweredByHeader: false,
};

export default nextConfig;
