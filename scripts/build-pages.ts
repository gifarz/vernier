import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const API_DIR = path.join(ROOT, "src", "app", "api");
const STASH_DIR = path.join(ROOT, ".cf-api-stash");
const NEXT_TYPES_DIR = path.join(ROOT, ".next");

function main() {
  let stashed = false;
  try {
    if (fs.existsSync(STASH_DIR)) {
      fs.rmSync(STASH_DIR, { recursive: true, force: true });
    }
    if (fs.existsSync(NEXT_TYPES_DIR)) {
      fs.rmSync(NEXT_TYPES_DIR, { recursive: true, force: true });
    }

    if (fs.existsSync(API_DIR)) {
      fs.renameSync(API_DIR, STASH_DIR);
      stashed = true;
    }

    execFileSync(
      process.execPath,
      [path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/compile-contracts.ts"],
      { stdio: "inherit" }
    );

    execFileSync(
      process.execPath,
      [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "build"],
      {
        stdio: "inherit",
        env: { ...process.env, CF_PAGES_EXPORT: "1" }
      }
    );

    console.log("Cloudflare Pages static export (`out/`) + Edge `functions/` ready.");
  } finally {
    if (stashed && fs.existsSync(STASH_DIR)) {
      fs.renameSync(STASH_DIR, API_DIR);
    }
  }
}

main();
