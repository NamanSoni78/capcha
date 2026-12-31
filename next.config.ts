import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // These packages have native/CJS internals that Next's bundler handles badly.
  serverExternalPackages: ["@libsql/client", "pngjs", "jpeg-js"],
};

export default nextConfig;
