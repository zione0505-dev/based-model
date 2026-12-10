import "server-only";

// route(app/api/check)는 검사 엔진을 이 파일로만 가져온다. 명세: docs/specs/claude-client.md R-CL-08
// 클라이언트 컴포넌트가 이 파일을 import하면 빌드가 실패한다.
export { checkSection } from "./checkSection";
export { createAnthropicClaudeClient, isClaudeApiError } from "./anthropicClient";
