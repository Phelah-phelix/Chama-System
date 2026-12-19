import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const frontendRoot = dirname(fileURLToPath(import.meta.url));
const backendUrl = process.env.BACKEND_URL ||
  (process.env.NODE_ENV === "development" ? "http://localhost:4000" : "");

if (!backendUrl) {
  throw new Error("BACKEND_URL is required for production builds.");
}

const backend = new URL(backendUrl);
if (!["http:", "https:"].includes(backend.protocol)) {
  throw new Error("BACKEND_URL must use HTTP or HTTPS.");
}
if (backend.pathname !== "/" || backend.search || backend.hash) {
  throw new Error("BACKEND_URL must be an origin without a path, query, or fragment.");
}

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
        destination: `${backend.origin}/api/:path*`,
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
