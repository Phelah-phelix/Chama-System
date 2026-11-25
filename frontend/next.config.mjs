import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const frontendRoot = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  turbopack: {
    root: frontendRoot,
  },
  allowedDevOrigins: ["192.168.0.80"],
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://localhost:4000/api/:path*",
      },
    ];
  },
  // Disable ESLint during build
  //eslint: {
    //ignoreDuringBuilds: true,
  //},
  // Disable TypeScript errors during build
  //typescript: {
    //ignoreBuildErrors: true,
  //},
};

export default nextConfig;
