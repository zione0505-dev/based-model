import "./safari-stream-polyfill";
import "pdfjs-dist/build/pdf.worker.mjs";

// pdf.js 워커 진입 파일. 명세: docs/specs/extract-pages.md R-E-84·91
// 워커 안에서도 폴리필이 pdf.js보다 먼저 실행되어야 한다(아이폰 Safari). 위 import 순서를 바꾸지 말 것.
// pdf.worker.mjs는 워커 전역에서 로드되면 스스로 메시지 처리를 시작한다.
