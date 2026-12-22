// The page library is one package, @plutos/app (packages/app): the client,
// the PAP provider, the components, the style sheets and the app frame live
// there, and nothing imports them from their old places.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const UI = resolve(import.meta.dirname, "..");

const files = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((n) => {
        if (n === "node_modules" || n === "dist") return [];
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mjs|js)$/.test(n) ? [p] : [];
      });

test("the page package is one folder", () => {
  const pkg = JSON.parse(readFileSync(join(UI, "packages/app/package.json"), "utf8")) as { name: string };
  expect(pkg.name).toBe("@plutos/app");

  for (const old of [
    "src/lib/appbridge.ts",
    "src/lib/pap",
    "src/lib/components",
    "src/lib/tokens.css",
    "src/lib/base.css",
    "src/lib/hc.css",
    "src/lib/motion.css",
    "src/apps/_shell",
  ]) {
    expect(existsSync(join(UI, old)), `${old} is gone`).toBe(false);
  }

  const apps = readdirSync(join(UI, "../apps")).map((n) => join(UI, "../apps", n, "ui"));
  const roots = [join(UI, "src"), join(UI, "tests"), ...apps, join(UI, "../browser/extension/pap")];
  const old = /lib\/appbridge|lib\/pap|lib\/components|apps\/_shell/;
  const bad: string[] = [];
  for (const file of roots.flatMap(files)) {
    if (file === join(UI, "tests/package.spec.ts")) continue;
    const text = readFileSync(file, "utf8");
    text.split("\n").forEach((line, i) => {
      if (/^\s*(import|export)\b.*from\s+["']/.test(line) || /\bimport\(["']/.test(line) || /^\s*import\s+["']/.test(line)) {
        if (old.test(line)) bad.push(`${file}:${i + 1}`);
      }
    });
  }
  expect(bad).toEqual([]);
});
