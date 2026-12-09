// A가 만들 extractPages(lib/client/extractPages.ts)와 같은 모양의 임시 함수.
// 실제 파일 내용은 읽지 않고, 파일 이름으로 결과를 정한다.
//   scan…   → isScanned: true
//   broken… → 기타 오류

export interface ExtractPagesResult {
  pages: { n: number; text: string }[];
  numPages: number;
  emptyPages: number[];
  isScanned: boolean;
  totalChars: number;
}

const MOCK_PAGES = [
  { n: 1, text: "[예시] 1쪽 가짜 강의록 텍스트입니다. 심장 생리 개요." },
  { n: 2, text: "[예시] 2쪽 가짜 강의록 텍스트입니다. 전부하와 후부하." },
  { n: 3, text: "[예시] 3쪽 가짜 강의록 텍스트입니다. 혈압 조절 기전." },
];

export async function extractPages(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<ExtractPagesResult> {
  const name = file.name.toLowerCase();
  const total = MOCK_PAGES.length;

  for (let done = 1; done <= total; done++) {
    await new Promise((resolve) => setTimeout(resolve, 1000 / total));
    onProgress?.(done, total);
    if (done === 2 && name.startsWith("broken")) {
      throw new Error("Invalid PDF structure");
    }
  }

  return {
    pages: MOCK_PAGES.map((p) => ({ ...p })),
    numPages: total,
    emptyPages: [],
    isScanned: name.startsWith("scan"),
    totalChars: MOCK_PAGES.reduce((sum, p) => sum + p.text.length, 0),
  };
}
