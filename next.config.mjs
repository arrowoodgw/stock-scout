/** @type {import('next').NextConfig} */
const nextConfig = {
  // One switch: the browser follows the server's DATA_MODE.
  env: {
    NEXT_PUBLIC_DATA_MODE: (process.env.DATA_MODE ?? 'mock').toLowerCase()
  },
  experimental: {
    // Required to enable instrumentation.ts (server startup hook)
    instrumentationHook: true
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
