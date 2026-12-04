import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    // Wersja aplikacji (commit wdrożenia na Vercelu) – strona porównuje ją z /api/wersja i po nowym wdrożeniu sama się odświeża.
    // Lokalnie (bez Vercela) „lokalna” – odświeżanie wyłączone.
    WERSJA_APLIKACJI: process.env.VERCEL_GIT_COMMIT_SHA || "lokalna",
  },
};

export default nextConfig;
