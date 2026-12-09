import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // react-pdf usa módulos de Node (fuentes, zlib): se carga tal cual en el servidor.
  serverExternalPackages: ["@react-pdf/renderer"],
};

export default nextConfig;
