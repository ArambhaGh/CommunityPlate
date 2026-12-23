import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async rewrites() {
    // Serve static HTML for deep links without changing existing bookmarks.
    return {
      beforeFiles: ['login', 'explore', 'dashboard', 'leaderboard'].map(page => ({
        source: '/', has: [{ type: 'query' as const, key: 'page', value: page }],
        destination: '/' + page,
      })),
      afterFiles: [], fallback: [],
    };
  },
  output: 'standalone',
};

export default nextConfig;
