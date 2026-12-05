import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@yetari/ui', '@yetari/api-client'],
  poweredByHeader: false,
  experimental: {
    // Partner portal: product photos (up to the photo limit in the Rules center, 8 MB by default)
    // and catalogue files (10 MB) go through server actions.
    serverActions: { bodySizeLimit: '12mb' },
  },
};

export default nextConfig;
