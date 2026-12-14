// One build for the single ratpool.example Vercel project:
//   dist/        -> the marketing landing (from /site)
//   dist/play/   -> the real game on Solana devnet (test USDC, real sign-in)
//   dist/demo/   -> the same game forced into demo mode (mock wallet, no stakes)
//   /api/*       -> the game's serverless functions (Vercel picks up /api)
//
// The landing is built first and placed at the web root; each game build then
// gets its own base path, so its assets are namespaced and never collide.
import { execSync } from "node:child_process";
import { rmSync, cpSync } from "node:fs";

const run = (cmd, env) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });

rmSync("dist", { recursive: true, force: true });

// 1) Landing -> site/dist -> dist/ (web root).
run("pnpm --dir site install --frozen-lockfile");
run("pnpm --dir site build");
cpSync("site/dist", "dist", { recursive: true });

// 2) Game, typechecked once, then built twice. The scrambled build
// (vite.config.ts) needs more than Node's default memory.
const heap = { NODE_OPTIONS: "--max-old-space-size=4096" };
run("pnpm exec tsc -b");
run("pnpm exec vite build", { VITE_BASE: "/play/", VITE_OUTDIR: "dist/play", ...heap });
run("pnpm exec vite build", { VITE_BASE: "/demo/", VITE_OUTDIR: "dist/demo", VITE_CHAIN: "off", ...heap });

console.log("build-all: dist/ (landing) + dist/play/ (devnet game) + dist/demo/ (demo) ready");
