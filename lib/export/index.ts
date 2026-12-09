// Word 메모 출력 (브라우저용). 담당: C 이유경

export { annotateDocx, annotateDocxWithReport, DOCX_MIME } from "./annotate-docx";
export type { AnnotateOptions, AnnotateReport } from "./annotate-docx";
export { buildAnnotatedDocx, buildAnnotatedDocxWithReport, buildDocxZip } from "./build-docx";
export { CATEGORY_LABEL, NOT_FOUND_TITLE, issueCommentLines, locateIssues } from "./comments";
export type { LocatedIssue, LocateMethod } from "./comments";
export { listDocxParagraphs, paragraphId, paragraphText } from "./paragraphs";
