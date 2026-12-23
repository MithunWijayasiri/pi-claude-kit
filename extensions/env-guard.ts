/**
 * env-guard Extension
 *
 * Two layers, so a secret value cannot reach the model:
 *
 * 1. Name blocking (`tool_call`) — read/write/edit/grep/ffgrep/shell
 *    touching a protected env file are refused before they run.
 * 2. Value redaction (`tool_result`) — the extension reads protected env files
 *    itself (never through the model) and replaces every known secret value in
 *    every tool result, whatever tool produced it.
 *
 * Layer 2 exists because layer 1 is name-based, and a shell can reach a file
 * without naming it: `cat .*`, `cat .en*`, `cat .en''v`, `f=.e; cat ${f}nv`,
 * `Get-Content (".e"+"nv")`, `grep -r SECRET .`, `git show HEAD:.env`,
 * `echo $SECRET`, `dir env:`, `node -e "console.log(process.env)"`.
 *
 * Protected names: .env, .env.*, *.env — case-insensitive (Windows FS is), with
 * NTFS stream suffix (`::$DATA`) and trailing dots/spaces stripped.
 * Never protected: .env.example / .env.sample / .env.template.
 *
 * Values: every value in every protected env file (>= MIN_SECRET_LENGTH), plus
 * process.env values whose key looks secret-ish, plus each value's base64 form.
 *
 * Remaining gaps: values shorter than MIN_SECRET_LENGTH; COMMON_VALUE matches;
 * values from files that do not follow env naming, live outside cwd, in SKIP_DIRS
 * or behind a directory symlink, or lie past the first MAX_SCAN_DIRS directories
 * (nearest first); values transformed before output (hex, reversed, split across
 * lines) other than base64; a bare `<name>.env` shell argument with no such file
 * in cwd (`touch app.env`, `cd .. && cat app.env`); shell commands the user runs
 * themselves with `!`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { followLinks, resolveToolPath } from "./lib/tool-path.ts";

const REDACTED = "[REDACTED]";
const MIN_SECRET_LENGTH = 8;
// Bounds the scan when cwd is something huge, such as the home directory.
const MAX_SCAN_DIRS = 5_000;
const RESCAN_INTERVAL_MS = 30_000;
const SKIP_DIRS = new Set(["node_modules", ".git"]);

// Values are collected by this module only; the model never supplies them.
const NOTICE =
  `[env-guard] Secret values redacted (${REDACTED}). KEY names preserved. ` +
  `See .env.example for safe schema reference.`;

// Glob samples used to decide whether a glob could expand to a protected file.
// Only file basenames are tested, so `**\/env/**` stays allowed.
const ENV_NAME_SAMPLES = [".env", ".env.local", ".env.production", "app.env"];

// Well-known non-secret vars: redacting them only adds noise.
const SAFE_KEYS = new Set([
  "PATH", "PATHEXT", "HOME", "PWD", "OLDPWD", "SHELL", "TERM",
  "TERM_PROGRAM", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "HOSTNAME",
]);

// Ordinary config values. Redacting them would rewrite unrelated source text, and
// an edit based on that text would fail or save the placeholder.
const COMMON_VALUE =
  /^(development|production|password|postgres|postgresql|disabled|(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?\/?)$/i;

const SECRET_KEY = /(KEY|TOKEN|SECRET|PASS|PWD|AUTH|CREDENTIAL|PRIVATE|CONN)/i;

// KEY=value lines, with optional `export` prefix.
const ENV_LINE = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_.-]*)(\s*=\s*)(.*?)(\s*)$/;
// Env file entry. A quoted value may span lines; an unquoted one runs to the line end.
const ENV_FILE_ENTRY =
  /^[^\S\n]*(?:export[^\S\n]+)?[A-Za-z_][\w.-]*[^\S\n]*=[^\S\n]*(?:"((?:\\[\s\S]|[^"\\])*)"|'([^']*)'|`([^`]*)`|(.*))/gm;
// PowerShell `dir env:` output row: NAME <2+ spaces> VALUE.
const PS_TABLE_ROW = /^(\s*)([A-Za-z_][\w.-]*)(\s{2,})(\S.*?)(\s*)$/;

function basenameOf(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter((s) => s.length > 0);
  return segments[segments.length - 1] ?? "";
}

/**
 * Basename reduced to the form the filesystem actually resolves: NTFS stream
 * suffix dropped, trailing dots/spaces dropped, lowercased.
 */
