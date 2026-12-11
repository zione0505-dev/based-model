// 누락 항목 → Claude 등 AI에 그대로 붙여 넣을 프롬프트 글자. 담당: C 이유경
// 정리본을 PDF로 쓰는 사용자용 (Word 메모 대신). 브라우저에서 돌고, 외부 라이브러리를 쓰지 않는다.

import type { Category, Issue } from "../../shared/types";
import { CATEGORY_LABEL } from "./comments";

const ORDER: Record<Category, number> = { essential: 0, supplement: 1, optional: 2 };
const ANCHOR_MAX = 60;

/** 넣을 자리 문장: 공백을 정리하고 너무 길면 앞부분만 */
function anchor(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > ANCHOR_MAX ? `${t.slice(0, ANCHOR_MAX)}…` : t;
}

/**
 * 이슈 목록(보통 "안 넣기"를 뺀 것)을 프롬프트 글자로 만든다.
 * 중요도(빠졌어요 → 보충 → 이건 뺐네요) 순, 같은 중요도는 원래 순서(단원 순)를 지킨다.
 * 근거는 sourceQuote·sourcePage만 쓴다(지어내지 않는다).
 */
export function buildIssuePrompt(issues: Issue[]): string {
  const sorted = issues
    .map((issue, index) => ({ issue, index }))
    .sort((a, b) => ORDER[a.issue.category] - ORDER[b.issue.category] || a.index - b.index)
    .map((x) => x.issue);

  const head = [
    "아래는 내 정리본을 강의록과 대조해서 찾은 누락 항목이야. 같이 올린 내 정리본에 이 내용을 보충해 줘.",
    "",
    "규칙",
    "- 기존 정리본 문장은 고치지 말고, 각 항목을 '넣을 자리' 문장 근처에 추가해 줘.",
    "- 추가한 내용에는 강의록 쪽 번호(p.N)를 붙여 줘. 강의록 인용에 없는 내용은 지어내지 마.",
    "- [이건 뺐네요] 항목은 내가 일부러 뺀 것일 수 있으니, 넣기 전에 넣을지 먼저 물어봐 줘.",
    "- 다 넣은 뒤에는 무엇을 어디에 넣었는지 짧게 목록으로 알려 줘.",
  ];

  const body = sorted.map((issue, i) => {
    const lines = [
      `## ${i + 1}. [${CATEGORY_LABEL[issue.category]}] ${issue.concept}`,
      `- 단원: ${issue.section}`,
      `- 강의록 p.${issue.sourcePage}: "${issue.sourceQuote.replace(/\s+/g, " ").trim()}"`,
    ];
    if (issue.targetText.trim() !== "") lines.push(`- 넣을 자리: "${anchor(issue.targetText)}" 근처`);
    if (issue.suggestedText) lines.push(`- 제안 문장: ${issue.suggestedText.replace(/\s+/g, " ").trim()}`);
    if (issue.reason) lines.push(`- 이유: ${issue.reason}`);
    return lines.join("\n");
  });

  return [...head, "", `누락 항목 ${sorted.length}개`, "", body.join("\n\n")].join("\n").trimEnd() + "\n";
}
