// Checks the lint rule that keeps outside text out of markup: every line of
// lint-fixtures/banned.tsx marked `// banned` is flagged, no other line is,
// and src/, packages/ and every app's own ui folder (desktop/apps/*/ui) are
// clean. Run by `npm run lint`.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { ESLint } from "eslint";
import { motionProblems } from "./motion-lint.mjs";

const fixture = "lint-fixtures/banned.tsx";
const eslint = new ESLint();
let failed = false;

const want = readFileSync(fixture, "utf8")
  .split("\n")
  .flatMap((line, i) => (/\/\/ banned$/.test(line) ? [i + 1] : []));
const [result] = await eslint.lintFiles([fixture]);
const got = [...new Set(result.messages.map((m) => m.line))].sort((x, y) => x - y);
for (const m of result.messages) {
  if (m.fatal) {
    console.error(`${fixture}:${m.line}: ${m.message}`);
    failed = true;
  }
}
if (want.length === 0 || JSON.stringify(got) !== JSON.stringify(want)) {
  console.error(`${fixture}: flagged lines ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  failed = true;
}

// Every app's own ui folder (desktop/apps/<dir>/ui) is outside this one:
// ESLint lints those from desktop/, with this folder's config.
const appUis = readdirSync("../apps")
  .filter((n) => existsSync(`../apps/${n}/ui`) && statSync(`../apps/${n}/ui`).isDirectory())
  .sort()
  .map((n) => `apps/${n}/ui`);
const outside = new ESLint({ cwd: resolve(".."), overrideConfigFile: resolve("eslint.config.js") });
const src = [
  ...(await eslint.lintFiles(["src", "packages"])),
  ...(appUis.length > 0 ? await outside.lintFiles(appUis) : []),
];
const problems = src.reduce((n, r) => n + r.errorCount + r.warningCount, 0);
if (problems !== 0) {
  console.error((await eslint.loadFormatter("stylish")).format(src));
  failed = true;
}
if (!src.some((r) => r.filePath.includes("/desktop/apps/"))) {
  console.error("lint-check: no file under desktop/apps/*/ui was linted");
  failed = true;
}

// The type scale (packages/app/src/tokens.css): a font size in a stylesheet is one of
// the scale's tokens, or carries "type-exception: why" on its line or the line
// above. No `font:` shorthand either (it resets Inter's features and optical
// sizing); `font: inherit` is fine.
// Every stylesheet except tokens.css is held to the scale, the apps in their
// own folders (../apps/apps.gen.json) included. (The convert and hardware
// check pages, in desktop/apps too, are not held to it yet.)
const cssFiles = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? cssFiles(p) : p.endsWith(".css") ? [p] : [];
  });
const frameworkUis = JSON.parse(readFileSync("../apps/apps.gen.json", "utf8"))
  .apps.map((a) => `../apps/${a.dir}/ui`)
  .filter((d) => existsSync(d));
const styled = [...cssFiles("src"), ...cssFiles("packages"), ...frameworkUis.flatMap(cssFiles)];
for (const file of styled) {
  if (file === "packages/app/src/tokens.css") continue;
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    const decl = /^\s*(font-size|font)\s*:\s*([^;]*);?/.exec(line);
    if (!decl) return;
    const [, prop, value] = decl;
    const excused = /type-exception/.test(line) || /type-exception/.test(lines[i - 1] ?? "");
    if (excused) return;
    const ok = prop === "font" ? /^inherit\b/.test(value) : /^(var\(--fs-[a-z-]+\)|calc\(var\(--fs-[a-z-]+\) \* var\(--[a-z-]+\)\)|inherit)\s*(\/\*.*)?$/.test(value.trim());
    if (!ok) {
      console.error(`${file}:${i + 1}: ${line.trim()}  (use a --fs-* step from tokens.css, or add "type-exception: why")`);
      failed = true;
    }
  });
}
// The motion system (packages/app/src/tokens.css, motion.css): a duration or an easing
// in a stylesheet is one of the tokens (var(--dur-*), var(--ease-*), or a
// ready-made var(--anim-*)), or carries "motion-exception: why" on its line or
// the line above (a loop that pulses a dot, say). Only compositor properties
// are animated: keyframes may set opacity, transform, scale, translate and
// rotate and nothing else, and a transition names opacity, those, or a colour
// on a small control, never a size, a position or `all`. The `animation` and
// `transition` shorthands and their -duration, -timing-function and -delay
// longhands are all read.
for (const file of styled) {
  if (file === "packages/app/src/tokens.css") continue;
  for (const problem of motionProblems(file, readFileSync(file, "utf8"))) {
    console.error(problem);
    failed = true;
  }
}
// The rule itself: lint-fixtures/motion.css marks each line it must flag
// with "/* flagged */" and none other.
{
  const text = readFileSync("lint-fixtures/motion.css", "utf8");
  const want = text.split("\n").flatMap((l, i) => (/\/\* flagged \*\//.test(l) ? [i + 1] : []));
  const got = [...new Set(motionProblems("lint-fixtures/motion.css", text).map((p) => Number(p.split(":")[1])))].sort((a, b) => a - b);
  if (want.length === 0 || JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`lint-fixtures/motion.css: flagged lines ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    failed = true;
  }
}
if (failed) {
  process.exit(1);
}
console.log(
  `lint rule flags all ${want.length} banned lines of ${fixture}, the motion rule flags its fixture, and src/, packages/ and ${appUis.length} app ui folder(s) are clean`,
);
