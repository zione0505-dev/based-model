// pdfjs-dist의 cmaps를 public/cmaps로 복사한다. 명세: docs/specs/extract-pages.md R-E-95·96
// package.json의 predev·prebuild가 실행한다. public/cmaps/는 .gitignore에 있다(커밋하지 않음).
// 브라우저 PDF 로더가 한글 CID 글꼴을 읽으려면 /cmaps/*.bcmap이 필요하다.
//
// 사용: node scripts/copy-pdfjs-assets.mjs [대상 폴더]   (기본값: 프로젝트의 public/cmaps)
// pdfjs-dist는 이 스크립트 파일 위치 기준으로 찾는다(작업 폴더와 무관).

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));

function fail(message) {
  console.error(`[copy-pdfjs-assets] ${message}`);
  process.exit(1);
}

let source;
try {
  const pkg = createRequire(import.meta.url).resolve("pdfjs-dist/package.json");
  source = join(dirname(pkg), "cmaps");
} catch {
  fail("pdfjs-dist를 찾을 수 없습니다. 먼저 npm ci(또는 npm install)를 실행하세요.");
}
if (!existsSync(source)) fail(`cmaps 폴더가 없습니다: ${source}`);

const target = resolve(process.argv[2] ?? join(scriptDir, "..", "public", "cmaps"));

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });

console.log(`[copy-pdfjs-assets] cmaps ${readdirSync(target).length}개 → ${target}`);
