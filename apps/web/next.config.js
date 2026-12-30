import { parseEnv } from './src/config/env.js';

const env = parseEnv(process.env);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Makes the validated value, including its default, available to the browser.
  env: { NEXT_PUBLIC_API_URL: env.NEXT_PUBLIC_API_URL },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
