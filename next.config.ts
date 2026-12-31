import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: {
    "/api/schedules/parse-pdf": ["./node_modules/pdfjs-dist/legacy/build/**/*"],
  },
};

export default nextConfig;
