# llms-txt-checker

A zero-dependency Node.js CLI that checks a website's `llms.txt`, `llms-full.txt`, AI crawler rules in `robots.txt`, and homepage JSON-LD. It sends four GET requests and returns a score out of 100 with suggested fixes.

Requires Node.js 18 or later. No account or API key is needed.

## Install

```bash
git clone https://github.com/rankvitality/llms-txt-checker.git
cd llms-txt-checker
npm install -g .
```

## Usage

Clone this repository, then run:

```bash
cd llms-txt-checker
node index.mjs https://rankvitality.com
```

A bare domain works too:

```bash
node index.mjs example.com
node index.mjs example.com --json > report.json
node index.mjs example.com --timeout 20
node index.mjs example.com --min-score 70
```

To install the command globally from your local checkout:

```bash
npm install -g .
llms-txt-checker example.com
```

## Options

| Option | Description |
| --- | --- |
| `--json` | Print a machine-readable report, including response URLs and matched crawler rules |
| `--timeout <seconds>` | Timeout for each request; default 10, maximum 120 |
| `--min-score <n>` | Exit with code 1 when the score is below `n`, useful in CI |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show version |

Exit codes: `0` for a completed check, `1` when the score is below the requested minimum, and `2` for invalid arguments or when every request fails.

## Sample output

Checked on December 27, 2026:

```text
llms-txt-checker: https://rankvitality.com
Score: 100/100

[PASS] /llms.txt                  15/15  HTTP 200, text/plain, 6,952 bytes
[PASS] llms.txt title              5/5   RankVitality
[PASS] llms.txt summary            5/5   Summary blockquote found
[PASS] llms.txt links             10/10  38 Markdown link(s), 38 absolute HTTP(S)
[PASS] /llms-full.txt (optional)   5/5   HTTP 200, text/plain, 6,113 bytes
[PASS] /robots.txt                10/10  HTTP 200, 7 crawler group(s)
[PASS] Sitemap declaration         5/5   https://rankvitality.com/sitemap.xml
[PASS] AI search crawler access   15/15  3/3 AI search crawlers allowed on the homepage
[PASS] Homepage JSON-LD           10/10  2/2 JSON-LD block(s) parsed
[PASS] JSON-LD syntax             10/10  All blocks contain valid JSON
[PASS] Entity markup              10/10  Answer, ContactPoint, FAQPage, Offer, Organization, Question, SoftwareApplication, WebSite

AI crawlers (homepage rules):
  GPTBot            allowed  named group; 14 Disallow rule(s) in group
  OAI-SearchBot     allowed  named group; 14 Disallow rule(s) in group
  ChatGPT-User      allowed  named group; 14 Disallow rule(s) in group
  ClaudeBot         allowed  named group; 14 Disallow rule(s) in group
  Claude-SearchBot  allowed  wildcard *; 14 Disallow rule(s) in group
  Claude-User       allowed  wildcard *; 14 Disallow rule(s) in group
  PerplexityBot     allowed  named group; 14 Disallow rule(s) in group
  Perplexity-User   allowed  wildcard *; 14 Disallow rule(s) in group
  Google-Extended   allowed  named group; 14 Disallow rule(s) in group
  CCBot             allowed  wildcard *; 14 Disallow rule(s) in group

Meta robots: robots: index, follow

Suggested fixes:
  None.
```

## What it checks

| Check | Points |
| --- | ---: |
| `/llms.txt` returns a nonempty plain-text or Markdown file | 15 |
| `/llms.txt` starts with a Markdown H1 | 5 |
| The H1 is followed by a blockquote summary | 5 |
| `/llms.txt` contains Markdown links, preferably absolute URLs | 10 |
| Optional `/llms-full.txt` is available | 5 |
| `/robots.txt` is readable | 10 |
| `/robots.txt` declares a sitemap | 5 |
| OAI-SearchBot, Claude-SearchBot, and PerplexityBot can access the homepage | 15 |
| Homepage contains parseable JSON-LD | 10 |
| Every homepage JSON-LD block is valid JSON | 10 |
| JSON-LD describes the organization, website, or product | 10 |

The checker follows redirects from the homepage and checks the root files on the resulting origin. It rejects HTML pages returned in place of text files, even when the server responds with HTTP 200.

For robots.txt, it merges repeated groups, uses a crawler's named group instead of the wildcard group, and applies the longest matching rule. It reports GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Google-Extended, and CCBot, along with any Content-Signal directives. Blocking training crawlers is reported for review but does not reduce the score, since that can be an intentional choice.

## Limitations

- Crawler access is evaluated for the homepage only. The report also counts Disallow rules in each applicable group; use `--json` to see those rules.
- robots.txt does not describe firewall or CDN blocking. The checker uses its own user agent and does not impersonate AI crawlers.
- JSON-LD is read from the initial HTML without running JavaScript. The checker validates JSON syntax and collects schema types; it does not validate every schema.org property.
- Links inside `llms.txt` are counted but not fetched.
- The score measures the presence and basic format of these files. It does not measure search rankings or AI citations.

## Tests

```bash
npm test
```

The tests use local fixtures and do not require internet access.

## Related resources

- [llms.txt proposal](https://llmstxt.org/)
- [RFC 9309: Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html)
- [RankVitality](https://rankvitality.com), which combines technical SEO crawls, rank tracking, AI citation tracking, and uptime monitoring.
- [RankVitality llms.txt generator](https://rankvitality.com/tools/llms-txt-generator), a free tool for writing an llms.txt file when this check finds one missing or incomplete.
- [RankVitality free tools](https://rankvitality.com/tools), including a JSON-LD schema generator for fixing structured data issues.
- [AI readiness across 50 B2B and SaaS sites](https://rankvitality.com/guides/b2b-saas-ai-readiness-study-llms-txt-robots-schema), a December 2026 study of llms.txt, robots.txt, and JSON-LD.

## License

MIT. Copyright (c) 2026 RankVitality.

Questions or bug reports: [hi@rankvitality.com](mailto:hi@rankvitality.com).
