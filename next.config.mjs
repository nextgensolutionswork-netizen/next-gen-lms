/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['lucide-react'],
  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns'],
  },
  outputFileTracingIncludes: {
    '/**': ['./node_modules/pdfkit/js/standard-fonts/**'],
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
      },
      {
        protocol: 'https',
        hostname: 'next-generpsolutions.com',
      },
      {
        protocol: 'https',
        hostname: 'crm.next-generpsolutions.com',
      },
      {
        protocol: 'https',
        hostname: 'next-gen-lms-omega.vercel.app',
      },
    ],
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
        async_hooks: false,
      };
    }
    return config;
  },
};

export default nextConfig;
