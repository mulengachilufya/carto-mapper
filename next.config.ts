import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfkit", "svg-to-pdfkit", "@resvg/resvg-js"],
  outputFileTracingIncludes: {
    "/api/maps/**": ["./public/geodata/**/*", "./node_modules/react-dom/**/*", "./node_modules/react/**/*"],
  },
};

export default nextConfig;