function normalizeBasename(rawPath: string): string {
  return basenameOf(rawPath)
    .replace(/:.*$/, "")
    .replace(/[. ]+$/, "")
    .toLowerCase();
}

function isExampleFile(name: string): boolean {
  return (
    name === ".env.example" ||
    name === ".env.sample" ||
    name === ".env.template" ||
    name.endsWith(".example") ||
    name.endsWith(".sample")
  );
}

function isProtectedName(name: string): boolean {
  if (name.length === 0 || isExampleFile(name)) return false;
  return name.startsWith(".env") || name.includes(".env.") || name.endsWith(".env");
}

// A `<name>.env` or `<name>.env.<x>` token is a secret path only if a file is
// actually there: `process.env.PORT` / `import.meta.env` are identifiers, not
// paths. Shell-expanded and globbed tokens cannot be resolved, so those fail closed.
function envTokenIsFile(token: string, cwd: string): boolean {
  const target = token.slice(token.lastIndexOf("=") + 1);
  if (normalizeBasename(target).startsWith(".env")) return true;
  if (target.includes("$") || /[*?[]/.test(target)) return true;
  // Only a bare name can be an identifier; `~/app.env.local` is a path.
  if (/[\\/]/.test(target)) return true;
  return existsSync(resolve(cwd, target));
}

// Protected: .env, .env.local, .env.development, ..., *.env
// Not protected: .env.example / .env.sample / .env.template
// `cwd` is only passed for shell tokens, where an unresolved name may be a source
// identifier rather than a path. File tools always name real paths.
function isProtectedEnvPath(rawPath: unknown, cwd?: string): boolean {
  if (typeof rawPath !== "string" || rawPath.length === 0) return false;
  const name = normalizeBasename(rawPath);
  if (!isProtectedName(name)) return false;
  return cwd === undefined || name.startsWith(".env") || envTokenIsFile(rawPath, cwd);
}

// Symlinked paths can hide a protected basename.
function isProtectedRealPath(rawPath: string, cwd: string): boolean {
  const path = resolveToolPath(rawPath, cwd);
  return isProtectedEnvPath(path) || isProtectedEnvPath(followLinks(path));
}

const GLOB_CACHE = new Map<string, RegExp>();

// Minimal basename glob -> RegExp: `*`, `?`, `{a,b}`, `[abc]`. No dependency, and no
// reliance on `path.matchesGlob`, which pi's bundled node typings do not declare.
function globToRegExp(glob: string): RegExp {
  const cached = GLOB_CACHE.get(glob);
  if (cached) return cached;
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") {
      // One quantifier per run of stars: adjacent ones backtrack exponentially.
      while (glob[i + 1] === "*") i++;
      out += "[^/]*";
      continue;
    }
    if (ch === "?") {
      out += "[^/]";
      continue;
    }
    if (ch === "{") {
      const end = glob.indexOf("}", i);
      if (end > i) {
        const alts = glob.slice(i + 1, end).split(",").map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        out += `(?:${alts.join("|")})`;
        i = end;
        continue;
      }
    }
    if (ch === "[") {
      const end = glob.indexOf("]", i);
      if (end > i) {
        out += glob.slice(i, end + 1).replace(/^\[!/, "[^");
        i = end;
        continue;
      }
    }
    out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  const re = new RegExp(`^${out}$`);
  GLOB_CACHE.set(glob, re);
  return re;
}

// Target of `>`, `>>` or `>|`, but not of `=>` or `->`.
const REDIRECT_TARGET = /(?<![=-])>\|?\s*["']?([^\s"'`$;|&<>()]+)/g;
const GLOB_CHARS = /[*?[{]/;

// A glob that could expand to a protected file: .e*, .en*, .?nv, .env{,.example}
function globTargetsEnv(glob: string): boolean {
  if (!GLOB_CHARS.test(glob)) return isProtectedEnvPath(glob);
  const name = basenameOf(glob);
  // Segments of only metacharacters and dots (`**`, `env/**`, `*.*`, the regex `.*`)
  // say nothing about env. Value redaction covers `cat .*`.
  if (name.replace(/[*?[\]!{}.]/g, "").length === 0) return false;
  const re = globToRegExp(name);
  return ENV_NAME_SAMPLES.some((sample) => re.test(sample));
}

// Detect a protected .env reference inside a shell command string. Quote and
// variable splitting (`.en''v`, `${f}nv`) is not parsed; value redaction covers it.
function bashTouchesEnv(command: unknown, cwd: string = process.cwd()): boolean {
  if (typeof command !== "string" || command.length === 0) return false;

  // A redirect creates its target, so the file need not exist yet.
  for (const [, target] of command.matchAll(REDIRECT_TARGET)) {
    if (isProtectedEnvPath(target)) return true;
  }

  const tokens = command.match(/[^\s"'`$;|&<>()]+/g) ?? [];
  for (const token of tokens) {
    const cleaned = token.replace(/[;,:'"]+$/g, "");
    if (isProtectedEnvPath(cleaned, cwd)) return true;
    if (GLOB_CHARS.test(cleaned) && globTargetsEnv(cleaned)) return true;
  }
  return false;
}

// Env-dump commands whose output is KEY=value lines or a PowerShell Name/Value table.
function isEnvDump(command: unknown): boolean {
  if (typeof command !== "string") return false;
  return command.split(/[;&|\n]/).some((segment) => {
    const s = segment.trim().replace(/^(sudo|doas)\s+/, "");
    return (
      /^(env|printenv)\b/.test(s) ||
      /^export\s+-p\b/.test(s) ||
      /^set\s*$/.test(s) ||
      /^cmd(\.exe)?\s+\/c\s+set\b/i.test(s) ||
      isPowerShellEnvDump(s)
    );
  });
}

function isPowerShellEnvDump(segment: string): boolean {
  return /^(dir|ls|gci|get-childitem)\b[^;&|]*\benv:?\s*$/i.test(segment.trim());
}

// grep rooted at a .env file, or globbed to .env names. ffgrep takes globs in `path`.
function grepTargetsEnv(input: { path?: unknown; glob?: unknown }): boolean {
  return [input.path, input.glob].some(
    (value) => typeof value === "string" && value.length > 0 && globTargetsEnv(value),
  );
}

function redactEnvLine(line: string): string {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) return line;
  const m = ENV_LINE.exec(line);
  if (!m) return line;
  const [, prefix, key, eq, value] = m;
  if (SAFE_KEYS.has(key.toUpperCase())) return line;
  if (value.trim().length === 0) return line;
  const quote = value.trimStart()[0];
  if (quote === '"' || quote === "'") return `${prefix}${key}${eq}${quote}${REDACTED}${quote}`;
  return `${prefix}${key}${eq}${REDACTED}`;
}

function redactPsTableRow(line: string): string {
  const m = PS_TABLE_ROW.exec(line);
  if (!m) return line;
  const [, indent, key, gap, value, tail] = m;
  if (SAFE_KEYS.has(key.toUpperCase())) return line;
  if (value === REDACTED) return line;
  return `${indent}${key}${gap}${REDACTED}${tail}`;
}

// Shape scrub for env dumps only: process-env values whose key does not look
// secret-ish are still hidden, because the whole dump is a secret surface.
function scrubEnvDump(text: string, powerShell: boolean): { text: string; count: number } {
  let count = 0;
  const out = text.split("\n").map((line) => {
    const red = powerShell ? redactPsTableRow(line) : redactEnvLine(line);
    if (red !== line) count++;
    return red;
  });
  return { text: out.join("\n"), count };
}

let secretValues: string[] = [];
let watchedMtimes = new Map<string, number>();
let lastScan = 0;

function addSecret(target: Set<string>, value: string): void {
  if (value.length < MIN_SECRET_LENGTH) return;
  if (value === REDACTED || COMMON_VALUE.test(value)) return;
  target.add(value);
  target.add(Buffer.from(value).toString("base64"));
}

function parseEnvFile(path: string, into: Set<string>): void {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const [, double, single, backtick, bare] of text.matchAll(ENV_FILE_ENTRY)) {
    const value = double ?? single ?? backtick ?? bare.replace(/\s+#.*$/, "").trim();
    addSecret(into, value);
    // Each line too: tools can print part of a multi-line value, and apps expand `\n`.
    // PEM boundary lines are not secret.
    for (const line of value.split(/\\n|\r?\n/)) {
      if (!line.startsWith("-----")) addSecret(into, line.trim());
    }
  }
}

// Breadth-first, so the MAX_SCAN_DIRS bound drops the deepest directories.
function collectFromEnvFiles(root: string, into: Set<string>): void {
  const dirs = [root];
  for (let i = 0; i < dirs.length && i < MAX_SCAN_DIRS; i++) {
    const dir = dirs[i];
    let entries;
    try {
      // A directory's mtime changes when an env file is added to it.
      watchedMtimes.set(dir, statSync(dir).mtimeMs);
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) dirs.push(full);
        continue;
      }
      if (!isProtectedEnvPath(entry.name)) continue;
      try {
        // statSync follows symlinks, unlike `entry`.
        const stats = statSync(full);
        if (!stats.isFile()) continue;
        watchedMtimes.set(full, stats.mtimeMs);
      } catch {
        continue;
      }
      parseEnvFile(full, into);
    }
  }
}

function collectFromProcessEnv(into: Set<string>): void {
  for (const [key, value] of Object.entries(process.env)) {
    if (!value || SAFE_KEYS.has(key.toUpperCase()) || !SECRET_KEY.test(key)) continue;
    addSecret(into, value);
  }
}

function mtimesChanged(): boolean {
  for (const [path, mtime] of watchedMtimes) {
    try {
      if (statSync(path).mtimeMs !== mtime) return true;
    } catch {
      return true;
    }
  }
  return false;
}

// Longest first, so a value that contains another value is replaced whole.
function refreshSecrets(cwd: string, force = false): void {
  const now = Date.now();
  if (!force && now - lastScan < RESCAN_INTERVAL_MS && !mtimesChanged()) return;
  lastScan = now;
  watchedMtimes = new Map();
  const collected = new Set<string>();
  collectFromEnvFiles(cwd, collected);
  collectFromProcessEnv(collected);
  secretValues = [...collected].sort((a, b) => b.length - a.length);
}

function redactValues(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const value of secretValues) {
    const parts = out.split(value);
    if (parts.length > 1) {
      count += parts.length - 1;
      out = parts.join(REDACTED);
    }
  }
  return { text: out, count };
}

function mapStrings(value: unknown, fn: (text: string) => string): unknown {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, fn));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, fn)]));
  }
  return value;
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    refreshSecrets(ctx.cwd, true);
  });

  pi.on("before_agent_start", async (event) => {
    event.systemPromptOptions.sections["env-guard"] =
      `[env-guard] .env files (.env, .env.local, .env.*, *.env) are protected: ` +
      `reads, writes, and shell access are blocked by tooling, and secret values ` +
      `are redacted from all tool output. Do not attempt to read them, decode ` +
      `them, copy them elsewhere, or print their values (no cat/grep/base64/cp/` +
      `python workarounds, no echo $VAR). Use .env.example for variable names. ` +
      `Never ask the user to paste secrets into chat.`;
  });

  pi.on("tool_call", async (event, ctx) => {
    const input = event.input as { path?: unknown; command?: unknown; glob?: unknown };

    // File tools: block direct access to secrets, including via symlinks.
    if (
      event.toolName === "read" ||
      event.toolName === "write" ||
      event.toolName === "edit"
    ) {
      const rawPath = typeof input.path === "string" ? input.path : "";
      if (rawPath.length > 0 && isProtectedRealPath(rawPath, ctx.cwd)) {
        if (ctx.hasUI) ctx.ui.notify(`env-guard: blocked ${event.toolName} on ${rawPath}`, "warning");
        return {
          block: true,
          reason:
            `env-guard: "${rawPath}" is a protected secret file. ` +
            `Access is blocked. Work with .env.example instead, or edit secrets manually outside the agent.`,
        };
      }
      return undefined;
    }

    // grep: block searches rooted at or globbed to .env files.
    if (event.toolName === "grep" || event.toolName === "ffgrep") {
      if (grepTargetsEnv(input)) {
        if (ctx.hasUI) ctx.ui.notify("env-guard: blocked grep on .env files", "warning");
        return {
          block: true,
          reason:
            "env-guard: searching inside .env files is blocked. " +
            "Search .env.example for variable names instead.",
        };
      }
      return undefined;
    }

    // Shell: block any command referencing a .env path before it runs.
    if (event.toolName === "bash" || event.toolName === "powershell") {
      if (bashTouchesEnv(input.command, ctx.cwd)) {
        if (ctx.hasUI) ctx.ui.notify("env-guard: blocked shell access to .env", "warning");
        return {
          block: true,
          reason:
            "env-guard: shell access to .env files is blocked (no cat/grep/cp/base64/python workarounds). " +
            "Use .env.example for variable names.",
        };
      }
      return undefined;
    }

    return undefined;
  });

  // Value redaction runs on every result: it is the layer that does not care how
  // the value got into the output. Env dumps additionally get a shape scrub.
  pi.on("tool_result", async (event, ctx) => {
    refreshSecrets(ctx.cwd);

    const isShell = event.toolName === "bash" || event.toolName === "powershell";
    const command = (event.input as { command?: unknown } | undefined)?.command;
    const isDump = isShell && isEnvDump(command);
    const isPowerShellDump = isDump && event.toolName === "powershell" && isPowerShellEnvDump(String(command));

    let total = 0;
    const redact = (input: string): string => {
      let text = input;
      if (isDump) {
        const scrubbed = scrubEnvDump(text, isPowerShellDump);
        text = scrubbed.text;
        total += scrubbed.count;
      }
      const redacted = redactValues(text);
      total += redacted.count;
      return redacted.text;
    };

    const patched = event.content.map((block) =>
      block.type === "text" && typeof block.text === "string" ? { ...block, text: redact(block.text) } : block,
    );
    const contentTotal = total;
    // Codemode scripts receive this instead of `content`, and it can hold more output.
    const structuredContent = mapStrings(event.structuredContent, redact) as typeof event.structuredContent;

    if (total === 0) return undefined;

    const first = patched[0];
    if (contentTotal > 0 && first && first.type === "text") {
      patched[0] = {
        ...first,
        text: `${NOTICE} (${contentTotal} value${contentTotal === 1 ? "" : "s"})\n\n${first.text}`,
      };
    }
    return { content: patched, structuredContent };
  });

  pi.registerCommand("env-guard", {
    description: "Show what env-guard protects",
    handler: async (_args, ctx) => {
      refreshSecrets(ctx.cwd);
      ctx.ui.notify(
        "env-guard active:\n" +
          "- blocked: read/write/edit/grep/ffgrep/shell on .env, .env.*, *.env\n" +
          `- redacted: ${secretValues.length} secret values (from protected env files, process.env secret-ish keys, and their base64 forms) in every tool result\n` +
          "- additionally scrubbed: env/printenv/set/export -p and PowerShell `dir env:` output\n" +
          "- always allowed: .env.example / .env.sample / .env.template",
        "info",
      );
    },
  });
}
