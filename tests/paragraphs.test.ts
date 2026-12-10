// 명세: docs/specs/paragraphs.md
// 테스트용 docx는 실제 학습자료를 쓰지 않고 아래 헬퍼로 직접 만든다.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { DOMParser, XMLSerializer, type Document, type Element, type Node as XmlNode } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import {
  splitDocxOutline,
  splitDocxParagraphElements,
  splitDocxParagraphs,
  splitTextOutline,
  splitTextParagraphs,
  type OutlinedParagraph,
  type Paragraph,
} from "../shared/paragraphs";

// ---------------------------------------------------------------------------
// 테스트용 docx 생성 헬퍼
// ---------------------------------------------------------------------------

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'mc:Ignorable="w14"',
].join(" ");

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  "</Types>";

function documentXml(body: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`
  );
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(u8.byteLength);
  new Uint8Array(ab).set(u8);
  return ab;
}

/** 이 파일에서 만든 모든 docx 입력. R-P-41(두 함수 결과 일치)을 기존 테스트 입력 전부로 확인하는 데 쓴다 */
const recordedDocx: { name: string; buf: ArrayBuffer }[] = [];

/** 파일 이름 → 내용(문자열)으로 zip을 만들어 ArrayBuffer로 반환 */
function makeZip(files: Record<string, string>): ArrayBuffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, content] of Object.entries(files)) {
    entries[name] = strToU8(content);
  }
  const buf = toArrayBuffer(zipSync(entries));
  recordedDocx.push({ name: expect.getState().currentTestName ?? "(unknown)", buf });
  return buf;
}

/** w:body 내용으로 최소 docx를 만든다. extra로 다른 파트를 추가할 수 있다. */
function makeDocx(body: string, extra: Record<string, string> = {}): ArrayBuffer {
  return makeZip({
    "[Content_Types].xml": CONTENT_TYPES,
    "word/document.xml": documentXml(body),
    ...extra,
  });
}

/** 텍스트 한 런짜리 문단. 빈 문자열이면 런 없는 빈 문단 */
function p(text: string): string {
  if (text === "") return "<w:p/>";
  return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function tc(...paras: string[]): string {
  return `<w:tc><w:tcPr/>${paras.join("")}</w:tc>`;
}

function tr(...cells: string[]): string {
  return `<w:tr>${cells.join("")}</w:tr>`;
}

function tbl(...rows: string[]): string {
  return `<w:tbl><w:tblPr/><w:tblGrid/>${rows.join("")}</w:tbl>`;
}

/** 글상자(DrawingML) 런. 안에 문단들을 담는다 */
function textboxRun(...paras: string[]): string {
  return (
    "<w:r><w:drawing><wp:anchor><a:graphic><a:graphicData>" +
    "<wps:wsp><wps:txbx><w:txbxContent>" +
    paras.join("") +
    "</w:txbxContent></wps:txbx></wps:wsp>" +
    "</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>"
  );
}

/** Choice(DrawingML 글상자) + Fallback(VML 글상자)을 함께 가진 런 */
function alternateTextboxRun(...paras: string[]): string {
  return (
    '<w:r><mc:AlternateContent><mc:Choice Requires="wps">' +
    "<w:drawing><wp:anchor><a:graphic><a:graphicData>" +
    "<wps:wsp><wps:txbx><w:txbxContent>" +
    paras.join("") +
    "</w:txbxContent></wps:txbx></wps:wsp>" +
    "</a:graphicData></a:graphic></wp:anchor></w:drawing>" +
    "</mc:Choice><mc:Fallback>" +
    "<w:pict><v:shape><v:textbox><w:txbxContent>" +
    paras.join("") +
    "</w:txbxContent></v:textbox></v:shape></w:pict>" +
    "</mc:Fallback></mc:AlternateContent></w:r>"
  );
}

function ids(ps: Paragraph[]): string[] {
  return ps.map((x) => x.id);
}

function texts(ps: Paragraph[]): string[] {
  return ps.map((x) => x.text);
}

// ---------------------------------------------------------------------------
// 4.1 공통
// ---------------------------------------------------------------------------

describe("R-P-01 공개 인터페이스", () => {
  it("splitDocxParagraphs와 splitTextParagraphs를 export하고 Paragraph 형태를 반환한다", async () => {
    expect(typeof splitDocxParagraphs).toBe("function");
    expect(typeof splitTextParagraphs).toBe("function");

    const docxResult = splitDocxParagraphs(makeDocx(p("가")));
    expect(docxResult).toBeInstanceOf(Promise);
    const fromDocx: Paragraph[] = await docxResult;
    const fromText: Paragraph[] = splitTextParagraphs("가");

    for (const para of [...fromDocx, ...fromText]) {
      expect(Object.keys(para).sort()).toEqual(["id", "isEmpty", "text"]);
      expect(typeof para.id).toBe("string");
      expect(typeof para.text).toBe("string");
      expect(typeof para.isEmpty).toBe("boolean");
    }
  });
});

describe("R-P-02 ID 형식", () => {
  it("txt: p001부터 3자리 0채움, 1000번째부터 p1000, p1001", () => {
    const input = Array.from({ length: 1001 }, (_, i) => `문단${i + 1}`).join("\n\n");
    const result = splitTextParagraphs(input);
    expect(result).toHaveLength(1001);
    expect(result[0].id).toBe("p001");
    expect(result[9].id).toBe("p010");
    expect(result[98].id).toBe("p099");
    expect(result[99].id).toBe("p100");
    expect(result[998].id).toBe("p999");
    expect(result[999].id).toBe("p1000");
    expect(result[1000].id).toBe("p1001");
    expect(result.every((x) => /^p\d{3,}$/.test(x.id))).toBe(true);
  });

  it("docx: 같은 형식을 쓰고 하이픈이 없다", async () => {
    const body = Array.from({ length: 1001 }, (_, i) => p(`문단${i + 1}`)).join("");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toHaveLength(1001);
    expect(result[0].id).toBe("p001");
    expect(result[998].id).toBe("p999");
    expect(result[999].id).toBe("p1000");
    expect(result[1000].id).toBe("p1001");
    expect(result.some((x) => x.id.includes("-"))).toBe(false);
  });
});

describe("R-P-03 같은 입력이면 같은 결과 (시나리오 7)", () => {
  it("docx: 같은 버퍼를 두 번 넣으면 결과가 완전히 같다", async () => {
    const buf = makeDocx(
      p("앞") + tbl(tr(tc(p("A1-1"), p("A1-2")), tc(p("B1")))) + p("") + p("뒤"),
    );
    const first = await splitDocxParagraphs(buf);
    const second = await splitDocxParagraphs(buf);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("docx: 같은 내용으로 따로 만든 버퍼도 결과가 같다", async () => {
    const body = p("가") + p("") + p("나");
    const first = await splitDocxParagraphs(makeDocx(body));
    const second = await splitDocxParagraphs(makeDocx(body));
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("txt: 같은 문자열을 두 번 넣으면 결과가 완전히 같다", () => {
    const input = "\n가\r\n\r\n나\n다\n\n\n라\n";
    const first = splitTextParagraphs(input);
    const second = splitTextParagraphs(input);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

describe("R-P-04 ID는 위치로만 정함 (시나리오 3)", () => {
  it("docx: '심박출량'이 두 번 나와도 ID가 다르다", async () => {
    const result = await splitDocxParagraphs(
      makeDocx(p("심박출량") + p("일회박출량") + p("심박출량")),
    );
    expect(result).toEqual([
      { id: "p001", text: "심박출량", isEmpty: false },
      { id: "p002", text: "일회박출량", isEmpty: false },
      { id: "p003", text: "심박출량", isEmpty: false },
    ]);
  });

  it("txt: '심박출량'이 두 번 나와도 ID가 다르다", () => {
    const result = splitTextParagraphs("심박출량\n\n일회박출량\n\n심박출량");
    expect(ids(result)).toEqual(["p001", "p002", "p003"]);
    expect(result[0].text).toBe("심박출량");
    expect(result[2].text).toBe("심박출량");
  });
});

describe("R-P-05 브라우저·Node 공용 API만 사용", () => {
  const source = readFileSync(
    fileURLToPath(new URL("../shared/paragraphs.ts", import.meta.url)),
    "utf8",
  );
  // 주석은 검사에서 뺀다
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("Node 전용 모듈·전역(fs, path, Buffer, require, process)을 쓰지 않는다", () => {
    expect(code).not.toMatch(/from\s+["'](node:)?(fs|path|buffer|os|stream|util)["']/);
    expect(code).not.toMatch(/\bBuffer\b/);
    expect(code).not.toMatch(/\brequire\s*\(/);
    expect(code).not.toMatch(/\bprocess\./);
  });

  it("브라우저 전용 전역(window, 전역 DOMParser)을 쓰지 않는다", () => {
    expect(code).not.toMatch(/\bwindow\b/);
    if (/\bDOMParser\b/.test(code)) {
      expect(code).toMatch(/import\s*\{[^}]*\bDOMParser\b[^}]*\}\s*from\s*["']@xmldom\/xmldom["']/);
    }
  });

  it("외부 import는 fflate와 @xmldom/xmldom뿐이다", () => {
    const imports = [...code.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const mod of imports) {
      expect(["fflate", "@xmldom/xmldom"]).toContain(mod);
    }
  });
});

// ---------------------------------------------------------------------------
// 4.2 docx
// ---------------------------------------------------------------------------

describe("R-P-10 document.xml만 읽음", () => {
  it("머리글·바닥글·각주·미주·메모 파트의 문단은 포함하지 않는다", async () => {
    const part = (root: string, text: string) =>
      `<?xml version="1.0" encoding="UTF-8"?><w:${root} ${NS}>${p(text)}</w:${root}>`;
    const buf = makeDocx(p("본문"), {
      "word/header1.xml": part("hdr", "머리글"),
      "word/footer1.xml": part("ftr", "바닥글"),
      "word/footnotes.xml": part("footnotes", "각주"),
      "word/endnotes.xml": part("endnotes", "미주"),
      "word/comments.xml": part("comments", "메모"),
    });
    const result = await splitDocxParagraphs(buf);
    expect(result).toEqual([{ id: "p001", text: "본문", isEmpty: false }]);
  });
});

describe("R-P-11 w:body 안 모든 w:p를 문서 순서대로 (시나리오 2)", () => {
  it("표 앞 문단 → 2x2 표(한 셀에 문단 2개) → 표 뒤 문단", async () => {
    const body =
      p("표 앞") +
      tbl(tr(tc(p("A1-1"), p("A1-2")), tc(p("B1"))), tr(tc(p("A2")), tc(p("B2")))) +
      p("표 뒤");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result.map((x) => [x.id, x.text])).toEqual([
      ["p001", "표 앞"],
      ["p002", "A1-1"],
      ["p003", "A1-2"],
      ["p004", "B1"],
      ["p005", "A2"],
      ["p006", "B2"],
      ["p007", "표 뒤"],
    ]);
  });

  it("중첩 표 안 문단도 문서 순서대로 포함한다", async () => {
    const inner = tbl(tr(tc(p("안쪽1")), tc(p("안쪽2"))));
    const body =
      p("앞") +
      tbl(tr(tc(p("바깥셀 위"), inner, p("바깥셀 아래")), tc(p("옆셀")))) +
      p("뒤");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(texts(result)).toEqual(["앞", "바깥셀 위", "안쪽1", "안쪽2", "바깥셀 아래", "옆셀", "뒤"]);
    expect(ids(result)).toEqual(["p001", "p002", "p003", "p004", "p005", "p006", "p007"]);
  });

  it("콘텐츠 컨트롤(w:sdt) 안 문단도 포함한다", async () => {
    const body =
      p("앞") + `<w:sdt><w:sdtPr/><w:sdtContent>${p("컨트롤 안")}</w:sdtContent></w:sdt>` + p("뒤");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(texts(result)).toEqual(["앞", "컨트롤 안", "뒤"]);
  });
});

describe("R-P-12 빈 문단도 번호를 받음 (시나리오 1)", () => {
  it('"가", "", "나" → p001 가, p002 빈 문단, p003 나', async () => {
    const result = await splitDocxParagraphs(makeDocx(p("가") + p("") + p("나")));
    expect(result).toEqual([
      { id: "p001", text: "가", isEmpty: false },
      { id: "p002", text: "", isEmpty: true },
      { id: "p003", text: "나", isEmpty: false },
    ]);
  });

  it("공백뿐인 문단과 문단 속성만 있는 문단도 건너뛰지 않는다", async () => {
    const body = p("가") + p("   ") + '<w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>' + p("나");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(ids(result)).toEqual(["p001", "p002", "p003", "p004"]);
    expect(result[3].text).toBe("나");
  });
});

describe("R-P-13 w14:paraId를 ID로 쓰지 않음", () => {
  it("paraId 값·유무와 관계없이 위치로 번호를 매긴다", async () => {
    const body =
      '<w:p w14:paraId="0000000B" w14:textId="77777777"><w:r><w:t>첫째</w:t></w:r></w:p>' +
      "<w:p><w:r><w:t>둘째</w:t></w:r></w:p>" +
      '<w:p w14:paraId="0000000A" w14:textId="77777777"><w:r><w:t>셋째</w:t></w:r></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result.map((x) => [x.id, x.text])).toEqual([
      ["p001", "첫째"],
      ["p002", "둘째"],
      ["p003", "셋째"],
    ]);
  });
});

describe("R-P-14 w:t 이어붙이기", () => {
  it("여러 런의 w:t를 순서대로 이어붙이고 trim하지 않는다", async () => {
    const body =
      '<w:p><w:r><w:t xml:space="preserve">  심박</w:t></w:r>' +
      '<w:r><w:rPr><w:b/></w:rPr><w:t>출</w:t><w:t xml:space="preserve">량  </w:t></w:r></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toEqual([{ id: "p001", text: "  심박출량  ", isEmpty: false }]);
  });

  it("하이퍼링크 안 런의 글자도 포함한다", async () => {
    const body =
      '<w:p><w:r><w:t xml:space="preserve">참고: </w:t></w:r>' +
      '<w:hyperlink w:anchor="x"><w:r><w:t>링크</w:t></w:r></w:hyperlink></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result[0].text).toBe("참고: 링크");
  });

  it("중첩된 w:p(글상자)의 글자는 바깥 문단에 넣지 않고, 바깥 문단이 먼저 번호를 받는다", async () => {
    const body =
      "<w:p><w:r><w:t>바깥</w:t></w:r>" +
      textboxRun(p("안쪽")) +
      "<w:r><w:t>끝</w:t></w:r></w:p>" +
      p("다음");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result.map((x) => [x.id, x.text])).toEqual([
      ["p001", "바깥끝"],
      ["p002", "안쪽"],
      ["p003", "다음"],
    ]);
  });
});

describe("R-P-15 탭·줄바꿈 변환 (시나리오 4)", () => {
  it("w:tab → \\t, w:br·w:cr → \\n", async () => {
    const body =
      "<w:p><w:r><w:t>가</w:t><w:tab/><w:t>나</w:t><w:br/><w:t>다</w:t>" +
      '<w:cr/><w:t>라</w:t><w:br w:type="page"/><w:t>마</w:t></w:r></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result[0].text).toBe("가\t나\n다\n라\n마");
  });

  it("문단 속성의 탭 정지 정의(w:pPr/w:tabs/w:tab)는 텍스트로 바꾸지 않는다", async () => {
    const body =
      '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/><w:tab w:val="right" w:pos="9000"/></w:tabs></w:pPr>' +
      "<w:r><w:t>제목</w:t><w:tab/><w:t>12</w:t></w:r></w:p>";
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result[0].text).toBe("제목\t12");
  });
});

describe("R-P-16 삭제된 글자 제외, 삽입된 글자 포함 (시나리오 4)", () => {
  it("w:delText는 빼고 w:ins 안 w:t는 넣는다", async () => {
    const body =
      "<w:p><w:r><w:t>심박</w:t></w:r>" +
      '<w:del w:id="1" w:author="t"><w:r><w:delText>삭제됨</w:delText></w:r></w:del>' +
      '<w:ins w:id="2" w:author="t"><w:r><w:t>출량</w:t></w:r></w:ins></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toEqual([{ id: "p001", text: "심박출량", isEmpty: false }]);
  });

  it("필드 코드(w:instrText, w:delInstrText)는 텍스트로 쓰지 않는다", async () => {
    const body =
      "<w:p><w:r><w:t xml:space=\"preserve\">쪽 </w:t></w:r>" +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
      '<w:del w:id="3" w:author="t"><w:r><w:delInstrText> NUMPAGES </w:delInstrText></w:r></w:del>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      "<w:r><w:t>3</w:t></w:r>" +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result[0].text).toBe("쪽 3");
  });

  it("글자가 모두 삭제된 문단도 번호를 받고 isEmpty가 true다", async () => {
    const body =
      p("가") +
      '<w:p><w:del w:id="4" w:author="t"><w:r><w:delText>지운 문단</w:delText></w:r></w:del></w:p>' +
      p("나");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result[1]).toEqual({ id: "p002", text: "", isEmpty: true });
    expect(result[2].id).toBe("p003");
  });
});

describe("R-P-17 isEmpty 판정", () => {
  it("빈 문자열·공백·탭·전각 공백뿐이면 true, 글자가 있으면 false", async () => {
    const body =
      p("") +
      p("   ") +
      "<w:p><w:r><w:tab/></w:r></w:p>" +
      "<w:p><w:r><w:br/></w:r></w:p>" +
      p("　") +
      p(" 가 ");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result.map((x) => x.isEmpty)).toEqual([true, true, true, true, true, false]);
    expect(texts(result)).toEqual(["", "   ", "\t", "\n", "　", " 가 "]);
  });
});

describe("R-P-18 mc:AlternateContent는 Choice만 (시나리오 5)", () => {
  it("Fallback 안 문단은 세지 않고 그 글자도 어디에도 넣지 않는다", async () => {
    const body =
      p("앞") +
      "<w:p><w:r><w:t>그림 문단</w:t></w:r>" +
      alternateTextboxRun(p("글상자1"), p("글상자2")) +
      "</w:p>" +
      p("뒤");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result.map((x) => [x.id, x.text])).toEqual([
      ["p001", "앞"],
      ["p002", "그림 문단"],
      ["p003", "글상자1"],
      ["p004", "글상자2"],
      ["p005", "뒤"],
    ]);
  });

  it("Fallback에만 있는 글자는 바깥 문단 text에 들어가지 않는다", async () => {
    const body =
      "<w:p><w:r><w:t>본문</w:t></w:r>" +
      '<w:r><mc:AlternateContent><mc:Choice Requires="w14"><w:t>선택</w:t></mc:Choice>' +
      "<mc:Fallback><w:t>대체</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>";
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toEqual([{ id: "p001", text: "본문선택", isEmpty: false }]);
  });
});

describe("R-P-19 글상자 안 문단 포함 (확정: C와 합의)", () => {
  it("w:txbxContent 안 문단도 번호를 받는다", async () => {
    const body =
      p("앞") + `<w:p>${textboxRun(p("글상자 첫 줄"), p(""), p("글상자 셋째 줄"))}</w:p>` + p("뒤");
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toEqual([
      { id: "p001", text: "앞", isEmpty: false },
      { id: "p002", text: "", isEmpty: true },
      { id: "p003", text: "글상자 첫 줄", isEmpty: false },
      { id: "p004", text: "", isEmpty: true },
      { id: "p005", text: "글상자 셋째 줄", isEmpty: false },
      { id: "p006", text: "뒤", isEmpty: false },
    ]);
  });
});

describe("R-P-23 이동 추적: moveFrom 제외, moveTo 포함", () => {
  it("이동 전 글자는 빼고 이동 후 글자는 넣으며 문단 번호는 그대로다", async () => {
    const body =
      '<w:p><w:moveFromRangeStart w:id="10" w:name="move1"/>' +
      '<w:moveFrom w:id="11" w:author="t"><w:r><w:t>옮긴 문장</w:t></w:r></w:moveFrom>' +
      '<w:moveFromRangeEnd w:id="10"/></w:p>' +
      p("가운데") +
      "<w:p><w:r><w:t xml:space=\"preserve\">앞 </w:t></w:r>" +
      '<w:moveToRangeStart w:id="12" w:name="move1"/>' +
      '<w:moveTo w:id="13" w:author="t"><w:r><w:t>옮긴 문장</w:t></w:r></w:moveTo>' +
      '<w:moveToRangeEnd w:id="12"/></w:p>';
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toEqual([
      { id: "p001", text: "", isEmpty: true },
      { id: "p002", text: "가운데", isEmpty: false },
      { id: "p003", text: "앞 옮긴 문장", isEmpty: false },
    ]);
  });

  it("한 문단 안에서 일부만 이동해도 moveFrom 글자만 빠진다", async () => {
    const body =
      "<w:p><w:r><w:t>남은</w:t></w:r>" +
      '<w:moveFrom w:id="20" w:author="t"><w:r><w:t>떠난</w:t></w:r></w:moveFrom>' +
      "<w:r><w:t>글자</w:t></w:r></w:p>";
    const result = await splitDocxParagraphs(makeDocx(body));
    expect(result).toEqual([{ id: "p001", text: "남은글자", isEmpty: false }]);
  });
});

// ---------------------------------------------------------------------------
// 4.3 docx 오류
// ---------------------------------------------------------------------------

describe("R-P-20 zip이 아닌 파일 (시나리오 8)", () => {
  it("일반 텍스트 바이트 → 메시지에 zip이 들어간 오류", async () => {
    const buf = toArrayBuffer(strToU8("이건 docx가 아니라 그냥 텍스트입니다."));
    await expect(splitDocxParagraphs(buf)).rejects.toThrow(/zip/);
  });

  it("빈 ArrayBuffer → 메시지에 zip이 들어간 오류", async () => {
    await expect(splitDocxParagraphs(new ArrayBuffer(0))).rejects.toThrow(/zip/);
  });

  it("zip 시그니처만 있고 깨진 파일 → 메시지에 zip이 들어간 오류", async () => {
    const broken = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02]);
    await expect(splitDocxParagraphs(toArrayBuffer(broken))).rejects.toThrow(/zip/);
  });
});

describe("R-P-21 word/document.xml 없음", () => {
  it("zip이지만 document.xml이 없으면 메시지에 word/document.xml이 들어간 오류", async () => {
    const buf = makeZip({ "[Content_Types].xml": CONTENT_TYPES, "word/other.xml": "<x/>" });
    await expect(splitDocxParagraphs(buf)).rejects.toThrow(/word\/document\.xml/);
  });
});

describe("R-P-22 XML 파싱 실패 또는 w:body 없음", () => {
  it("XML이 아닌 document.xml → 메시지에 document.xml이 들어간 오류", async () => {
    const buf = makeZip({ "word/document.xml": "이건 XML이 아님" });
    await expect(splitDocxParagraphs(buf)).rejects.toThrow(/document\.xml/);
  });

  it("태그가 깨진 document.xml → 메시지에 document.xml이 들어간 오류", async () => {
    const buf = makeZip({
      "word/document.xml": `<w:document ${NS}><w:body><w:p><w:r><w:t>가</w:r></w:p></w:body></w:document>`,
    });
    await expect(splitDocxParagraphs(buf)).rejects.toThrow(/document\.xml/);
  });

  it("w:body가 없는 document.xml → 메시지에 document.xml이 들어간 오류", async () => {
    const buf = makeZip({ "word/document.xml": `<w:document ${NS}></w:document>` });
    await expect(splitDocxParagraphs(buf)).rejects.toThrow(/document\.xml/);
  });
});

// ---------------------------------------------------------------------------
// 4.4 txt / PDF 텍스트 (시나리오 6)
// ---------------------------------------------------------------------------

describe("R-P-30 줄바꿈 통일", () => {
  it("\\r\\n과 \\r을 \\n으로 바꾼다", () => {
    const result = splitTextParagraphs("가\r\n나\r\n\r\n다\r라\r\r마");
    expect(texts(result)).toEqual(["가\n나", "다\n라", "마"]);
    expect(result.some((x) => x.text.includes("\r"))).toBe(false);
  });
});

describe("R-P-31 공백만 있는 줄에서 분할", () => {
  it("빈 줄 여러 개가 이어져도 한 번만 나눈다", () => {
    const result = splitTextParagraphs("가\n\n\n\n나\n\n다");
    expect(texts(result)).toEqual(["가", "나", "다"]);
  });

  it("공백·탭·전각 공백만 있는 줄도 구분 줄로 본다", () => {
    const result = splitTextParagraphs("가\n   \n나\n\t\n 　 \n다");
    expect(texts(result)).toEqual(["가", "나", "다"]);
  });

  it("빈 줄이 없으면 나누지 않는다", () => {
    const result = splitTextParagraphs("가\n나\n다");
    expect(texts(result)).toEqual(["가\n나\n다"]);
  });
});

describe("R-P-32 문단 안 줄바꿈 유지, 문단 앞뒤만 trim", () => {
  it("문단 앞뒤 공백만 자르고 안쪽 줄의 공백은 그대로 둔다", () => {
    const result = splitTextParagraphs("   첫 줄  \n  둘째 줄   ");
    expect(texts(result)).toEqual(["첫 줄  \n  둘째 줄"]);
  });
});

describe("R-P-33 빈 문단을 만들지 않음", () => {
  it("앞뒤 빈 줄은 문단이 되지 않고 isEmpty는 모두 false다", () => {
    const result = splitTextParagraphs("\n\n  \n가\n\n나\n\n\n  \n");
    expect(result).toEqual([
      { id: "p001", text: "가", isEmpty: false },
      { id: "p002", text: "나", isEmpty: false },
    ]);
  });

  it("빈 문자열이나 공백뿐인 입력은 빈 배열", () => {
    expect(splitTextParagraphs("")).toEqual([]);
    expect(splitTextParagraphs(" \n\r\n\t\r ")).toEqual([]);
  });
});

describe("R-P-34 txt ID는 p001부터", () => {
  it("\\r\\n 입력에서도 p001부터 순서대로 번호를 매긴다", () => {
    const result = splitTextParagraphs("\r\n\r\n가\r\n\r\n나\r\n\r\n다\r\n");
    expect(ids(result)).toEqual(["p001", "p002", "p003"]);
  });
});

// ---------------------------------------------------------------------------
// 4.5 제목 수준 (splitDocxOutline, splitTextOutline)
// ---------------------------------------------------------------------------

const W_ATTR = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

type StyleOpts = {
  name?: string;
  basedOn?: string;
  /** w:outlineLvl/@w:val. undefined면 요소 없음, "" 이면 val 속성 없는 요소 */
  outline?: string;
  isDefault?: boolean;
  type?: string;
};

function style(id: string, o: StyleOpts = {}): string {
  const attrs =
    `w:type="${o.type ?? "paragraph"}" w:styleId="${id}"` + (o.isDefault ? ' w:default="1"' : "");
  const outline =
    o.outline === undefined ? "" : o.outline === "" ? "<w:outlineLvl/>" : `<w:outlineLvl w:val="${o.outline}"/>`;
  return (
    `<w:style ${attrs}>` +
    `<w:name w:val="${o.name ?? id}"/>` +
    (o.basedOn ? `<w:basedOn w:val="${o.basedOn}"/>` : "") +
    `<w:pPr>${outline}</w:pPr>` +
    "</w:style>"
  );
}

function stylesXml(...styles: string[]): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:styles ${W_ATTR}>${styles.join("")}</w:styles>`
  );
}

