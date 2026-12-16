import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import obfuscator from "rollup-plugin-obfuscator";
import { fileURLToPath, URL } from "node:url";

// The game ships at "/" on its own, and at "/play" inside the single
// ratpool.example project. Both come from env so nothing here is hard-coded to a URL.
const base = process.env.VITE_BASE || "/";
const outDir = process.env.VITE_OUTDIR || "dist";

/**
 * The game's own code, scrambled in every build players get (owner,
 * 2026-10-07: someone unpacking the app should find nothing they can read).
 * Names become hex, string literals move into a shuffled lookup table, one
 * file at a time and only under src/: the libraries are public anyway, and
 * scrambling them would cost frame time for nothing. The heavy options
 * (control-flow flattening, dead code, self-defence) stay off, because they
 * slow the game loop. This slows a reader down; it is not a lock, and no
 * secret lives in the game (every key is on a server).
 */
const scramble = obfuscator({
  include: [/[\\/]src[\\/].*\.tsx?$/],
  exclude: [/node_modules/],
  options: {
    compact: true,
    identifierNamesGenerator: "hexadecimal",
    renameGlobals: false,
    renameProperties: false,
    transformObjectKeys: false,
    stringArray: true,
    stringArrayThreshold: 1,
    stringArrayShuffle: true,
    stringArrayRotate: true,
    stringArrayEncoding: ["base64"],
    // Module names stay as written: a lazy import() whose name was moved into
    // the table could not be followed by the bundler, and the chunk it loads
    // (the arena, the sign-in) silently went missing from the build.
    reservedStrings: ["^\\.{1,2}/", "^@/", "^@capacitor/", "^three$"],
    splitStrings: false,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    numbersToExpressions: false,
    selfDefending: false,
    debugProtection: false,
    disableConsoleOutput: false,
    unicodeEscapeSequence: false,
    sourceMap: false,
    target: "browser",
  },
});

export default defineConfig(({ command }) => ({
  base,
  plugins: [
    // Only the combined website has a download page at its root.
    base === "/play/" && {
      name: "ratpool-browser-entry",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replace("/src/main.tsx", "/src/webEntry.ts"),
      },
    },
    react(),
    // @solana/web3.js and spl-token were written against Node stdlib. Without
    // Buffer/process shimmed, importing the wallet layer throws in the browser.
    nodePolyfills({ include: ["buffer", "process", "crypto", "stream", "util"] }),
    ...(command === "build" ? [scramble] : []),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  // The dev server pre-bundles the libraries it finds from the game's own
  // page only. Left to scan every HTML file in the folder (tools, art drops,
  // the Android build's copies) it tripped on a stale tool page and fell back
  // to bundling as it went, reloading the game twice on the first start.
  optimizeDeps: { entries: ["index.html"], include: ["vite-plugin-node-polyfills/shims/buffer"] },
  server: {
    // Scratch release checkouts and native outputs are not client sources.
    // Watching them recursively stalls dev-server startup on this workspace.
    watch: { ignored: ["**/.probes/**", "**/Releases/**", "**/dist-app/**", "**/android/**", "**/.menus/**", "**/.smoke/**"] },
    // This computer only, unless a phone on the same network needs it
    // (VITE_LAN=1): the dev server can be talked into reading files outside
    // the project on Windows (Vite advisory GHSA-fx2h-pf6j-xcff, audit R20).
    host: process.env.VITE_LAN === "1" ? true : "127.0.0.1",
    port: 5173,
  },
  build: {
    outDir,
    target: "es2021",
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // Deliberately no manual chunk for phaser: it must stay reachable only
        // through the lazy Arena import, otherwise the entry emits a
        // modulepreload for ~1.5MB and the landing waits on it.
        manualChunks: {
          solana: ["@solana/web3.js", "@solana/wallet-adapter-react"],
        },
      },
    },
  },
}));
