// C(이유경)의 검증된 방식을 참고해 새로 작성, C 리뷰 필요
//
// 아이폰 Safari에는 ReadableStream의 비동기 반복(for await … of stream)이 없어서
// pdf.js 글자 읽기가 "undefined is not a function (near '...t of e...')"로 멈춘다.
// 없을 때만 values()와 [Symbol.asyncIterator]를 채워 넣는다. 이미 있으면 건드리지 않는다.
// 브라우저 로더와 워커 진입 파일에서 pdf.js보다 먼저 import해야 한다. 명세: docs/specs/extract-pages.md 4.9절

type ReaderLike = {
  read(): Promise<IteratorResult<unknown>>;
  releaseLock(): void;
  cancel(reason?: unknown): Promise<void>;
};
type StreamLike = { getReader(): ReaderLike };

/** R-E-82·83: 채웠으면 true, 이미 있으면 false */
export function installStreamAsyncIterator(proto: object): boolean {
  const target = proto as Record<PropertyKey, unknown>;
  if (target[Symbol.asyncIterator] !== undefined) return false;

  function values(this: StreamLike, { preventCancel = false }: { preventCancel?: boolean } = {}) {
    const reader = this.getReader();
    const iterator = {
      async next(): Promise<IteratorResult<unknown>> {
        try {
          const r = await reader.read();
          if (r.done) reader.releaseLock();
          return r;
        } catch (e) {
          reader.releaseLock();
          throw e;
        }
      },
      async return(value?: unknown): Promise<IteratorResult<unknown>> {
        if (!preventCancel) {
          const cancelled = reader.cancel(value);
          reader.releaseLock();
          await cancelled;
        } else {
          reader.releaseLock();
        }
        return { done: true, value };
      },
      [Symbol.asyncIterator]() {
        return iterator;
      },
    };
    return iterator;
  }

  Object.defineProperty(proto, "values", { value: values, writable: true, configurable: true });
  Object.defineProperty(proto, Symbol.asyncIterator, { value: values, writable: true, configurable: true });
  return true;
}

if (typeof ReadableStream !== "undefined") {
  installStreamAsyncIterator(ReadableStream.prototype);
}
