# 메모: 정리본 목차 나누기 (별도 작업 예정)

- 상태: 메모 (미착수, 합의 전)
- 작성: 2026-12-10, 검사 엔진 계획 단계에서 나온 제안을 남겨 둔 것
- 관련: `docs/api-contract.md`의 "목차 단위 분할 검사", `shared/paragraphs.ts`(명세 `docs/specs/paragraphs.md`, 잠김)

## 지금 정해지지 않은 것

- 목차를 나누는 기준
- 누가 나누는지 (브라우저 `app/check`(B)인지, `shared/`(A)인지)
- `section.id` 형식 (계약 예시는 `s01`뿐)

## 제안 1: `Paragraph`에 제목 수준 필드 추가

```ts
export type Paragraph = {
  id: string;
  text: string;
  isEmpty: boolean;
  /** 제목 수준 0~8 (Heading 1 = 0). 본문은 null. docx만 채우고 txt/pdf는 항상 null */
  outlineLevel: number | null;
};
```

필드 추가일 뿐이라 문단 ID 규칙(R-P-02~04)은 바뀌지 않는다. 다만 다음 명세 수정이 필요하다.
- R-P-01: export 타입 정의 변경
- R-P-10: `word/document.xml`만 읽는다 → `word/styles.xml`도 읽도록 변경

## 제안 2: docx 제목 판정 순서

스타일 **이름**("Heading 1", "제목 1")으로 판단하지 않는다. 한글 Word에서는 styleId가 `1`, `a` 같은 값이 되어 깨진다. `outlineLvl` 값을 기준으로 한다.

1. 문단 자체의 `w:pPr/w:outlineLvl`이 있으면 그 값
2. 없으면 `w:pPr/w:pStyle/@w:val`이 가리키는 스타일을 `word/styles.xml`에서 찾아 그 스타일의 `w:pPr/w:outlineLvl`
3. 그 스타일에도 없으면 `w:basedOn`을 따라 부모 스타일로 올라가며 찾는다 (순환 방지)
4. `pStyle`이 없으면 기본 문단 스타일(`w:default="1"`, `w:type="paragraph"`)에서 같은 방식으로 찾는다
5. 끝까지 없거나 값이 9(본문 수준)이면 `null`

`styles.xml`이 없으면 1만 적용한다.

## 제안 3: PDF/TXT 정리본

1. 번호 패턴으로 제목을 추정한다 (예: `1.`, `1.1`, `Ⅰ.`, `가.`, `■`). 정확한 패턴과 오탐 기준은 합의가 필요하다.
2. 제목이 하나도 추정되지 않으면 **정리본 전체를 목차 하나로** 본다.

## 제안 4: 목차 id

- 문서 순서대로 `s01`, `s02` …로 매긴다 (최소 2자리로 0을 채움).
- 첫 제목 앞에 본문이 있으면 그 부분은 `s00`(제목 없음)으로 한다.
- 이슈 id는 `${section.id}-${n}`이므로, 목차 id가 문서 안에서 유일하면 목차를 합쳐도 이슈 id가 겹치지 않는다.
