#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");

const FILES = [
  "index.html",
  "app.js",
  "styles.css",
  "manifest.webmanifest",
  "sw.js"
];

const DIRS = ["data", "icons", "js"];

async function main() {
  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(DIST, { recursive: true });

  for (const file of FILES) {
    await fs.copyFile(path.join(ROOT, file), path.join(DIST, file));
  }

  for (const dir of DIRS) {
    await fs.cp(path.join(ROOT, dir), path.join(DIST, dir), { recursive: true });
  }

  await verifyModuleImports();

  console.log(`[prepare-web] 완료: ${DIST}`);
}

// dist 안의 JS가 상대경로로 import 하는 파일이 모두 복사됐는지 확인한다.
// 새 폴더나 파일을 추가하고 FILES/DIRS에 넣는 것을 잊으면 여기서 빌드가 실패한다.
async function verifyModuleImports() {
  const missing = [];
  const queue = ["app.js", "sw.js"];
  const seen = new Set();
  const importPattern = /(?:import|export)\s[^"']*?from\s*["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;

  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);

    const abs = path.join(DIST, rel);
    let source;
    try {
      source = await fs.readFile(abs, "utf8");
    } catch {
      missing.push(rel);
      continue;
    }

    for (const match of source.matchAll(importPattern)) {
      const spec = match[1] || match[2];
      queue.push(path.relative(DIST, path.resolve(path.dirname(abs), spec)));
    }
  }

  if (missing.length) {
    throw new Error(`dist에 없는 모듈: ${missing.join(", ")} (FILES/DIRS 목록 확인)`);
  }
}

main().catch((error) => {
  console.error(`[prepare-web] 실패: ${error.message}`);
  process.exit(1);
});
