/**
 * A small in-memory stand-in for the Supabase query builder, for server code that reads and writes
 * through the service client. Supports the filters the email and reset code uses.
 */
type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

export function fakeTables(initial: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(Object.entries(initial).map(([name, rows]) => [name, rows.map(row => ({ ...row }))]));
  const table = (name: string) => (tables[name] ??= []);
  const failures = new Set<string>();

  function from(name: string) {
    const filters: Filter[] = [];
    let action: "select" | "update" | "insert" | "delete" = "select";
    let values: Row | Row[] = {};
    let head = false; let limit = Infinity; let returning = false; let single: "maybe" | "one" | null = null;
    const builder: Record<string, unknown> = {
      select(_fields?: string, options?: { head?: boolean }) { if (action === "select") head = !!options?.head; else returning = true; return builder; },
      update(next: Row) { action = "update"; values = next; return builder; },
      insert(next: Row | Row[]) { action = "insert"; values = next; return builder; },
      delete() { action = "delete"; return builder; },
      eq(key: string, value: unknown) { filters.push(row => row[key] === value); return builder; },
      is(key: string, value: unknown) { filters.push(row => (row[key] ?? null) === value); return builder; },
      // PostgREST "or" with "column.is.null" and "column.eq.value" terms only.
      or(terms: string) {
        const tests = terms.split(",").map(term => {
          const [key, operator, ...rest] = term.split("."); const value = rest.join(".");
          if (operator === "is" && value === "null") return (row: Row) => (row[key] ?? null) === null;
          if (operator === "eq") return (row: Row) => String(row[key]) === value;
          throw new Error(`fake or() does not support ${term}`);
        });
        filters.push(row => tests.some(test => test(row))); return builder;
      },
      in(key: string, list: unknown[]) { filters.push(row => list.includes(row[key])); return builder; },
      gt(key: string, value: string) { filters.push(row => String(row[key]) > value); return builder; },
      gte(key: string, value: string) { filters.push(row => String(row[key]) >= value); return builder; },
      lt(key: string, value: string) { filters.push(row => String(row[key]) < value); return builder; },
      ilike(key: string, pattern: string) { const plain = pattern.replace(/\\(.)/g, "$1").toLowerCase(); filters.push(row => String(row[key] ?? "").toLowerCase() === plain); return builder; },
      limit(count: number) { limit = count; return builder; },
      maybeSingle() { single = "maybe"; return builder; },
      single() { single = "one"; return builder; },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve().then(run).then(resolve, reject);
      },
    };
    function run() {
      if (failures.has(name)) return { data: null, error: { message: "failed", code: "XX000" }, count: null };
      const rows = table(name);
      const matches = () => rows.filter(row => filters.every(filter => filter(row)));
      let data: Row[] = [];
      if (action === "insert") {
        const added = (Array.isArray(values) ? values : [values]).map(row => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }));
        rows.push(...added); data = added;
      } else if (action === "update") {
        data = matches(); data.forEach(row => Object.assign(row, values));
        if (!returning) data = [];
      } else if (action === "delete") {
        const removed = new Set(matches()); tables[name] = rows.filter(row => !removed.has(row));
      } else data = matches().slice(0, limit);
      if (head) return { data: null, error: null, count: data.length };
      if (single) {
        if (data.length > 1 || (single === "one" && !data.length)) return { data: null, error: { message: "not one row", code: "PGRST116" }, count: null };
        return { data: data[0] ? { ...data[0] } : null, error: null, count: null };
      }
      return { data: data.map(row => ({ ...row })), error: null, count: data.length };
    }
    return builder;
  }
  /** The email and reset database functions, with the same rules as the SQL (single-threaded here). */
  async function rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string; code: string } | null }> {
    if (failures.has(name)) return { data: null, error: { message: "failed", code: "XX000" } };
    const now = new Date().toISOString();
    if (name === "reserve_email") {
      const today = table("email_log").filter(row => ["sending", "sent"].includes(String(row.status)) && String(row.created_at) >= String(args.p_day_start));
      const isPassword = (kind: unknown) => ["password_reset", "password_changed"].includes(String(kind));
      const passwords = today.filter(row => isPassword(row.kind)).length;
      const scopePasswords = today.filter(row => isPassword(row.kind) && (row.business_id ?? null) === (args.p_business_id ?? null)).length;
      const base = { id: crypto.randomUUID(), created_at: now, kind: args.p_kind, business_id: args.p_business_id, recipient_hash: args.p_recipient_hash, provider: args.p_provider };
      const full = today.length >= Number(args.p_daily_cap)
        || (isPassword(args.p_kind) && (passwords >= Number(args.p_password_cap) || scopePasswords >= Number(args.p_scope_password_cap)))
        || (!isPassword(args.p_kind) && today.length - passwords >= Number(args.p_daily_cap) - Number(args.p_password_cap));
      if (full) {
        table("email_log").push({ ...base, status: "skipped_limit", reason: "daily_cap" });
        return { data: null, error: null };
      }
      table("email_log").push({ ...base, status: "sending", reason: null });
      return { data: base.id, error: null };
    }
    if (name === "issue_password_reset") {
      const hourAgo = new Date(Date.now() - 3600_000).toISOString();
      const tokens = table("password_reset_tokens");
      if (tokens.filter(row => row.user_id === args.p_user_id && String(row.created_at) >= hourAgo).length >= Number(args.p_per_account)) return { data: false, error: null };
      if (args.p_request_hash && tokens.filter(row => row.request_hash === args.p_request_hash && String(row.created_at) >= hourAgo).length >= Number(args.p_per_address)) return { data: false, error: null };
      tokens.filter(row => row.user_id === args.p_user_id && !row.used_at).forEach(row => { row.used_at = now; });
      tokens.push({ id: crypto.randomUUID(), user_id: args.p_user_id, business_id: args.p_business_id, token_hash: args.p_token_hash, request_hash: args.p_request_hash, created_at: now, expires_at: args.p_expires_at, used_at: null });
      return { data: true, error: null };
    }
    if (name === "note_password_reset_request") {
      const hourAgo = new Date(Date.now() - 3600_000).toISOString();
      const requests = table("password_reset_requests");
      if (requests.filter(row => row.request_hash === args.p_request_hash && String(row.created_at) >= hourAgo).length >= Number(args.p_per_hour)) return { data: false, error: null };
      requests.push({ id: requests.length + 1, request_hash: args.p_request_hash, created_at: now });
      return { data: true, error: null };
    }
    if (name === "end_user_sessions") return { data: null, error: null };
    return { data: null, error: { message: `unknown function ${name}`, code: "PGRST202" } };
  }
  return { from, rpc, tables, rows: table, fail: (name: string) => failures.add(name) };
}
