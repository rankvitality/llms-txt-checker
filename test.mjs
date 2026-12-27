
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseRobots, crawlerAccess, parseJsonLd } from "./index.mjs";

const cliPath = fileURLToPath(new URL("./index.mjs", import.meta.url));

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args]);
    let stdout = "", stderr = "";
    child.stdout.on("data", d => stdout += d);
    child.stderr.on("data", d => stderr += d);
    child.on("error", reject);
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
}

test("robots groups, inheritance, and longest matching rule", () => {
  const r = parseRobots([
    "User-agent: *",
    "Disallow: /private/",
    "",
    "User-agent: GPTBot",
    "User-agent: ClaudeBot",
    "Disallow: /",
    "Allow: /$",
    "",
    "User-agent: GPTBot",
    "Disallow: /docs/",
    "",
    "User-agent: PerplexityBot",
    "Disallow: /",
    "Sitemap: https://example.com/sitemap.xml"
  ].join("\n"));
  assert.equal(crawlerAccess(r, "GPTBot").allowed, true);
  assert.equal(crawlerAccess(r, "GPTBot", "/docs/a").allowed, false);
  assert.equal(crawlerAccess(r, "ClaudeBot", "/about").allowed, false);
  assert.equal(crawlerAccess(r, "PerplexityBot").allowed, false);
  assert.equal(crawlerAccess(r, "Google-Extended").source, "*");
  assert.equal(crawlerAccess(r, "Google-Extended", "/private/a").allowed, false);
  assert.deepEqual(r.sitemaps, ["https://example.com/sitemap.xml"]);
});

test("JSON-LD nested graphs and invalid blocks", () => {
  const s = parseJsonLd('<script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":["Product","Thing"]}]}</script><script type=\'application/ld+json\'>{bad}</script>');
  assert.equal(s.blocks, 2);
  assert.equal(s.validBlocks, 1);
  assert.deepEqual(s.types, ["Organization", "Product", "Thing"]);
  assert.equal(s.errors.length, 1);
});

test("CLI detects HTML soft 404s and supports JSON and score thresholds", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nDisallow: /\n");
    } else if (req.url === "/llms-full.txt") {
      res.writeHead(404);
      res.end("missing");
    } else {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<!doctype html><html><body>Hello</body></html>");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "http://127.0.0.1:" + server.address().port;
    const result = await run([url, "--json", "--min-score", "50"]);
    assert.equal(result.code, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.score, 10);
    assert.match(report.checks.find(c => c.id === "llms").detail, /HTML/);
    assert.equal(report.crawlers.find(c => c.crawler === "GPTBot").allowed, false);
    assert.ok(report.fixes.length > 0);
  } finally {
    server.close();
  }
});

test("invalid arguments exit with code 2", async () => {
  const result = await run(["ftp://example.com"]);
  assert.equal(result.code, 2);
});