/** 스타일 파트를 함께 넣은 docx */
function makeStyledDocx(body: string, styles: string | null, extra: Record<string, string> = {}): ArrayBuffer {
  return makeDocx(body, styles === null ? extra : { "word/styles.xml": styles, ...extra });
}

/** 문단 속성(pPr 내용)을 가진 한 런짜리 문단 */
function pp(text: string, pPr: string): string {
  return `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

const lvl = (v: string): string => `<w:outlineLvl w:val="${v}"/>`;
const pStyle = (id: string): string => `<w:pStyle w:val="${id}"/>`;

function levels(ps: OutlinedParagraph[]): (number | null)[] {
  return ps.map((x) => x.outlineLevel);
}

function strip(ps: Paragraph[]): Paragraph[] {
  return ps.map(({ id, text, isEmpty }) => ({ id, text, isEmpty }));
}

/** 두 함수가 같은 결과를 내거나, 같은 메시지로 실패하는지 확인 */
async function expectSameAsParagraphs(buf: ArrayBuffer, label: string): Promise<void> {
  let base: Paragraph[] | null = null;
  let baseError: string | null = null;
  try {
    base = await splitDocxParagraphs(buf);
  } catch (e) {
    baseError = e instanceof Error ? e.message : String(e);
  }
  if (baseError !== null) {
    await expect(splitDocxOutline(buf), label).rejects.toThrow(baseError);
    return;
  }
  const outlined = await splitDocxOutline(buf);
  expect(strip(outlined), label).toEqual(base);
}

/** 표·중첩 표·콘텐츠 컨트롤·글상자(Choice/Fallback)·변경 추적·탭/줄바꿈·빈 문단·제목 스타일이 섞인 문서 */
const MIXED_BODY =
  pp("문서 제목", pStyle("Title")) +
  p("") +
  pp("1장 심장", pStyle("H1")) +
  tbl(
    tr(
      tc(pp("셀 제목", pStyle("H2")), tbl(tr(tc(p("중첩 셀"), p(""))))),
      tc(p("옆 셀")),
    ),
  ) +
  "<w:sdt><w:sdtPr/><w:sdtContent>" + p("컨트롤 안") + "</w:sdtContent></w:sdt>" +
  "<w:p><w:r><w:t>글상자 앞</w:t></w:r>" +
  alternateTextboxRun(pp("글상자 제목", pStyle("H2")), p(""), p("글상자 본문")) +
  "<w:r><w:t>글상자 뒤</w:t></w:r></w:p>" +
  "<w:p><w:ins><w:r><w:t>삽입</w:t></w:r></w:ins><w:del><w:r><w:delText>삭제</w:delText></w:r></w:del><w:r><w:t>유지</w:t></w:r></w:p>" +
  "<w:p><w:pPr>" + pStyle("H1") + "</w:pPr><w:moveFrom><w:r><w:t>옮기기 전</w:t></w:r></w:moveFrom></w:p>" +
  "<w:p><w:moveTo><w:r><w:t>옮긴 뒤</w:t></w:r></w:moveTo></w:p>" +
  "<w:p><w:r><w:t>탭</w:t><w:tab/><w:t>뒤</w:t><w:br/><w:t>다음 줄</w:t></w:r></w:p>" +
  "<w:p><w:r><w:t>본문 안 글상자</w:t></w:r>" + textboxRun(pp("안쪽 제목", lvl("2"))) + "</w:p>" +
  pp("2장 혈관", pStyle("H1"));

const MIXED_STYLES = stylesXml(
  style("Normal", { isDefault: true }),
  style("Title", { basedOn: "Normal", outline: "0" }),
  style("H1", { name: "heading 1", basedOn: "Normal", outline: "1" }),
  style("H2", { name: "heading 2", basedOn: "H1", outline: "2" }),
);

describe("R-P-40 제목 수준 export", () => {
  it("splitDocxOutline·splitTextOutline을 export하고 OutlinedParagraph 형태를 반환한다", async () => {
    expect(typeof splitDocxOutline).toBe("function");
    expect(typeof splitTextOutline).toBe("function");

    const docxResult = splitDocxOutline(makeDocx(p("가")));
    expect(docxResult).toBeInstanceOf(Promise);
    const fromDocx: OutlinedParagraph[] = await docxResult;
    const fromText: OutlinedParagraph[] = splitTextOutline("가");

    for (const para of [...fromDocx, ...fromText]) {
      expect(Object.keys(para).sort()).toEqual(["id", "inTable", "isEmpty", "outlineLevel", "text"]);
    }
  });

  it("기존 splitDocxParagraphs 결과에는 outlineLevel이 생기지 않는다", async () => {
    const result = await splitDocxParagraphs(makeStyledDocx(pp("제목", lvl("0")), null));
    expect(Object.keys(result[0]).sort()).toEqual(["id", "isEmpty", "text"]);
  });
});

describe("R-P-41 splitDocxParagraphs와 id·text·isEmpty가 항상 같음", () => {
  it("표·중첩 표·sdt·글상자(Choice/Fallback)·변경 추적·탭/줄바꿈·제목 스타일이 섞인 문서", async () => {
    const buf = makeStyledDocx(MIXED_BODY, MIXED_STYLES);
    const base = await splitDocxParagraphs(buf);
    const outlined = await splitDocxOutline(buf);
    expect(strip(outlined)).toEqual(base);
    // 고정값도 함께 확인: 문단 수와 몇몇 문단의 수준
    expect(outlined.length).toBe(base.length);
    const byText = (t: string) => outlined.find((x) => x.text === t);
    expect(byText("문서 제목")?.outlineLevel).toBe(0);
    expect(byText("1장 심장")?.outlineLevel).toBe(1);
    expect(byText("셀 제목")?.outlineLevel).toBe(2);
    expect(byText("글상자 제목")?.outlineLevel).toBe(2);
    expect(byText("안쪽 제목")?.outlineLevel).toBe(2);
    expect(byText("옆 셀")?.outlineLevel).toBeNull();
  });

  it("styles.xml이 없을 때도 같다", async () => {
    await expectSameAsParagraphs(makeStyledDocx(MIXED_BODY, null), "styles 없음");
  });

  it("오류 입력(R-P-20~22)에서 같은 메시지로 실패한다", async () => {
    const inputs: [string, ArrayBuffer][] = [
      ["텍스트 바이트", toArrayBuffer(strToU8("docx 아님"))],
      ["빈 버퍼", new ArrayBuffer(0)],
      ["깨진 zip", toArrayBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02]))],
      ["document.xml 없음", makeZip({ "[Content_Types].xml": CONTENT_TYPES, "word/styles.xml": MIXED_STYLES })],
      ["XML 아님", makeZip({ "word/document.xml": "XML 아님", "word/styles.xml": MIXED_STYLES })],
      ["body 없음", makeZip({ "word/document.xml": `<w:document ${NS}></w:document>` })],
    ];
    for (const [label, buf] of inputs) {
      await expect(splitDocxParagraphs(buf), label).rejects.toThrow();
      await expectSameAsParagraphs(buf, label);
    }
  });

  // 이 파일의 앞선 테스트들이 makeZip으로 만든 docx 입력 전부를 다시 넣어 본다.
  // (파일 안 테스트는 순서대로 실행되므로, 이 테스트가 마지막 쪽에 있어야 한다)
  it("기존 테스트의 docx 입력 전부에서 같다", async () => {
    const snapshot = recordedDocx.slice();
    for (const { name, buf } of snapshot) {
      await expectSameAsParagraphs(buf, name);
    }
  });
});

describe("R-P-42 word/document.xml과 word/styles.xml만 읽음", () => {
  it("stylesWithEffects.xml의 값은 쓰지 않는다", async () => {
    const buf = makeStyledDocx(pp("제목", pStyle("H")), stylesXml(style("H", { outline: "1" })), {
      "word/stylesWithEffects.xml": stylesXml(style("H", { outline: "4" })),
    });
    expect(levels(await splitDocxOutline(buf))).toEqual([1]);
  });

  it("styles.xml이 없고 stylesWithEffects.xml만 있으면 스타일 값은 null", async () => {
    const buf = makeStyledDocx(pp("제목", pStyle("H")), null, {
      "word/stylesWithEffects.xml": stylesXml(style("H", { outline: "4" })),
    });
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });
});

describe("R-P-43 제목 수준 찾는 순서", () => {
  it("① 문단에 직접 준 outlineLvl", async () => {
    const buf = makeStyledDocx(pp("가", lvl("3")) + p("나"), stylesXml(style("N", { isDefault: true })));
    expect(levels(await splitDocxOutline(buf))).toEqual([3, null]);
  });

  it("② pStyle이 가리키는 스타일의 outlineLvl", async () => {
    const buf = makeStyledDocx(pp("가", pStyle("H")), stylesXml(style("H", { outline: "1" })));
    expect(levels(await splitDocxOutline(buf))).toEqual([1]);
  });

  it("③ basedOn을 두 단계 따라 올라간다", async () => {
    const styles = stylesXml(
      style("C", { basedOn: "B" }),
      style("B", { basedOn: "A" }),
      style("A", { outline: "2" }),
    );
    const buf = makeStyledDocx(pp("가", pStyle("C")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([2]);
  });

  it("가까운 스타일 값이 부모 스타일 값보다 우선한다", async () => {
    const styles = stylesXml(style("B", { basedOn: "A", outline: "4" }), style("A", { outline: "0" }));
    const buf = makeStyledDocx(pp("가", pStyle("B")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([4]);
  });

  it("④ pStyle이 없으면 기본 문단 스타일(상속 포함)", async () => {
    const styles = stylesXml(
      style("Base", { outline: "5" }),
      style("Normal", { isDefault: true, basedOn: "Base" }),
    );
    const buf = makeStyledDocx(p("가"), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([5]);
  });

  it("④ pStyle이 가리키는 스타일이 없으면 기본 문단 스타일", async () => {
    const styles = stylesXml(style("Normal", { isDefault: true, outline: "6" }));
    const buf = makeStyledDocx(pp("가", pStyle("없는스타일")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([6]);
  });

  it("기본 스타일은 w:type=paragraph인 것만 본다", async () => {
    const styles = stylesXml(
      style("CharDefault", { type: "character", isDefault: true, outline: "0" }),
      style("Normal", { isDefault: true }),
    );
    const buf = makeStyledDocx(p("가"), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it("pStyle은 문단 스타일만 찾는다 (같은 styleId의 문자 스타일 무시)", async () => {
    const styles = stylesXml(style("X", { type: "character", outline: "0" }));
    const buf = makeStyledDocx(pp("가", pStyle("X")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it("직접 값이 스타일 값보다 우선한다", async () => {
    const buf = makeStyledDocx(pp("가", pStyle("H") + lvl("3")), stylesXml(style("H", { outline: "1" })));
    expect(levels(await splitDocxOutline(buf))).toEqual([3]);
  });

  it("w:pPrChange 안의 변경 전 서식은 보지 않는다", async () => {
    const pPr =
      pStyle("Body") +
      `<w:pPrChange w:id="1" w:author="a"><w:pPr>${pStyle("H")}${lvl("0")}</w:pPr></w:pPrChange>`;
    const styles = stylesXml(style("Body"), style("H", { outline: "0" }));
    const buf = makeStyledDocx(pp("가", pPr), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it("스타일의 w:rPr 등 pPr 밖에 있는 outlineLvl은 보지 않는다", async () => {
    const styles = stylesXml(
      `<w:style w:type="paragraph" w:styleId="H"><w:name w:val="H"/><w:rPr>${lvl("0")}</w:rPr></w:style>`,
    );
    const buf = makeStyledDocx(pp("가", pStyle("H")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });
});

describe("R-P-44 값의 의미", () => {
  it("0과 8은 그대로, 9는 null", async () => {
    const buf = makeStyledDocx(pp("a", lvl("0")) + pp("b", lvl("8")) + pp("c", lvl("9")), null);
    expect(levels(await splitDocxOutline(buf))).toEqual([0, 8, null]);
  });

  it("직접 9를 주면 스타일이 0이어도 본문(null)", async () => {
    const buf = makeStyledDocx(pp("가", pStyle("H") + lvl("9")), stylesXml(style("H", { outline: "0" })));
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it("스타일에서 9를 찾으면 부모로 올라가지 않는다", async () => {
    const styles = stylesXml(style("B", { basedOn: "A", outline: "9" }), style("A", { outline: "0" }));
    const buf = makeStyledDocx(pp("가", pStyle("B")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });
});

describe("R-P-45 잘못된 값은 없는 것으로 보고 다음 단계로", () => {
  for (const bad of ["", "10", "-1", "1.5", "a"]) {
    it(`직접 값 ${bad === "" ? "(val 없음)" : `"${bad}"`} → 스타일 값 1을 쓴다`, async () => {
      const direct = bad === "" ? "<w:outlineLvl/>" : lvl(bad);
      const buf = makeStyledDocx(pp("가", pStyle("H") + direct), stylesXml(style("H", { outline: "1" })));
      expect(levels(await splitDocxOutline(buf))).toEqual([1]);
    });
  }

  it('스타일의 잘못된 값("x")도 건너뛰고 부모 값을 쓴다', async () => {
    const styles = stylesXml(style("B", { basedOn: "A", outline: "x" }), style("A", { outline: "2" }));
    const buf = makeStyledDocx(pp("가", pStyle("B")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([2]);
  });
});

describe("R-P-46 basedOn 순환·끊김", () => {
  it("값 없는 A→B→A 순환 → 오류 없이 null", async () => {
    const styles = stylesXml(style("A", { basedOn: "B" }), style("B", { basedOn: "A" }));
    const buf = makeStyledDocx(pp("가", pStyle("A")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it("B에 값 1이 있는 A→B→A 순환 → 1", async () => {
    const styles = stylesXml(style("A", { basedOn: "B" }), style("B", { basedOn: "A", outline: "1" }));
    const buf = makeStyledDocx(pp("가", pStyle("A")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([1]);
  });

  it("자기 자신을 basedOn으로 가리켜도 오류 없이 null", async () => {
    const buf = makeStyledDocx(pp("가", pStyle("A")), stylesXml(style("A", { basedOn: "A" })));
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it("없는 스타일을 basedOn으로 가리키면 null", async () => {
    const buf = makeStyledDocx(pp("가", pStyle("A")), stylesXml(style("A", { basedOn: "없음" })));
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });
});

describe("R-P-47 스타일 이름·styleId로 판단하지 않음", () => {
  it('이름 "heading 1", styleId "Heading1"이어도 outlineLvl이 없으면 null', async () => {
    const styles = stylesXml(style("Heading1", { name: "heading 1" }));
    const buf = makeStyledDocx(pp("가", pStyle("Heading1")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });

  it('한글 Word처럼 styleId가 "1", 이름이 "본문"이어도 outlineLvl 0이면 0', async () => {
    const styles = stylesXml(style("1", { name: "본문", outline: "0" }));
    const buf = makeStyledDocx(pp("가", pStyle("1")), styles);
    expect(levels(await splitDocxOutline(buf))).toEqual([0]);
  });
});

describe("R-P-48 styles.xml 없음·깨짐은 오류가 아님", () => {
  const body = pp("직접", lvl("2")) + pp("스타일", pStyle("H"));

  it("styles.xml 없음 → 직접 값만", async () => {
    expect(levels(await splitDocxOutline(makeStyledDocx(body, null)))).toEqual([2, null]);
  });

  it("깨진 XML → 직접 값만", async () => {
    const broken = `<w:styles ${W_ATTR}><w:style w:styleId="H"><w:pPr>`;
    expect(levels(await splitDocxOutline(makeStyledDocx(body, broken)))).toEqual([2, null]);
  });

  it("XML이 아닌 내용 → 직접 값만", async () => {
    expect(levels(await splitDocxOutline(makeStyledDocx(body, "스타일 아님")))).toEqual([2, null]);
  });

  it("루트가 w:styles가 아님 → 직접 값만", async () => {
    const wrongRoot = `<w:document ${W_ATTR}>${style("H", { outline: "0" })}</w:document>`;
    expect(levels(await splitDocxOutline(makeStyledDocx(body, wrongRoot)))).toEqual([2, null]);
  });
});

describe("R-P-49 표·글상자 안 문단, numPr", () => {
  it("표 셀·글상자 안 제목 스타일 문단도 값이 있다", async () => {
    const styles = stylesXml(style("H", { outline: "1" }));
    const body =
      tbl(tr(tc(pp("셀 제목", pStyle("H"))))) +
      "<w:p><w:r><w:t>앞</w:t></w:r>" + textboxRun(pp("상자 제목", pStyle("H"))) + "</w:p>";
    const result = await splitDocxOutline(makeStyledDocx(body, styles));
    expect(result.map((x) => [x.text, x.outlineLevel])).toEqual([
      ["셀 제목", 1],
      ["앞", null],
      ["상자 제목", 1],
    ]);
  });

  it("번호 매기기(numPr)만 있는 문단은 null", async () => {
    const numPr = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const buf = makeStyledDocx(pp("1. 목록", numPr), stylesXml(style("N", { isDefault: true })));
    expect(levels(await splitDocxOutline(buf))).toEqual([null]);
  });
});

describe("R-P-50 splitTextOutline", () => {
  it("splitTextParagraphs 결과에 outlineLevel: null과 inTable: false만 더한다", () => {
    const input = "\r\n제1장 심장\r\n\r\n1. 구조\n본문\n\n\n  2. 기능  \n";
    const base = splitTextParagraphs(input);
    const outlined = splitTextOutline(input);
    expect(outlined).toEqual(base.map((x) => ({ ...x, outlineLevel: null, inTable: false })));
  });

  it("빈 입력은 빈 배열", () => {
    expect(splitTextOutline(" \n\n ")).toEqual([]);
  });
});

describe("R-P-51 같은 입력이면 같은 결과", () => {
  it("docx: 두 번 호출 결과가 완전히 같다", async () => {
    const buf = makeStyledDocx(MIXED_BODY, MIXED_STYLES);
    const first = await splitDocxOutline(buf);
    const second = await splitDocxOutline(buf);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("txt: 두 번 호출 결과가 완전히 같다", () => {
    const input = "가\n\n나";
    expect(JSON.stringify(splitTextOutline(input))).toBe(JSON.stringify(splitTextOutline(input)));
  });
});

describe("R-P-52 inTable: 조상에 표 셀(w:tc)이 있는지", () => {
  const inTableOf = (ps: OutlinedParagraph[]): [string, boolean][] => ps.map((x) => [x.text, x.inTable]);

  it("혼합 문서: 표 셀·중첩 표 셀(빈 문단 포함)·옆 셀만 true", async () => {
    const outlined = await splitDocxOutline(makeStyledDocx(MIXED_BODY, MIXED_STYLES));
    expect(outlined.filter((x) => x.inTable).map((x) => x.text)).toEqual(["셀 제목", "중첩 셀", "", "옆 셀"]);
    const byText = (t: string) => outlined.find((x) => x.text === t);
    for (const t of ["문서 제목", "1장 심장", "컨트롤 안", "글상자 앞글상자 뒤", "글상자 제목", "글상자 본문", "본문 안 글상자", "안쪽 제목", "2장 혈관"]) {
      expect(byText(t)?.inTable, t).toBe(false);
    }
  });

  it("표 셀 안 글상자 문단·콘텐츠 컨트롤 문단과 글상자를 품은 셀 문단은 true", async () => {
    const body =
      tbl(
        tr(
          tc(
            "<w:p><w:r><w:t>상자 품은 셀</w:t></w:r>" + textboxRun(p("셀 속 상자")) + "</w:p>",
            "<w:sdt><w:sdtPr/><w:sdtContent>" + p("셀 속 컨트롤") + "</w:sdtContent></w:sdt>",
          ),
        ),
      ) + p("표 뒤");
    expect(inTableOf(await splitDocxOutline(makeDocx(body)))).toEqual([
      ["상자 품은 셀", true],
      ["셀 속 상자", true],
      ["셀 속 컨트롤", true],
      ["표 뒤", false],
    ]);
  });

  it("글상자 안 표의 셀 문단은 true, 그 글상자를 품은 표 밖 문단은 false", async () => {
    const body =
      "<w:p><w:r><w:t>상자 품은 문단</w:t></w:r>" + textboxRun(tbl(tr(tc(p("상자 속 표 셀"))))) + "</w:p>" + p("뒤");
    expect(inTableOf(await splitDocxOutline(makeDocx(body)))).toEqual([
      ["상자 품은 문단", false],
      ["상자 속 표 셀", true],
      ["뒤", false],
    ]);
  });

  it("mc:Fallback 안의 표 문단은 세지 않는다 (R-P-18)", async () => {
    const body =
      '<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps">' +
      "<w:drawing><wp:anchor><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>" +
      p("선택") +
      "</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>" +
      "</mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>" +
      tbl(tr(tc(p("대체 셀")))) +
      "</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>";
    expect(inTableOf(await splitDocxOutline(makeDocx(body)))).toEqual([
      ["", false],
      ["선택", false],
    ]);
  });

  it("표 셀 안 제목 스타일 문단은 outlineLevel과 inTable: true를 함께 가진다", async () => {
    const styles = stylesXml(style("H", { outline: "1" }));
    const result = await splitDocxOutline(makeStyledDocx(tbl(tr(tc(pp("셀 제목", pStyle("H"))))), styles));
    expect(result.map((x) => [x.text, x.outlineLevel, x.inTable])).toEqual([["셀 제목", 1, true]]);
  });

  it("splitDocxParagraphs 결과에는 inTable이 생기지 않는다", async () => {
    const result = await splitDocxParagraphs(makeDocx(tbl(tr(tc(p("셀"))))));
    expect(Object.keys(result[0]).sort()).toEqual(["id", "isEmpty", "text"]);
  });
});

// ---------------------------------------------------------------------------
// 4.6 문단과 XML 요소 함께 돌려주기 (splitDocxParagraphElements)
// ---------------------------------------------------------------------------

const W_MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W_STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const MC_URI = "http://schemas.openxmlformats.org/markup-compatibility/2006";

/** docx에서 document.xml을 꺼내 @xmldom/xmldom으로 파싱 (lib/export가 하는 것과 같은 방식) */
function docOf(buf: ArrayBuffer): Document {
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === "word/document.xml" });
  return new DOMParser().parseFromString(strFromU8(files["word/document.xml"]), "text/xml") as unknown as Document;
}

/** 명세 R-P-62의 기준 목록: w:body 안 w:p를 문서 순서로, mc:Fallback 안은 뺌 (구현과 따로 만든 것) */
function expectedParagraphNodes(doc: Document): XmlNode[] {
  const isWNs = (n: XmlNode) => n.namespaceURI === W_MAIN || n.namespaceURI === W_STRICT;
  let body: XmlNode | null = null;
  for (let c = doc.documentElement?.firstChild ?? null; c; c = c.nextSibling) {
    if (c.nodeType === 1 && c.localName === "body" && isWNs(c)) body = c;
  }
  const out: XmlNode[] = [];
  const walk = (n: XmlNode) => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      if (c.localName === "Fallback" && c.namespaceURI === MC_URI) continue;
      if (c.localName === "p" && isWNs(c)) out.push(c);
      walk(c);
    }
  };
  if (body) walk(body);
  return out;
}

const serialize = (doc: Document): string => new XMLSerializer().serializeToString(doc as unknown as XmlNode);

describe("R-P-60 splitDocxParagraphElements export", () => {
  it("동기 함수이고 원소 키는 element·id·isEmpty·text", () => {
    expect(typeof splitDocxParagraphElements).toBe("function");
    const result = splitDocxParagraphElements(docOf(makeDocx(p("가") + p(""))));
    expect(result).not.toBeInstanceOf(Promise);
    expect(Array.isArray(result)).toBe(true);
    for (const x of result) expect(Object.keys(x).sort()).toEqual(["element", "id", "isEmpty", "text"]);
  });
});

describe("R-P-61 splitDocxParagraphs와 id·text·isEmpty가 같음", () => {
  it("혼합 문서(R-P-41)", async () => {
    const buf = makeStyledDocx(MIXED_BODY, MIXED_STYLES);
    expect(strip(splitDocxParagraphElements(docOf(buf)))).toEqual(await splitDocxParagraphs(buf));
  });

  it("Strict 네임스페이스 문서", async () => {
    const xml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document xmlns:w="${W_STRICT}"><w:body>` +
      "<w:p><w:r><w:t>엄격</w:t></w:r></w:p><w:p/>" +
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>셀</w:t></w:r></w:p></w:tc></w:tr></w:tbl>" +
      "</w:body></w:document>";
    const buf = makeZip({ "[Content_Types].xml": CONTENT_TYPES, "word/document.xml": xml });
    const base = await splitDocxParagraphs(buf);
    expect(texts(base)).toEqual(["엄격", "", "셀"]);
    expect(strip(splitDocxParagraphElements(docOf(buf)))).toEqual(base);
  });

  // 이 파일의 앞선 테스트들이 만든 docx 입력 중 splitDocxParagraphs가 성공하는 것 전부
  it("기존 테스트의 docx 입력 전부에서 같다", async () => {
    const snapshot = recordedDocx.slice();
    let checked = 0;
    for (const { name, buf } of snapshot) {
      let base: Paragraph[];
      try {
        base = await splitDocxParagraphs(buf);
      } catch {
        continue; // 오류 입력은 R-P-64에서 따로 본다
      }
      expect(strip(splitDocxParagraphElements(docOf(buf))), name).toEqual(base);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe("R-P-62 element는 받은 doc 안의 실제 w:p 노드", () => {
  it("ownerDocument가 같고, 따로 모은 w:p 목록과 같은 노드다", () => {
    const doc = docOf(makeStyledDocx(MIXED_BODY, MIXED_STYLES));
    const result = splitDocxParagraphElements(doc);
    const expected = expectedParagraphNodes(doc);
    expect(result.length).toBe(expected.length);
    result.forEach((x, i) => {
      expect(x.element.ownerDocument).toBe(doc);
      expect(x.element.localName).toBe("p");
      expect(x.element).toBe(expected[i]);
    });
  });

  it("글상자를 품은 바깥 문단이 글상자 안 문단보다 앞이고, 안쪽 element는 바깥 element 안에 있다", () => {
    const doc = docOf(makeDocx("<w:p><w:r><w:t>바깥</w:t></w:r>" + textboxRun(p("안쪽")) + "</w:p>"));
    const [outer, inner] = splitDocxParagraphElements(doc);
    expect([outer.text, inner.text]).toEqual(["바깥", "안쪽"]);
    let n: XmlNode | null = inner.element.parentNode;
    while (n && n !== outer.element) n = n.parentNode;
    expect(n).toBe(outer.element);
  });
});

describe("R-P-63 doc을 바꾸지 않음", () => {
  it("호출 전후 직렬화 결과가 같다", () => {
    const doc = docOf(makeStyledDocx(MIXED_BODY, MIXED_STYLES));
    const before = serialize(doc);
    splitDocxParagraphElements(doc);
    expect(serialize(doc)).toBe(before);
  });

  it("받은 element에 글자 없는 메모 표시를 넣은 뒤 다시 불러도 id·text·isEmpty가 같다", () => {
    const doc = docOf(makeStyledDocx(MIXED_BODY, MIXED_STYLES));
    const first = splitDocxParagraphElements(doc);
    for (const x of first) {
      const start = doc.createElementNS(W_MAIN, "w:commentRangeStart");
      start.setAttributeNS(W_MAIN, "w:id", "0");
      const run = doc.createElementNS(W_MAIN, "w:r");
      const ref = doc.createElementNS(W_MAIN, "w:commentReference");
      ref.setAttributeNS(W_MAIN, "w:id", "0");
      run.appendChild(ref);
      (x.element as Element).insertBefore(start, x.element.firstChild);
      (x.element as Element).appendChild(run);
    }
    expect(strip(splitDocxParagraphElements(doc))).toEqual(strip(first));
  });
});

describe("R-P-64 루트·w:body 오류", () => {
  const parse = (xml: string): Document => new DOMParser().parseFromString(xml, "text/xml") as unknown as Document;

  it("루트가 w:document가 아니면 document.xml이 든 메시지로 실패", () => {
    expect(() => splitDocxParagraphElements(parse(`<w:styles xmlns:w="${W_MAIN}"/>`))).toThrow(/document\.xml/);
  });

  it("w:body가 없으면 document.xml이 든 메시지로 실패", () => {
    expect(() => splitDocxParagraphElements(parse(`<w:document xmlns:w="${W_MAIN}"></w:document>`))).toThrow(
      /document\.xml/,
    );
  });
});
