import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfkit", "svg-to-pdfkit", "@resvg/resvg-js"],
  outputFileTracingIncludes: {
    "/api/maps/**": ["./public/geodata/**/*", "./node_modules/react-dom/**/*", "./node_modules/react/**/*"],
    "/api/generate-spec": ["./public/geodata/countries-50m.json", "./public/geodata/atlas/places.json", "./public/geodata/subdivisions/*.json"],
    // The AI designer renders the map to look at it, the same way the exports do.
    "/api/design/**": ["./public/geodata/**/*", "./node_modules/react-dom/**/*", "./node_modules/react/**/*"],
  },
};

export default nextConfig;
