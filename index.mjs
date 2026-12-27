#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VERSION = "1.0.0";
const MAX_BYTES = 10 * 1024 * 1024;
const CRAWLERS = [
  ["GPTBot", "OpenAI training"],
  ["OAI-SearchBot", "OpenAI search"],
  ["ChatGPT-User", "ChatGPT user-initiated visits"],
  ["ClaudeBot", "Anthropic training"],
  ["Claude-SearchBot", "Anthropic search"],
  ["Claude-User", "Claude user-initiated visits"],
  ["PerplexityBot", "Perplexity search"],
  ["Perplexity-User", "Perplexity user-initiated visits"],
  ["Google-Extended", "Google Gemini training and grounding control"],
  ["CCBot", "Common Crawl"],
];

const HELP = `llms-txt-checker ${VERSION}
Check a website's llms.txt, AI crawler rules, and homepage structured data.

Usage:
  llms-txt-checker <domain-or-url> [options]

Options:
  --json              Print the report as JSON
  --timeout <seconds> Timeout per request (default: 10)
  --min-score <n>     Exit with code 1 if the score is below n (0-100)
  -h, --help          Show this help
  -v, --version       Show the version

Examples:
  llms-txt-checker example.com
  llms-txt-checker https://example.com --json
  llms-txt-checker example.com --min-score 70
`;

function parseArgs(args) {
  const opts = { json: false, timeout: 10, minScore: null, target: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg === "--version" || arg === "-v") return { version: true };
    if (arg === "--json") { opts.json = true; continue; }
    const [name, inline] = arg.startsWith("--") && arg.includes("=")
      ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]
      : [arg, undefined];
    if (name === "--timeout" || name === "--min-score") {
      const raw = inline !== undefined ? inline : args[++i];
      const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
      if (name === "--timeout") {
        if (!Number.isFinite(n) || n <= 0 || n > 120) throw new Error("--timeout must be greater than 0 and at most 120 seconds.");
        opts.timeout = n;
      } else {
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error("--min-score must be between 0 and 100.");
        opts.minScore = n;
      }
      continue;
    }
    if (arg.startsWith("-")) throw new Error("Unknown option: " + arg);
    if (opts.target) throw new Error("Provide only one domain or URL.");
    opts.target = arg;
  }
  if (!opts.target) throw new Error("Provide a domain or URL.");
  const input = /^[a-z][a-z\d+.-]*:\/\//i.test(opts.target) ? opts.target : "https://" + opts.target;
  let url;
  try { url = new URL(input); } catch { throw new Error("Invalid domain or URL: " + opts.target); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only HTTP and HTTPS URLs are supported.");
  if (url.username || url.password) throw new Error("URLs containing credentials are not supported.");
  opts.url = new URL("/", url.origin);
  return opts;
}

async function get(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout * 1000);
  const result = { url: String(url), finalUrl: String(url), status: null, contentType: "", body: "", bytes: 0, error: null };
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "llms-txt-checker/" + VERSION,
        "Accept": "text/plain, text/markdown, text/html;q=0.9, */*;q=0.8",
      },
    });
    result.status = res.status;
    result.finalUrl = res.url || String(url);
    result.contentType = res.headers.get("content-type") || "";
    const chunks = [];
    if (res.body) {
      for await (const chunk of res.body) {
        result.bytes += chunk.byteLength;
        if (result.bytes > MAX_BYTES) {
          controller.abort();
          throw new Error("Response exceeds the 10 MB limit.");
        }
        chunks.push(chunk);
      }
    }
    result.body = new TextDecoder("utf-8").decode(Buffer.concat(chunks)).replace(/^\uFEFF/, "");
  } catch (err) {
    result.error = result.bytes > MAX_BYTES
      ? "Response exceeds the 10 MB limit."
      : controller.signal.aborted
        ? "Request timed out after " + timeout + " seconds."
        : (err.cause?.message || err.message || String(err));
  } finally {
    clearTimeout(timer);
  }
  return result;
}

