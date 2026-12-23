/** @type {import('next').NextConfig} */
const isCfPagesExport = process.env.CF_PAGES_EXPORT === "1";

const nextConfig = {
  reactStrictMode: true,
  ...(isCfPagesExport
    ? {
        output: "export",
        images: { unoptimized: true }
      }
    : {
        serverExternalPackages: [
          "solc",
          "@ethereumjs/vm",
          "@ethereumjs/evm",
          "@ethereumjs/common",
          "@ethereumjs/statemanager",
          "@ethereumjs/tx",
          "@ethereumjs/util"
        ]
      })
};

export default nextConfig;
