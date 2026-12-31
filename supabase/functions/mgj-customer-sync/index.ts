// Private Hermes integration. No caller-supplied REST paths, SQL, or table names.
const PUBLIC_KEY_BASE64 = "34z6MEMWkfaGzTXGG7YWZaW5UCdiIbU3IfyEsiyF5to=";
const URL_ROOT = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SHOPS = ["自由手艺人", "向里造型"];
const PROFILE_FIELDS = ["phone", "name", "shop_name", "barber_name", "total_visits", "total_consumption", "last_visit_date", "card_packages", "service_history", "notes", "last_updated"];
const PROFILE_SELECT = "id," + PROFILE_FIELDS.join(",");
type Row = Record<string, unknown>;
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
function bytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=")), c => c.charCodeAt(0));
}
async function authenticated(request: Request, body: Uint8Array): Promise<boolean> {
  const ts = request.headers.get("x-customer-sync-ts") || "";
  const sig = request.headers.get("x-customer-sync-signature") || "";
  if (!/^\d{10}$/.test(ts) || !/^[\w-]{86}$/.test(sig) || Math.abs(Date.now() - Number(ts) * 1000) > 120_000) return false;
  const key = await crypto.subtle.importKey("raw", bytes(PUBLIC_KEY_BASE64), { name: "Ed25519" }, false, ["verify"]);
  const prefix = new TextEncoder().encode(`mgj-customer-sync\n${ts}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix); signed.set(body, prefix.length);
  return crypto.subtle.verify("Ed25519", key, bytes(sig), signed);
}
function object(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_request");
  return value as Row;
}
function phone(value: unknown): string {
  if (typeof value !== "string" || !/^\+?\d{7,20}$/.test(value)) throw new Error("invalid_phone");
  return value;
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new Error("invalid_number");
  return value;
}
function date(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("invalid_date");
  const d = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== value) throw new Error("invalid_date");
  return value;
}
function fields(p: Row, allowed: string[]) {
  if (Object.keys(p).some(k => !allowed.includes(k))) throw new Error("invalid_field");
}
const profileScope = 'or=(shop_name.in.("自由手艺人","向里造型"),shop_name.is.null,shop_name.eq.)';
async function rest(path: string, init: RequestInit = {}) {
  const result = await fetch(`${URL_ROOT}/rest/v1/${path}`, {
    ...init, signal: AbortSignal.timeout(20_000),
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
  });
  if (!result.ok) throw new Error("database_unavailable");
  return result;
}
function validateProfile(value: unknown): Row {
  const row = object(value); fields(row, PROFILE_FIELDS);
  phone(row.phone);
  if (!SHOPS.includes(String(row.shop_name))) throw new Error("invalid_shop");
  for (const k of ["name", "barber_name", "notes", "last_updated"]) {
    if (typeof row[k] !== "string" || String(row[k]).length > 20_000) throw new Error("invalid_profile");
  }
  if (row.last_visit_date !== null && (typeof row.last_visit_date !== "string" || row.last_visit_date.length > 30)) throw new Error("invalid_profile");
  integer(row.total_visits, 0, 10_000_000);
  if (typeof row.total_consumption !== "number" || !Number.isFinite(row.total_consumption) || row.total_consumption < 0) throw new Error("invalid_profile");
  for (const k of ["card_packages", "service_history"]) {
    if (!Array.isArray(row[k]) || row[k].length > 1000) throw new Error("invalid_profile");
    for (const item of row[k]) object(item);
  }
  return row;
}
// Never couple an already committed snapshot's receipt to a second transaction.
// The next successful current-day snapshot retries the rolling check.
function checkArchive(shop: string, day: string) {
  const defer = () => console.warn("mgj_profile_history_deferred");
  try {
    EdgeRuntime.waitUntil((async () => {
      const body = JSON.stringify({p_shop: shop, p_day: day});
      const receipt = object(await (await rest("rpc/mgj_reconcile_profile_history", { method: "POST", body })).json());
      for (const key of ["scanned", "added", "profiles"]) integer(receipt[key], 0, Number.MAX_SAFE_INTEGER);
    })().catch(defer));
  } catch {
    defer();
  }
}

const text = (field: unknown) => String(field ?? "").trim();
const billStamp = (item: Row) => (text(item.date) + " " + text(item.time)).trim();
// A full customer refresh may have read its history before the daily check,
// or omitted older rows from its bounded window. Protect only reconciled bills.
function protectArchive(previous: Row, row: Row) {
  if (!Array.isArray(previous.service_history)) return;
  const history = row.service_history as Row[];
  let latest = "";
  for (const saved of previous.service_history) {
    if (saved?.archive_source !== "mgj_project_v1") continue;
    const sid = text(saved.source_id || saved.id);
    const bill = text(saved.bill_no);
    const shop = text(saved.shop);
    if (!sid || !bill || !SHOPS.includes(shop)) throw new Error("profile_changed");
    if (billStamp(saved) > latest) latest = billStamp(saved);
    const merged: Row = {...saved};
    let first = -1;
    for (let i = 0; i < history.length; i++) {
      const item = history[i];
      const number = text(item.bill_no) || (text(item.id) === bill ? bill : "");
      const store = text(item.shop || item.shop_name);
      // Legacy clients use bill_no as id when the actual source ID is absent.
      const ids = [text(item.source_id), text(item.id)].filter(v => v && v !== number);
      if (!ids.includes(sid) && !(number === bill && (store || row.shop_name) === shop)) continue;
      if (ids.some(v => v !== sid) || (number && number !== bill) || (store && store !== shop) ||
          (item.date && item.date !== saved.date) ||
          (item.amount != null && Number(item.amount) !== Number(saved.amount))) {
        throw new Error("profile_changed");
      }
      for (const [key, value] of Object.entries(item)) {
        if (["id","source_id","archive_source","bill_no","shop","date","time","amount","__proto__"].includes(key)) continue;
        if (value == null || value === "" || (Array.isArray(value) && !value.length)) continue;
        if (first < 0 || item.archive_source !== "mgj_project_v1" || !merged[key]) merged[key] = value;
      }
      if (first < 0) first = i;
      else history.splice(i--, 1);
    }
    if (first >= 0) history[first] = merged;
    else {
      const pos = history.findIndex(other => billStamp(other) < billStamp(merged));
      history.splice(pos < 0 ? history.length : pos, 0, merged);
    }
  }
  if (history.length > 1000) throw new Error("profile_changed");
  if (latest) {
    const iso = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/;
    const previousVisit = text(previous.last_visit_date);
    const nextVisit = text(row.last_visit_date);
    if (iso.test(previousVisit) && previousVisit > latest) latest = previousVisit;
    if (!nextVisit || (iso.test(nextVisit) && nextVisit < latest)) row.last_visit_date = latest;
  }
}
async function handle(p: Row) {
  switch (p.operation) {
    case "walkin_candidate": {
      fields(p, ["operation"]);
      return {rows: await (await rest("rpc/mgj_next_new_walkin", {method:"POST",body:"{}"})).json()};
    }
    case "walkin_reconcile": {
      fields(p, ["operation","receipt","shop","day","digest","customer","label"]);
      const day=date(p.day), age=Date.parse(new Date(Date.now()+8*3600000).toISOString().slice(0,10))-Date.parse(day);
      if(age<0 || age>2*86400000 || !SHOPS.includes(String(p.shop)) ||
         !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(p.receipt)) ||
         !/^[0-9a-f]{64}$/.test(String(p.digest)) || !/^[1-9][0-9]{0,19}$/.test(String(p.customer)) ||
         typeof p.label!=="string" || !p.label.trim() || p.label.length>100) throw new Error("invalid_walkin");
      const body=JSON.stringify({p_receipt:p.receipt,p_shop:p.shop,p_day:day,p_digest:p.digest,p_source_id:p.customer,p_label:p.label});
      return {rows: await (await rest("rpc/mgj_reconcile_walkin", {method:"POST",body})).json()};
    }
    case "daily_consumption_write":
    case "daily_consumption_backfill_2026": {
      fields(p, ["operation", "shop", "date", "fetched_at", "source_count", "services"]);
      if (typeof p.shop !== "string" || !SHOPS.includes(p.shop)) throw new Error("invalid_shop");
      const day = date(p.date);
      const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      // User-approved one-time 2026 backfill. Sep 26/27 stay with the live worker.
      const historical = p.operation === "daily_consumption_backfill_2026";
      if (day > today || (historical
        ? day < "2026-01-01" || day > "2026-09-25"
        : +new Date(today) - +new Date(day) > 31 * 86400_000)) throw new Error("invalid_date_range");
      const fetched = typeof p.fetched_at === "string" ? Date.parse(p.fetched_at) : NaN;
      if (!Number.isFinite(fetched) || fetched > Date.now() + 10_000 || fetched < Date.now() - 120_000) throw new Error("invalid_fetch_time");
      const count = integer(p.source_count, 0, 1000);
      if (!Array.isArray(p.services) || p.services.length !== count) throw new Error("incomplete_snapshot");
      const ids = new Set();
      for (const value of p.services) {
        const r = object(value);
        fields(r, ["source_id", "bill_no", "customer_name", "customer_phone", "shop_name", "service_date", "service_time", "amount", "staff", "items", "service_types"]);
        if (typeof r.source_id !== "string" || !/^\d{1,20}$/.test(r.source_id) || ids.has(r.source_id)) throw new Error("invalid_bill_id");
        ids.add(r.source_id);
        if (r.shop_name !== p.shop || r.service_date !== day) throw new Error("bill_scope_mismatch");
        for (const key of ["bill_no", "customer_name", "customer_phone", "service_time"]) {
          if (typeof r[key] !== "string" || String(r[key]).length > 160) throw new Error("invalid_bill");
        }
        if (r.customer_phone !== "") phone(r.customer_phone);
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.service_time))) throw new Error("invalid_bill_time");
        if (typeof r.amount !== "number" || !Number.isFinite(r.amount) || r.amount < 0 || r.amount > 10_000_000 || Math.abs(r.amount * 100 - Math.round(r.amount * 100)) > 0.00001) throw new Error("invalid_amount");
        if (!Array.isArray(r.staff) || r.staff.length > 50 || r.staff.some(s => typeof s !== "string" || s.length > 100)) throw new Error("invalid_bill_staff");
        if (!Array.isArray(r.items) || r.items.length > 100 || r.items.some(i => typeof object(i).name !== "string" || String(object(i).name).length > 300)) throw new Error("invalid_bill_items");
        if (!Array.isArray(r.service_types) || r.service_types.length) throw new Error("invalid_bill_types");
      }
      const result = await (await rest("rpc/write_mgj_daily_consumption", { method: "POST", body: JSON.stringify({ p_shop: p.shop, p_date: day, p_services: p.services, p_fetched_at: p.fetched_at }) })).json();
      if (result.written !== 1 || result.count !== count) throw new Error("profile_changed");
      if (!historical && day === today) checkArchive(p.shop, today);
      return result;
    }
    case "booking_phones": {
      fields(p, ["operation", "start", "end", "end_inclusive", "limit"]);
      const start = date(p.start), end = date(p.end);
      const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      const offset = (d: string) => (+new Date(d) - +new Date(today)) / 86400_000;
      if (start > end || offset(start) < -90 || offset(end) > 7 || typeof p.end_inclusive !== "boolean") throw new Error("invalid_date_range");
      const limit = integer(p.limit, 1, 1000);
      const r = await rest(`bookings?select=customer_phone&shop_id=in.(1009951,1837032)&date=gte.${start}&date=${p.end_inclusive ? "lte" : "lt"}.${end}&order=id.asc&limit=${limit}`);
      return { rows: await r.json() };
    }
    case "profile_read": {
      fields(p, ["operation", "phone"]);
      const r = await rest(`customer_profiles?select=${PROFILE_SELECT}&phone=eq.${encodeURIComponent(phone(p.phone))}&${profileScope}&limit=1`);
      return { rows: await r.json() };
    }
    case "profile_scan": {
      fields(p, ["operation", "cursor", "limit"]);
      const cursor = integer(p.cursor, 0, Number.MAX_SAFE_INTEGER), limit = integer(p.limit, 1, 500);
      const r = await rest(`customer_profiles?select=${PROFILE_SELECT}&id=gt.${cursor}&${profileScope}&order=id.asc&limit=${limit}`);
      return { rows: await r.json() };
    }
    case "profile_write": {
      fields(p, ["operation", "phone", "profile", "create"]);
      const key = phone(p.phone), row = validateProfile(p.profile);
      if (row.phone !== key || typeof p.create !== "boolean") throw new Error("invalid_profile_identity");
      // Exact phone writes only; never update another store's existing master.
      const existing = await (await rest(`customer_profiles?select=shop_name,last_updated,last_visit_date,service_history&phone=eq.${encodeURIComponent(key)}&limit=2`)).json();
      if (!Array.isArray(existing) || existing.length > 1 || existing.some((r: Row) => r.shop_name && !SHOPS.includes(String(r.shop_name)))) throw new Error("invalid_profile_scope");
      if (p.create && existing.length) throw new Error("profile_changed");
      if (!p.create && existing.length !== 1) throw new Error("profile_changed");
      let version = "";
      if (!p.create) {
        const stamp = existing[0].last_updated;
        if (stamp !== null && (typeof stamp !== "string" || !Number.isFinite(Date.parse(stamp)))) throw new Error("database_unavailable");
        // Keep the exact DB precision in the CAS (including microseconds).
        version = stamp === null ? "is.null" : "eq." + encodeURIComponent(stamp);
        protectArchive(existing[0], row);
        if (stamp !== null) {
          const incoming = Date.parse(String(row.last_updated));
          if (!Number.isFinite(incoming) || incoming < Date.parse(stamp)) throw new Error("profile_changed");
          // The worker dates writes to whole seconds. A successful CAS must
          // advance its token even for two payloads signed in the same second.
          if (incoming === Date.parse(stamp)) row.last_updated = new Date(incoming + 1).toISOString();
        }
      }
      const r = p.create
        ? await rest("customer_profiles", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) })
        : await rest(`customer_profiles?phone=eq.${encodeURIComponent(key)}&${profileScope}&last_updated=${version}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
      const written = await r.json();
      if (!p.create && Array.isArray(written) && written.length === 0) throw new Error("profile_changed");
      if (!Array.isArray(written) || written.length !== 1 || written[0].phone !== key) throw new Error("database_unavailable");
      return { written: 1 };
    }
    default: throw new Error("invalid_operation");
  }
}
Deno.serve(async request => {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!URL_ROOT || !SERVICE_KEY) return json({ error: "service_unavailable" }, 503);
  try {
    const body = new Uint8Array(await request.arrayBuffer());
    if (body.length > 2_000_000 || !await authenticated(request, body)) return json({ error: "unauthorized" }, 401);
    return json(await handle(object(JSON.parse(new TextDecoder().decode(body)))));
  } catch (e) {
    const message = e instanceof Error ? e.message : "invalid_request";
    if (message === "profile_changed") return json({ error: message }, 409);
    if (message === "database_unavailable" || e instanceof DOMException) return json({ error: "database_unavailable" }, 502);
    return json({ error: "invalid_request" }, 400);
  }
});