function mime(res) {
  return res.contentType.split(";")[0].trim().toLowerCase();
}

function isHtml(body) {
  return /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)\b/i.test(body)
    || /<(?:html|body)(?:\s|>)/i.test(body.slice(0, 2000));
}

function describe(res) {
  return res.error || "HTTP " + res.status;
}

function meta(res) {
  return { url: res.url, finalUrl: res.finalUrl, status: res.status, contentType: res.contentType, bytes: res.bytes, error: res.error };
}

function markdownLines(body) {
  const lines = [];
  let fence = null;
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (fence === m[1][0]) fence = null;
      continue;
    }
    if (!fence) lines.push(line);
  }
  return lines;
}

export function parseRobots(body) {
  const groups = [];
  const sitemaps = [];
  const contentSignals = [];
  let current = null;
  let inRules = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === "sitemap") { if (value) sitemaps.push(value); continue; }
    if (field === "user-agent") {
      if (!current || inRules) {
        current = { agents: [], rules: [], contentSignals: [] };
        groups.push(current);
        inRules = false;
      }
      if (value) current.agents.push(value.toLowerCase());
      continue;
    }
    if (field === "content-signal") {
      contentSignals.push({ agents: current ? [...current.agents] : ["global"], value });
      if (current) current.contentSignals.push(value);
      continue;
    }
    if (field === "allow" || field === "disallow") {
      if (current) {
        inRules = true;
        if (value) current.rules.push({ type: field, path: value });
      }
    } else if (field === "crawl-delay" && current) {
      inRules = true;
    }
  }
  return { groups, sitemaps, contentSignals };
}

function normalizePath(path) {
  return path.replace(/%([0-9a-f]{2})|[^\x00-\x7f]/giu, (s, hex) => {
    if (hex) {
      const c = String.fromCharCode(parseInt(hex, 16));
      return /[A-Za-z0-9._~-]/.test(c) ? c : "%" + hex.toUpperCase();
    }
    return encodeURIComponent(s);
  });
}

function matches(pattern, path) {
  let p = normalizePath(pattern);
  const anchored = p.endsWith("$");
  if (anchored) p = p.slice(0, -1);
  const special = ".*+?^$|()[]{}\\";
  const escape = s => [...s].map(c => special.includes(c) ? "\\" + c : c).join("");
  const regex = p.split("*").map(escape).join(".*");
  return new RegExp("^" + regex + (anchored ? "$" : ""), "u").test(normalizePath(path));
}

export function crawlerAccess(robots, crawler, path = "/") {
  const token = crawler.toLowerCase();
  let groups = robots.groups.filter(g => g.agents.includes(token));
  let source = crawler;
  if (!groups.length) {
    groups = robots.groups.filter(g => g.agents.includes("*"));
    source = groups.length ? "*" : "default";
  }
  const rules = groups.flatMap(g => g.rules);
  let best = null;
  for (const rule of rules) {
    if (!matches(rule.path, path)) continue;
    const length = Buffer.byteLength(normalizePath(rule.path));
    if (!best || length > best.length || (length === best.length && rule.type === "allow")) {
      best = { ...rule, length };
    }
  }
  return {
    crawler,
    source,
    allowed: !best || best.type === "allow",
    matchedRule: best ? (best.type === "allow" ? "Allow: " : "Disallow: ") + best.path : null,
    restrictions: rules.filter(r => r.type === "disallow").map(r => r.path),
    exceptions: rules.filter(r => r.type === "allow").map(r => r.path),
  };
}


