// Local test API. Supply disposable server settings in the process environment.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, ".devnet-browser", "api");
const PORT = Number(process.env.PORT || 4185);

const require = createRequire(import.meta.url);
// esbuild is vite's, not ours; resolve it from vite's own directory.
const esbuild = require(require.resolve("esbuild", { paths: [path.dirname(require.resolve("vite/package.json"))] }));

// Supply only disposable local test settings in the server process.
process.env.SOLANA_RPC ||= "https://api.devnet.solana.com";
// The faucet mints only where devnet is named (api/faucet.ts).
process.env.SOLANA_CLUSTER ||= "devnet";

const routes = {};
for (const dir of ["api", "api/match", "api/wallet"]) {
  for (const f of fs.readdirSync(path.join(ROOT, dir))) {
    if (!f.endsWith(".ts") || f.startsWith("_")) continue;
    routes["/" + path.posix.join(dir, f.replace(/\.ts$/, ""))] = path.join(ROOT, dir, f);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
await esbuild.build({
  entryPoints: Object.values(routes),
  outdir: OUT,
  outbase: ROOT,
  bundle: true,
  platform: "node",
  // One file per route with everything inside: some of the dependencies are
  // CommonJS, and a plain ESM import of those cannot see their named exports.
  format: "cjs",
  outExtension: { ".js": ".cjs" },
  target: "node20",
  external: ["node:*"],
  logLevel: "error",
});

const handlers = {};
for (const [route, src] of Object.entries(routes)) {
  const out = path.join(OUT, path.relative(ROOT, src).replace(/\.ts$/, ".cjs"));
  const mod = await import(pathToFileURL(out).href);
  handlers[route] = mod.POST ?? mod.default?.POST;
  if (typeof handlers[route] !== "function") throw new Error("no POST in " + src);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const handler = handlers[url.pathname];
  if (!handler) {
    res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "no such route" }));
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString("utf8");
  try {
    const out = await handler(new Request(url.href, { method: req.method, body: body || undefined, headers: req.headers }));
    const text = await out.text();
    res.writeHead(out.status, { "content-type": out.headers.get("content-type") || "application/json" }).end(text);
    console.log(`${req.method} ${url.pathname} → ${out.status}`);
  } catch (e) {
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: String(e?.message ?? e) }));
    console.log(`${req.method} ${url.pathname} → 500 ${e?.message ?? e}`);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`api on http://127.0.0.1:${PORT} — ${Object.keys(routes).length} routes`);
  console.log(`database: ${process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? "joined" : "not joined"}`);
});
