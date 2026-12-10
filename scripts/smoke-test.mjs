#!/usr/bin/env node
// KO: 배포 전 점검. dist/를 로컬 서버로 띄워 헤드리스 브라우저로 열고,
//     스크립트가 오류 없이 실행되어 전경 편람(목차)이 그려지는지 확인합니다.
// EN: Pre-deploy smoke test. Serves dist/ locally, opens it in headless
//     Chromium, and checks the scripts run and the table of contents renders.
//
// 사용법: npm run build:web && npm run test:smoke
// 환경변수: SMOKE_DIST(기본 dist), CHROMIUM_PATH(선택, 브라우저 실행 파일 경로)
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const DIST = path.resolve(process.env.SMOKE_DIST || "dist");
const TIMEOUT_MS = 30_000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

// KO: 앱은 /app/ 아래에서 서비스된다고 가정합니다(../hoebo/ 같은 상대 경로 때문).
const BASE = "/app/";

function startServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (!url.pathname.startsWith(BASE)) {
      res.writeHead(404).end();
      return;
    }
    let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function main() {
  await fs.access(path.join(DIST, "index.html")).catch(() => {
    throw new Error(`${DIST}/index.html 이 없습니다. 먼저 npm run build:web 을 실행하세요.`);
  });

  const server = await startServer();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const appUrl = `${origin}${BASE}`;
  const browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}
  );
  const problems = [];

  try {
    const page = await browser.newPage();

    // KO: 외부 글꼴 등 바깥 요청은 막아 네트워크 상태에 흔들리지 않게 합니다.
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin) ? route.continue() : route.abort()
    );

    page.on("pageerror", (err) => problems.push(`페이지 스크립트 오류: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !/Failed to load resource/.test(msg.text())) {
        problems.push(`콘솔 오류: ${msg.text()}`);
      }
    });
    page.on("response", (res) => {
      const url = res.url();
      // KO: 대순회보(../hoebo/)는 별도 사이트라 여기서는 검사하지 않습니다.
      if (url.startsWith(appUrl) && res.status() >= 400) {
        problems.push(`파일을 불러오지 못함 (${res.status()}): ${url.slice(origin.length)}`);
      }
    });

    await page.goto(appUrl, { waitUntil: "load", timeout: TIMEOUT_MS });

    // KO: 목차(전경 편람)에 섹션 카드와 장 버튼이 그려질 때까지 기다립니다.
    try {
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#sectionGrid .section-card").length > 0 &&
          document.querySelectorAll("#sectionGrid .chapter-row button").length > 0,
        null,
        { timeout: TIMEOUT_MS }
      );
    } catch {
      problems.push("목차(전경 편람)가 시간 안에 그려지지 않았습니다.");
    }

    const summary = await page.evaluate(() => ({
      sections: document.querySelectorAll("#sectionGrid .section-card").length,
      chapters: document.querySelectorAll("#sectionGrid .chapter-row button").length,
      settingsOpen: Boolean(document.querySelector("dialog[open]"))
    }));
    console.log(`[smoke] 목차 섹션 ${summary.sections}개, 장 버튼 ${summary.chapters}개`);
    if (summary.settingsOpen) {
      problems.push("시작하자마자 대화상자(설정 등)가 열려 있습니다.");
    }
  } finally {
    await browser.close();
    server.close();
  }

  if (problems.length > 0) {
    console.error(`[smoke] 실패 (${problems.length}건):`);
    for (const p of [...new Set(problems)]) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log("[smoke] 통과: 페이지, 스크립트, 목차 정상");
}

main().catch((error) => {
  console.error(`[smoke] 실행 실패: ${error.message}`);
  process.exit(1);
});