function attributes(tag) {
  const attrs = {};
  const re = /([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inner = tag.replace(/^<\s*[\w:-]+/, "").replace(/\/?\s*>$/, "");
  let m;
  while ((m = re.exec(inner))) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return attrs;
}

export function parseJsonLd(html) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  const re = /<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/script\s*>/gi;
  const types = new Set();
  const errors = [];
  let blocks = 0;
  let validBlocks = 0;
  let m;
  while ((m = re.exec(clean))) {
    const attrs = attributes("<script " + m[1] + ">");
    if ((attrs.type || "").split(";")[0].trim().toLowerCase() !== "application/ld+json") continue;
    blocks++;
    try {
      const data = JSON.parse(m[2].replace(/^\uFEFF/, ""));
      if (data === null || typeof data !== "object") throw new Error("JSON-LD must be an object or an array.");
      validBlocks++;
      const stack = [data];
      while (stack.length) {
        const item = stack.pop();
        if (!item || typeof item !== "object") continue;
        if (Array.isArray(item)) {
          for (const child of item) stack.push(child);
          continue;
        }
        const t = item["@type"];
        for (const value of Array.isArray(t) ? t : [t]) {
          if (typeof value === "string") types.add(value.replace(/^https?:\/\/schema\.org\//, ""));
        }
        for (const child of Object.values(item)) {
          if (child && typeof child === "object") stack.push(child);
        }
      }
    } catch (err) {
      errors.push("Block " + blocks + ": " + err.message);
    }
  }
  return { blocks, validBlocks, types: [...types].sort(), errors };
}

function metaRobots(html) {
  const found = [];
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const m of clean.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    const a = attributes(m[0]);
    const name = (a.name || "").toLowerCase();
    if (["robots", "googlebot", "bingbot"].includes(name) && a.content) {
      found.push(name + ": " + a.content);
    }
  }
  return found;
}

export async function check(opts) {
  const checks = [];
  const fixes = [];
  function add(id, label, points, max, detail, fix = null) {
    checks.push({ id, label, points, max, detail });
    if (fix && points < max) fixes.push({ id, message: fix });
  }

  const home = await get(opts.url, opts.timeout);
  const origin = home.error ? opts.url.origin : new URL(home.finalUrl).origin;
  const [llms, full, robots] = await Promise.all(
    ["/llms.txt", "/llms-full.txt", "/robots.txt"].map(p => get(new URL(p, origin), opts.timeout))
  );

  function textFile(res) {
    if (res.error || res.status !== 200) return { ok: false, detail: describe(res) };
    if (!res.body.trim()) return { ok: false, detail: "Empty response" };
    if (isHtml(res.body) || ["text/html", "application/xhtml+xml"].includes(mime(res))) {
      return { ok: false, detail: "Returned HTML instead of a text file" + (res.finalUrl !== res.url ? " (redirected to " + res.finalUrl + ")" : "") };
    }
    if (!["text/plain", "text/markdown", "text/x-markdown"].includes(mime(res))) {
      return { ok: false, detail: "Unexpected content type: " + (res.contentType || "missing") };
    }
    return { ok: true, detail: "HTTP 200, " + mime(res) + ", " + res.bytes.toLocaleString("en-US") + " bytes" };
  }

  const l = textFile(llms);
  add("llms", "/llms.txt", l.ok ? 15 : 0, 15, l.detail,
    "Publish a nonempty Markdown file at /llms.txt with Content-Type text/plain or text/markdown. Check CDN and firewall rules if the request is refused.");

  const lines = l.ok ? markdownLines(llms.body) : [];
  const nonempty = lines.map(s => s.trim()).filter(Boolean);
  const h1 = nonempty.length > 0 && /^#\s+\S/.test(nonempty[0]);
  const summary = nonempty.length > 1 && /^>\s*\S/.test(nonempty[1]);
  const links = [];
  for (const line of lines) {
    for (const m of line.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^)]*["'])?\s*\)/g)) {
      if (!m[0].startsWith("!")) links.push(m[1].replace(/^<|>$/g, ""));
    }
  }
  const absoluteLinks = links.filter(link => {
    try { return ["http:", "https:"].includes(new URL(link).protocol); } catch { return false; }
  });
  add("llms-h1", "llms.txt title", h1 ? 5 : 0, 5, h1 ? nonempty[0].slice(2) : "Missing opening Markdown H1",
    "Start /llms.txt with a Markdown H1 containing the site or project name.");
  add("llms-summary", "llms.txt summary", summary ? 5 : 0, 5, summary ? "Summary blockquote found" : "Missing summary after the title",
    "Add a short blockquote summary directly below the H1 in /llms.txt.");
  const linkPoints = links.length && absoluteLinks.length === links.length ? 10 : absoluteLinks.length ? 7 : links.length ? 5 : 0;
  add("llms-links", "llms.txt links", linkPoints, 10,
    links.length + " Markdown link(s), " + absoluteLinks.length + " absolute HTTP(S)",
    "List your most useful pages under H2 sections as Markdown links with absolute canonical URLs.");

  const f = textFile(full);
  add("llms-full", "/llms-full.txt (optional)", f.ok ? 5 : 0, 5, f.detail,
    "Optionally publish /llms-full.txt with the full text of your key documentation or pages. Keep it in sync with the website.");

  let robotsState = "ok";
  if (!robots.error && [404, 410].includes(robots.status)) robotsState = "missing";
  else if (robots.error || robots.status !== 200 || isHtml(robots.body) || ["text/html", "application/xhtml+xml"].includes(mime(robots))) robotsState = "unavailable";

  const parsed = parseRobots(robotsState === "ok" ? robots.body : "");
  add("robots", "/robots.txt", robotsState === "ok" ? 10 : 0, 10,
    robotsState === "ok" ? "HTTP 200, " + parsed.groups.length + " crawler group(s)" :
      robotsState === "missing" ? describe(robots) + "; no robots restrictions found" :
      describe(robots) + (!robots.error && robots.status === 200 ? "; returned HTML" : ""),
    "Serve a plain-text /robots.txt at the site root and make sure crawlers can read it. Check firewall rules for 401, 403, or 5xx responses.");

  const validSitemaps = parsed.sitemaps.filter(s => {
    try { return ["http:", "https:"].includes(new URL(s).protocol); } catch { return false; }
  });
  add("sitemap", "Sitemap declaration", validSitemaps.length ? 5 : 0, 5,
    validSitemaps.length ? validSitemaps.join(", ") : "No absolute Sitemap URL found",
    'Add "Sitemap: ' + origin + '/sitemap.xml" to /robots.txt, using your actual sitemap URL.');

  const crawlers = robotsState === "unavailable" ? [] : CRAWLERS.map(([name, purpose]) => ({
    ...crawlerAccess(parsed, name), purpose,
  }));
  const searchBots = new Set(["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"]);
  const blockedSearch = crawlers.filter(c => searchBots.has(c.crawler) && !c.allowed);
  const blockedOther = crawlers.filter(c => !searchBots.has(c.crawler) && !c.allowed);
  const crawlerPoints = robotsState === "unavailable" ? 0 : Math.round(15 * (1 - blockedSearch.length / searchBots.size));
  add("crawlers", "AI search crawler access", crawlerPoints, 15,
    robotsState === "unavailable" ? "Unknown because robots.txt could not be read" :
      (searchBots.size - blockedSearch.length) + "/" + searchBots.size + " AI search crawlers allowed on the homepage",
    robotsState === "unavailable"
      ? "Fix access to /robots.txt and rerun the checker."
      : "If you want AI search visibility, allow " + blockedSearch.map(c => c.crawler).join(", ") + " on the homepage. Keep the block if it is intentional.");
  for (const c of blockedOther) {
    fixes.push({ id: "review-" + c.crawler, message: "Review " + c.crawler + ": the homepage is blocked. No change is needed if this matches your content policy." });
  }

  const homeOk = !home.error && home.status === 200;
  const schema = homeOk ? parseJsonLd(home.body) : { blocks: 0, validBlocks: 0, types: [], errors: [] };
  add("jsonld", "Homepage JSON-LD", schema.validBlocks ? 10 : 0, 10,
    homeOk ? schema.validBlocks + "/" + schema.blocks + " JSON-LD block(s) parsed" : "Homepage unavailable: " + describe(home),
    'Add a server-rendered <script type="application/ld+json"> to the homepage describing your organization or product.');
  add("jsonld-valid", "JSON-LD syntax", schema.blocks && !schema.errors.length ? 10 : 0, 10,
    !schema.blocks ? "No JSON-LD blocks to validate" : schema.errors.length ? schema.errors.join("; ") : "All blocks contain valid JSON",
    schema.blocks ? "Fix the invalid JSON-LD blocks: remove comments and trailing commas, and use objects or arrays." : null);

  const entityTypes = ["Organization", "Corporation", "LocalBusiness", "Person", "Brand", "WebSite", "SoftwareApplication", "WebApplication", "Product", "Service", "Store", "NGO", "EducationalOrganization"];
  const hasEntity = schema.types.some(t => entityTypes.includes(t));
  add("jsonld-entity", "Entity markup", hasEntity ? 10 : schema.types.length ? 5 : 0, 10,
    schema.types.length ? schema.types.join(", ") : "No schema types found",
    "Describe the site owner with Organization, Person, or another appropriate schema type, and add Product or SoftwareApplication where relevant. Match the markup to visible content.");

  const robotsMeta = homeOk ? metaRobots(home.body) : [];
  if (robotsMeta.some(v => /\b(noindex|nosnippet|none)\b/i.test(v))) {
    fixes.push({ id: "meta-robots", message: "Review homepage indexing directives: " + robotsMeta.join("; ") + "." });
  }

  const score = checks.reduce((sum, c) => sum + c.points, 0);
  return {
    input: opts.target,
    origin,
    score,
    maxScore: 100,
    checks,
    crawlers,
    contentSignals: parsed.contentSignals,
    metaRobots: robotsMeta,
    fixes,
    resources: { homepage: meta(home), llms: meta(llms), llmsFull: meta(full), robots: meta(robots) },
  };
}

function clean(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

export function format(report) {
  const out = ["llms-txt-checker: " + report.origin, "Score: " + report.score + "/100", ""];
  const width = Math.max(...report.checks.map(c => c.label.length));
  for (const c of report.checks) {
    const mark = c.points === c.max ? "PASS" : c.points > 0 ? "WARN" : "MISS";
    out.push("[" + mark + "] " + c.label.padEnd(width) + "  " + String(c.points).padStart(2) + "/" + String(c.max).padEnd(2) + "  " + c.detail);
  }
  out.push("", "AI crawlers (homepage rules):");
  if (!report.crawlers.length) out.push("  Unknown");
  for (const c of report.crawlers) {
    const source = c.source === "*" ? "wildcard *" : c.source === "default" ? "default allow" : "named group";
    const restricted = c.restrictions.length ? "; " + c.restrictions.length + " Disallow rule(s) in group" : "";
    out.push("  " + c.crawler.padEnd(18) + (c.allowed ? "allowed" : "blocked").padEnd(8) + " " + source + restricted);
  }
  if (report.contentSignals.length) {
    out.push("", "Content signals:");
    for (const s of report.contentSignals) out.push("  " + s.agents.join(", ") + ": " + s.value);
  }
  if (report.metaRobots.length) out.push("", "Meta robots: " + report.metaRobots.join("; "));
  out.push("", "Suggested fixes:");
  if (!report.fixes.length) out.push("  None.");
  report.fixes.forEach((f, i) => out.push("  " + (i + 1) + ". " + f.message));
  return out.map(clean).join("\n");
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error("Error: " + err.message + "\nRun with --help for usage.");
    process.exitCode = 2;
    return;
  }
  if (opts.help) { console.log(HELP); return; }
  if (opts.version) { console.log(VERSION); return; }
  try {
    const report = await check(opts);
    console.log(opts.json ? JSON.stringify(report, null, 2) : format(report));
    const allFailed = Object.values(report.resources).every(r => r.error);
    if (allFailed) process.exitCode = 2;
    else if (opts.minScore !== null && report.score < opts.minScore) process.exitCode = 1;
  } catch (err) {
    console.error("Error: " + err.message);
    process.exitCode = 2;
  }
}

function isMain() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isMain()) await main();
