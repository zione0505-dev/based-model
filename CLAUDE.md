# based-model — 누락지도 검사기 MVP

## 목적
기존 정리본(Word/PDF/TXT)과 강의록 PDF를 대조해 누락 중요도, 원본 근거, 추가 문장을 보여주고, 메모가 달린 Word를 반환한다.

## 폴더와 담당
| 담당 | 폴더 |
|---|---|
| A 강지원 (검사 엔진) | `lib/checker`, `app/api/check` |
| B 김민서 (화면) | `app/check`, `app/results`, `components`, `app/login`(디자인만) |
| C 이유경 (데이터·출력·배포·로그인) | `lib/db`, `lib/export`, `lib/auth`, `proxy.ts`, `app/login`(기능), `app/api/{save,export,feedback,rating}` |
| 공동 (변경 시 합의) | `shared`, `tests`, `docs` — 단 `shared/` 추출·문단 ID 함수는 A |

## 명령어
- `npm ci` 설치 / `npm run dev` 개발 서버 / `npm run build` 빌드 / `npm run lint` 린트

## 핵심 규칙
1. 자기 담당 폴더만 수정한다. 공동 폴더(`shared` 등)는 합의한 뒤 수정한다.
2. main에서 직접 개발하지 않는다. `feature/*` 브랜치에서 작업한다.
3. API 키, `.env*`, 실제 강의록·정리본 파일을 커밋하거나 업로드하지 않는다. 테스트에는 `shared/mock-result.json`을 쓴다.
4. 근거를 지어내지 않는다. `sourceQuote`와 `sourcePage`는 강의록 원문에 있는 내용만 쓴다.
5. 기존 정리본 문장은 수정하지 않는다. 메모(comment)만 추가한다.
6. (MVP) 텍스트 추출과 Word 메모 출력은 브라우저에서 한다. `/api/check`에는 목차 단위 텍스트만 보내고, 원본 파일은 서버·DB에 저장하지 않는다. 문단 ID는 `shared/` 공통 함수로만 만든다.

## 상세 문서
- API 요청·응답: [docs/api-contract.md](docs/api-contract.md)
- 범위와 제외: [docs/mvp-scope.md](docs/mvp-scope.md)
- 타입: [shared/types.ts](shared/types.ts)

@AGENTS.md
