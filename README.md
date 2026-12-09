# based-model

누락지도 검사기 MVP. 기존 정리본과 강의록 PDF를 대조해 누락 개념과 근거를 보여주고, 메모가 달린 Word를 반환한다.

## 설치
```bash
npm ci
cp .env.example .env.local   # 값은 각자 채우고 커밋하지 않는다
```

## 실행
```bash
npm run dev     # http://localhost:3000
npm run build   # 빌드 확인
```

## 브랜치 규칙
main에서 직접 개발하지 않는다. 담당 브랜치에서 작업하고 PR로 합친다.

| 브랜치 | 담당 |
|---|---|
| `feature/check-engine` | A 강지원 (검사 엔진) |
| `feature/ui` | B 김민서 (화면) |
| `feature/data-export` | C 이유경 (데이터·출력·배포) |

규칙과 폴더 담당은 [CLAUDE.md](CLAUDE.md), API는 [docs/api-contract.md](docs/api-contract.md)를 본다.
