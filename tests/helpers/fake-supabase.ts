// 저장 API 테스트용 가짜 Supabase (메모리). 네트워크 호출 없음.
// supabase-js에서 route가 쓰는 부분만 흉내 낸다: from().select/eq/in/maybeSingle, insert, upsert, update, delete.
//
// 실제 DB 규칙 흉내 (supabase/migrations/20261210000000_checks_quota.sql):
//   * RLS: 읽기·수정·삭제는 user_id = 로그인 사용자 행만. 넣기는 user_id가 로그인 사용자여야 한다.
//   * FK (check_id, user_id) → checks(id, user_id): 남의 검사에 issues·ratings·feedback 행을 붙일 수 없다.
//   * unique: issues(check_id, issue_id), ratings(user_id, check_id, issue_id).
//   * check: issues.source_quote·target_text는 char_length(코드 포인트) 200 이하.

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string; code?: string } | null };

export interface FakeTables {
  checks: Row[];
  issues: Row[];
  ratings: Row[];
  feedback: Row[];
}

const UNIQUE: Partial<Record<keyof FakeTables, string[]>> = {
  issues: ["check_id", "issue_id"],
  ratings: ["user_id", "check_id", "issue_id"],
};

const cpLength = (s: unknown) => (typeof s === "string" ? [...s].length : 0);

export class FakeSupabase {
  tables: FakeTables = { checks: [], issues: [], ratings: [], feedback: [] };
  /** 실패를 흉내 낼 표·동작 (예: "issues:upsert") */
  failOn = new Set<string>();
  calls: string[] = [];

  constructor(public uid: string) {}

  from(table: keyof FakeTables) {
    return new Query(this, table);
  }

  /** RLS + FK + check 제약. 통과하면 null, 아니면 오류 */
  violates(table: keyof FakeTables, row: Row): Result["error"] {
    if (row.user_id !== this.uid) return { message: "new row violates row-level security policy", code: "42501" };
    if (table !== "checks" && row.check_id != null) {
      const ok = this.tables.checks.some((c) => c.id === row.check_id && c.user_id === row.user_id);
      if (!ok) return { message: "violates foreign key constraint", code: "23503" };
    }
    if (table === "issues" && (cpLength(row.source_quote) > 200 || cpLength(row.target_text) > 200)) {
      return { message: "violates check constraint", code: "23514" };
    }
    return null;
  }
}

type Filter = (r: Row) => boolean;

class Query implements PromiseLike<Result> {
  private filters: Filter[] = [];
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private payload: Row[] = [];
  private patch: Row = {};
  private onConflict: string[] = [];
  private single = false;

  constructor(
    private db: FakeSupabase,
    private table: keyof FakeTables,
  ) {}

  /** 고를 칸은 무시하고 행 전체를 돌려준다 */
  select() {
    return this;
  }
  eq(col: string, value: unknown) {
    this.filters.push((r) => r[col] === value);
    return this;
  }
  in(col: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[col]));
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[], opts: { onConflict: string }) {
    this.op = "upsert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.onConflict = opts.onConflict.split(",");
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, bad);
  }

  private visible(): Row[] {
    // RLS: 본인 행만 보인다
    return this.db.tables[this.table].filter((r) => r.user_id === this.db.uid && this.filters.every((f) => f(r)));
  }

  private run(): Result {
    this.db.calls.push(`${this.table}:${this.op}`);
    if (this.db.failOn.has(`${this.table}:${this.op}`)) return { data: null, error: { message: "fake failure" } };
    const rows = this.db.tables[this.table];

    switch (this.op) {
      case "select": {
        const found = this.visible().map((r) => ({ ...r }));
        return { data: this.single ? (found[0] ?? null) : found, error: null };
      }
      case "insert": {
        for (const r of this.payload) {
          const err = this.db.violates(this.table, r);
          if (err) return { data: null, error: err };
        }
        rows.push(...this.payload.map((r) => ({ ...r })));
        return { data: null, error: null };
      }
      case "upsert": {
        // 한 문장 안에서 같은 키가 두 번 나오면 Postgres는 오류를 낸다
        const keyOf = (r: Row) => this.onConflict.map((c) => String(r[c])).join("\u0000");
        const keys = this.payload.map(keyOf);
        if (new Set(keys).size !== keys.length) {
          return { data: null, error: { message: "ON CONFLICT DO UPDATE command cannot affect row a second time" } };
        }
        const unique = UNIQUE[this.table];
        if (!unique || unique.join() !== this.onConflict.join()) {
          return { data: null, error: { message: "there is no unique or exclusion constraint matching the ON CONFLICT specification" } };
        }
        for (const r of this.payload) {
          const err = this.db.violates(this.table, r);
          if (err) return { data: null, error: err };
          const i = rows.findIndex((x) => keyOf(x) === keyOf(r));
          if (i >= 0) {
            if (rows[i].user_id !== this.db.uid) return { data: null, error: { message: "row-level security", code: "42501" } };
            rows[i] = { ...rows[i], ...r };
          } else {
            rows.push({ ...r });
          }
        }
        return { data: null, error: null };
      }
      case "update": {
        for (const r of this.visible()) Object.assign(r, this.patch);
        return { data: null, error: null };
      }
      case "delete": {
        const gone = new Set(this.visible());
        this.db.tables[this.table] = rows.filter((r) => !gone.has(r));
        return { data: null, error: null };
      }
    }
  }
}
