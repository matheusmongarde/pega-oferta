import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ["node:sqlite", "playwright-core", "telegram"],
};

export default nextConfig;