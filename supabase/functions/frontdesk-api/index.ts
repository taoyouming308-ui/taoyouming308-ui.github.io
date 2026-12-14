import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { customerProfileStoreFilter, scopeCustomerProfile, customerRecordsStoreFilter, customerReadStores, customerIdentityRows, scopeCustomerHairRecords, customerHairPhoneFilter, customerHairIdentityRows } from "../_shared/customer-profile-scope.mjs";
import { projectBusinessDay } from "../_shared/frontdesk-business-domain.mjs";
import { encodeReadSync } from "../_shared/read-sync.mjs";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SESSION_DAYS = 3650;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
  "Content-Type": "application/json; charset=utf-8",
};

type JsonRecord = Record<string, unknown>;

function cleanText(value: unknown, max = 500): string {
  return String(value ?? "").trim().slice(0, max);
}

function cleanPhone(value: unknown): string {
  return cleanText(value, 60).replace(/\D/g, "").slice(-20);
}

function customerPhonesMatch(left: unknown, right: unknown): boolean {
  const a = cleanPhone(left);
  const b = cleanPhone(right);
  if (!a || !b) return false;
  if (a === b) return true;
  return a.length >= 11 && b.length >= 11 && a.slice(-11) === b.slice(-11);
}

function comparableCustomerName(value: unknown): string {
  return cleanText(value, 160).replace(/\s+/g, "").replace(/(女士|小姐)$/u, "女客");
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: cors });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
}

async function restRows(path: string): Promise<JsonRecord[]> {
  const response = await rest(path);
  if (!response.ok) throw new Error(`data read failed (${response.status})`);
  const rows = await response.json();
  return Array.isArray(rows) ? rows : [];
}

function canUseFrontdesk(staff: JsonRecord): boolean {
  const role = cleanText(staff.role, 40);
  const position = cleanText(staff.position, 120);
  return ["admin", "store_admin"].includes(role) || /前台|店长/.test(position);
}

function canImport(session: JsonRecord): boolean {
  const role = cleanText(session.role, 40);
  return ["admin", "store_admin"].includes(role) || /店长/.test(cleanText(session.position, 120));
}

async function availableStores(session: JsonRecord): Promise<string[]> {
  const assigned = cleanText(session.store, 100);
  if (cleanText(session.role, 40) !== "admin") return assigned ? [assigned] : [];
  const rows = await restRows("staff?select=store&active=eq.true&employment_status=eq.active&order=store.asc&limit=1000");
  return Array.from(new Set([assigned, ...rows.map((row) => cleanText(row.store, 100))].filter(Boolean)));
}

async function sessionUser(session: JsonRecord): Promise<JsonRecord> {
  return {
    username: session.username,
    role: session.role || "staff",
    position: session.position || "",
    store: session.store || "",
    stores: await availableStores(session),
    can_import: canImport(session),
  };
}

async function registrationOptions(): Promise<JsonRecord> {
  const rows = await restRows("staff?select=store&active=eq.true&employment_status=eq.active&order=store.asc&limit=1000");
  return { stores: Array.from(new Set(rows.map((row) => cleanText(row.store, 100)).filter(Boolean))) };
}

async function registerFrontdesk(payload: JsonRecord): Promise<JsonRecord> {
  const username = cleanText(payload.username, 80);
  const password = cleanText(payload.password, 200);
  const store = cleanText(payload.store, 100);
  if (username.length < 2) throw new Error("姓名至少填写两个字");
  if (password.length < 6) throw new Error("密码至少 6 位");
  const options = await registrationOptions();
  if (!(options.stores as string[]).includes(store)) throw new Error("请选择有效门店");
  const existing = await restRows(`staff?select=id,employment_status&username=eq.${encodeURIComponent(username)}&limit=1`);
  if (existing.length) throw new Error("该姓名已经注册，请联系管理员审核或重置账号");
  const response = await rest("staff", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      username,
      password_hash: `sha256:${await sha256(password)}`,
      role: "staff",
      position: "前台",
      store,
      active: false,
      employment_status: "pending",
    }),
  });
  if (!response.ok) throw new Error(`注册提交失败 (${response.status})`);
  return { registered: true, status: "pending", username, store, position: "前台" };
}

async function login(payload: JsonRecord): Promise<JsonRecord> {
  const username = cleanText(payload.username, 80);
  const password = cleanText(payload.password, 200);
  if (!username || !password) throw new Error("请输入账号和密码");
  const rows = await restRows(
    `staff?select=username,password_hash,role,position,store,active,employment_status&username=eq.${encodeURIComponent(username)}&limit=1`,
  );
  const staff = rows[0];
  const hashed = await sha256(password);
  const stored = cleanText(staff?.password_hash, 200);
  if (!staff || staff.active === false || cleanText(staff.employment_status, 40) !== "active" ||
      !stored || (stored !== hashed && stored !== `sha256:${hashed}` && stored !== password)) {
    throw new Error("账号或密码错误");
  }
  if (!canUseFrontdesk(staff)) throw new Error("该账号尚未开通前台权限");
  if (cleanText(staff.role, 40) === "store_admin" && !cleanText(staff.store, 100)) {
    throw new Error("分店管理员尚未绑定门店");
  }

  rest(`frontdesk_sessions?expires_at=lt.${encodeURIComponent(new Date().toISOString())}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  }).catch(() => undefined);

  const token = crypto.randomUUID() + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const response = await rest("frontdesk_sessions", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      token_hash: await sha256(token),
      username: staff.username,
      role: staff.role || "staff",
      position: staff.position || "",
      store: staff.store || "",
      expires_at: expiresAt,
    }),
  });
  if (!response.ok) throw new Error(`登录会话创建失败 (${response.status})`);
  return { session_token: token, expires_at: expiresAt, user: await sessionUser(staff) };
}

async function requireFrontdeskAdmin(payload: JsonRecord): Promise<JsonRecord> {
  const token = cleanText(payload.admin_token, 200);
  if (!token) throw new Error("管理员登录已过期，请重新登录后台");
  const sessions = await restRows(
    `aesthetic_training_admin_sessions?select=username,role,store,expires_at&token_hash=eq.${encodeURIComponent(await sha256(token))}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`,
  );
  const session = sessions[0];
  if (!session) throw new Error("管理员登录已过期，请重新登录后台");
  const staffRows = await restRows(
    `staff?select=username,role,store,active,employment_status&username=eq.${encodeURIComponent(cleanText(session.username, 80))}&role=in.(admin,store_admin)&limit=1`,
  );
  const staff = staffRows[0];
  if (!staff || staff.active === false || cleanText(staff.employment_status, 40) !== "active" ||
      (cleanText(staff.role, 40) === "store_admin" && !cleanText(staff.store, 100))) {
    throw new Error("管理员账号已停用或权限已变化");
  }
  return staff;
}

async function logout(payload: JsonRecord): Promise<JsonRecord> {
  const token = cleanText(payload.session_token, 200);
  if (!token) return { logged_out: true };
  const response = await rest(`frontdesk_sessions?token_hash=eq.${encodeURIComponent(await sha256(token))}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });
  if (!response.ok) throw new Error(`退出失败 (${response.status})`);
  return { logged_out: true };
}

async function requireSession(payload: JsonRecord): Promise<JsonRecord> {
  const token = cleanText(payload.session_token, 200);
  if (!token) throw new Error("请重新登录");
  const tokenHash = await sha256(token);
  const rows = await restRows(
    `frontdesk_sessions?select=username,role,position,store,expires_at&token_hash=eq.${encodeURIComponent(tokenHash)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`,
  );
  const session = rows[0];
  if (!session) throw new Error("登录已过期，请重新登录");
  const staffRows = await restRows(
    `staff?select=username,role,position,store,active,employment_status&username=eq.${encodeURIComponent(cleanText(session.username, 80))}&limit=1`,
  );
  const staff = staffRows[0];
  if (!staff || staff.active === false || cleanText(staff.employment_status, 40) !== "active" || !canUseFrontdesk(staff)) {
    await rest(`frontdesk_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
    throw new Error("账号已停用或前台权限已撤销，请重新登录");
  }
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const current = {
    username: staff.username,
    role: staff.role || "staff",
    position: staff.position || "",
    store: staff.store || "",
    expires_at: expiresAt,
  };
  rest(`frontdesk_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ ...current, last_used_at: new Date().toISOString() }),
  }).catch(() => undefined);
  return current;
}

function selectedStore(session: JsonRecord, payload: JsonRecord): string {
  const assigned = cleanText(session.store, 100);
  const requested = cleanText(payload.store, 100);
  if (cleanText(session.role, 40) === "admin" && requested) return requested;
  return assigned;
}

function withStore(path: string, column: string, store: string): string {
  return store ? `${path}&${column}=eq.${encodeURIComponent(store)}` : path;
}

async function dashboard(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const date = cleanText(payload.date, 10) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("日期格式错误");
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const bookingPath = withStore(
    `bookings?select=id,shop_name,barber_name,customer_name,customer_phone,time_label,reservation_time,date,status,service_name,notes&date=eq.${date}&order=reservation_time.asc&limit=300`,
    "shop_name",
    store,
  );
  const servicePath = withStore(
    `mgj_daily_consumption?select=services,fetched_at&business_date=eq.${date}&limit=1`,
    "shop_name",
    store,
  );
  const receptionPath = `frontdesk_today_customers?select=id,business_date,store,customer_name,customer_phone,barber_name,technician_name,assistant_name,arrival_time,visit_source,service_intent,amount,payment_summary,reception_notes,status,is_new_customer,shampoo_qualified,created_by,updated_by,created_at,updated_at&business_date=eq.${date}&store=eq.${encodeURIComponent(store)}&order=arrival_time.asc.nullslast,created_at.asc&limit=500`;
  const staffPath = `staff?select=username,position,store&active=eq.true&employment_status=eq.active&store=eq.${encodeURIComponent(store)}&order=username.asc&limit=300`;
  const [bookings, snapshots, reception, staffRows] = await Promise.all([
    restRows(bookingPath), restRows(servicePath), restRows(receptionPath), restRows(staffPath),
  ]);
  const snapshot = snapshots[0];
  const services = snapshot && Array.isArray(snapshot.services) ? snapshot.services : [];
  const fetchedAt = snapshot ? cleanText(snapshot.fetched_at, 40) : "";
  return {
    date,
    store,
    bookings,
    services,
    consumption_complete: Boolean(snapshot),
    consumption_source: "meiguanjia_project_bills",
    consumption_stale: Boolean(snapshot) && date >= today && Date.now() - Date.parse(fetchedAt) > 15 * 60_000,
    reception,
    staff: staffRows.map((row) => ({ username: cleanText(row.username, 80), position: cleanText(row.position, 120) })),
    barbers: staffRows.filter((row) => /发型师/.test(cleanText(row.position, 120))).map((row) => cleanText(row.username, 80)),
    technicians: staffRows.filter((row) => /技师/.test(cleanText(row.position, 120))).map((row) => cleanText(row.username, 80)),
    assistants: staffRows.filter((row) => /助理/.test(cleanText(row.position, 120))).map((row) => cleanText(row.username, 80)),
    synced_at: fetchedAt,
  };
}

const TODAY_SOURCES = new Set(["walkin", "appointment", "referral", "other"]);
async function businessDetails(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  const stores = await availableStores(session);
  if (!store || !stores.includes(store)) throw new Error("请选择有效门店");
  const date = cleanText(payload.date, 10);
  if (!/^2026-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0,10) !== date) throw new Error("日期格式错误");
  const response = await rest("rpc/mgj_read_business_details", {
    method: "POST", body: JSON.stringify({ p_shop: store, p_day: date }),
  });
  if (!response.ok) throw new Error("营业明细暂时无法读取，请稍后刷新");
  const source = await response.json();
  if (source.shop !== store || source.date !== date) throw new Error("营业明细门店校验失败");
  return projectBusinessDay(source);
}
const TODAY_STATUSES = new Set(["waiting", "arrived", "in_service", "completed", "cancelled"]);

function frontdeskAmount(value: unknown): number {
  const rawAmount = cleanText(value, 40);
  if (rawAmount && !/^\d+(?:\.\d{1,2})?$/.test(rawAmount)) throw new Error("金额最多保留两位小数");
  const amount = Number(rawAmount || 0);
  if (!Number.isFinite(amount) || amount < 0 || amount > 9999999999.99) throw new Error("金额超出允许范围");
  return amount;
}

async function saveTodayCustomer(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const businessDate = cleanText(payload.business_date, 10);
  const customerName = cleanText(payload.customer_name, 160);
  const customerPhone = cleanPhone(payload.customer_phone);
  const barberName = cleanText(payload.barber_name, 120);
  const arrivalTime = cleanText(payload.arrival_time, 8);
  const visitSource = cleanText(payload.visit_source, 30) || "walkin";
  const status = cleanText(payload.status, 30) || "waiting";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) throw new Error("接待日期无效");
  if (!customerName && !customerPhone) throw new Error("请填写客户姓名或手机号");
  if (!barberName) throw new Error("请选择发型师");
  if (arrivalTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(arrivalTime)) throw new Error("到店时间无效");
  if (!TODAY_SOURCES.has(visitSource) || !TODAY_STATUSES.has(status)) throw new Error("接待信息无效");
  const record = {
    business_date: businessDate,
    store,
    customer_name: customerName || "未命名客户",
    customer_phone: customerPhone,
    barber_name: barberName,
    technician_name: cleanText(payload.technician_name, 120),
    assistant_name: cleanText(payload.assistant_name, 120),
    arrival_time: arrivalTime || null,
    visit_source: visitSource,
    service_intent: cleanText(payload.service_intent, 500),
    amount: frontdeskAmount(payload.amount),
    payment_summary: cleanText(payload.payment_summary, 500),
    reception_notes: cleanText(payload.reception_notes, 800),
    status,
    updated_by: cleanText(session.username, 80),
    updated_at: new Date().toISOString(),
  };
  const id = cleanText(payload.id, 60);
  const response = id
    ? await rest(`frontdesk_today_customers?id=eq.${encodeURIComponent(id)}&store=eq.${encodeURIComponent(store)}`, {
      method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(record),
    })
    : await rest("frontdesk_today_customers", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ ...record, created_by: session.username }),
    });
  if (!response.ok) throw new Error(`当天客户保存失败 (${response.status})`);
  const saved = await response.json();
  if (!Array.isArray(saved) || !saved.length) throw new Error("当天客户没有保存成功");
  return { saved: saved[0] };
}

async function markNewCustomer(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const isNew = payload.is_new_customer === true;
  const stamp = {
    is_new_customer: isNew,
    updated_by: cleanText(session.username, 80),
    updated_at: new Date().toISOString(),
  };
  const id = cleanText(payload.id, 60);
  if (id) {
    const response = await rest(`frontdesk_today_customers?id=eq.${encodeURIComponent(id)}&store=eq.${encodeURIComponent(store)}`, {
      method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(stamp),
    });
    if (!response.ok) throw new Error(`新客标记保存失败 (${response.status})`);
    const saved = await response.json();
    if (!Array.isArray(saved) || saved.length !== 1) throw new Error("当天接待记录不存在或已变化");
    return { saved: true, is_new_customer: isNew, reception: saved[0] };
  }
  const businessDate = cleanText(payload.business_date, 10);
  const customerName = cleanText(payload.customer_name, 160);
  const customerPhone = cleanPhone(payload.customer_phone);
  const barberName = cleanText(payload.barber_name, 120);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) throw new Error("接待日期无效");
  if (!customerName && !customerPhone) throw new Error("请填写客户姓名或手机号");
  if (!barberName) throw new Error("请选择发型师");
  const response = await rest("frontdesk_today_customers", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      business_date: businessDate,
      store,
      customer_name: customerName || "未命名客户",
      customer_phone: customerPhone,
      barber_name: barberName,
      visit_source: "walkin",
      service_intent: "",
      reception_notes: "",
      status: "arrived",
      is_new_customer: isNew,
      created_by: cleanText(session.username, 80),
      updated_by: cleanText(session.username, 80),
    }),
  });
  if (!response.ok) throw new Error(`新客标记保存失败 (${response.status})`);
  const saved = await response.json();
  if (!Array.isArray(saved) || !saved.length) throw new Error("新客标记没有保存成功");
  return { saved: true, is_new_customer: isNew, reception: saved[0] };
}

async function markShampooQualified(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const id = cleanText(payload.id, 60);
  if (!id) throw new Error("请先登记当天接待并填写助理");
  const qualified = payload.shampoo_qualified === true;
  const response = await rest(`frontdesk_today_customers?id=eq.${encodeURIComponent(id)}&store=eq.${encodeURIComponent(store)}`, {
    method: "PATCH", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ shampoo_qualified: qualified, updated_by: cleanText(session.username, 80), updated_at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error(`洗发合格标记保存失败 (${response.status})`);
  const saved = await response.json();
  if (!Array.isArray(saved) || saved.length !== 1) throw new Error("当天接待记录不存在或已变化");
  return { saved: true, shampoo_qualified: qualified, reception: saved[0] };
}

async function deleteTodayCustomer(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const id = cleanText(payload.id, 60);
  if (!id) throw new Error("缺少当天接待记录编号");
  const response = await rest(`frontdesk_today_customers?id=eq.${encodeURIComponent(id)}&store=eq.${encodeURIComponent(store)}`, {
    method: "DELETE", headers: { Prefer: "return=representation" },
  });
  if (!response.ok) throw new Error(`当天接待记录删除失败 (${response.status})`);
  const deleted = await response.json();
  if (!Array.isArray(deleted) || deleted.length !== 1) throw new Error("当天接待记录不存在或已变化");
  return { deleted: true, id };
}

async function shampooQualificationStats(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const month = cleanText(payload.month, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("月份格式错误，应为 YYYY-MM");
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  if (!year || mon < 1 || mon > 12) throw new Error("月份格式错误，应为 YYYY-MM");
  const start = `${month}-01`;
  const next = new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 10);
  const path = withStore(
    `frontdesk_today_customers?select=assistant_name,shampoo_qualified&business_date=gte.${start}&business_date=lt.${next}&order=assistant_name.asc&limit=2000`,
    "store",
    store,
  );
  const rows = await restRows(path);
  const map = new Map<string, { total: number; qualified: number }>();
  for (const row of rows) {
    const name = cleanText(row.assistant_name, 120);
    if (!name) continue;
    const stat = map.get(name) || { total: 0, qualified: 0 };
    stat.total += 1;
    if (row.shampoo_qualified === true) stat.qualified += 1;
    map.set(name, stat);
  }
  const stats = Array.from(map.entries()).map(([name, stat]) => ({
    assistant: name,
    total: stat.total,
    qualified: stat.qualified,
    rate: stat.total > 0 ? Math.round((stat.qualified / stat.total) * 1000) / 10 : 0,
  })).sort((a, b) => String(a.assistant).localeCompare(String(b.assistant), "zh-CN"));
  return { month, store, stats };
}

function remainingPackageCount(value: unknown, store: string): number {
  const rows = Array.isArray(value) ? value : [];
  return rows.reduce((count, item) => {
    const pkg = (item || {}) as JsonRecord;
    const packageStore = cleanText(pkg.shop ?? pkg.shop_name, 100);
    if (packageStore && packageStore !== store) return count;
    const left = Number(pkg.left ?? pkg.remaining ?? pkg.leavetimes ?? 0) || 0;
    return count + (left > 0 ? 1 : 0);
  }, 0);
}

async function customerSearch(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const scope = cleanText(payload.customer_scope || 'store', 20);
  customerReadStores(store, scope);
  const query = cleanText(payload.query, 80);
  if (query.length < 2) throw new Error("至少输入两个字或两位手机号");
  const phone = cleanPhone(query);
  const phoneSuffix = /^\d{4}$/.test(query) ? phone : "";
  const searchLimit = phoneSuffix ? 1000 : 80;
  const like = encodeURIComponent(`*${query.replace(/[*,()]/g, "")}*`);
  const profileFilter = phone.length >= 4
    ? `phone=ilike.${encodeURIComponent(phoneSuffix ? `*${phoneSuffix}` : `*${phone}*`)}`
    : `name=ilike.${like}`;
  const importFilter = phone.length >= 4
    ? `customer_phone=ilike.${encodeURIComponent(phoneSuffix ? `*${phoneSuffix}` : `*${phone}*`)}`
    : `customer_name=ilike.${like}`;
  const [profiles, imported] = await Promise.all([
    restRows(`customer_profiles?select=id,phone,name,barber_name,shop_name,last_visit_date,total_visits,total_consumption,card_packages,service_history&${profileFilter}&${customerProfileStoreFilter(store, scope)}&order=last_visit_date.desc.nullslast&limit=${searchLimit}`),
    restRows(`frontdesk_import_records?select=id,customer_phone,customer_name,visit_date,amount,service_items,store&${importFilter}&${customerRecordsStoreFilter('store', store, scope)}&order=visit_date.desc&limit=${searchLimit}`),
  ]);
  const index = new Map<string, JsonRecord>();
  for (const raw of profiles) {
    const row = scopeCustomerProfile(raw, store, scope);
    if (!row) continue;
    const key = cleanPhone(row.phone).length >= 11 ? `${cleanPhone(row.phone)}|${comparableCustomerName(row.name)}` : `profile:${row.id}`;
    const current = index.get(key) || {
      phone: cleanPhone(row.phone), name: row.name || "未命名客户", shops: [],
      profile_id: row.id, identity_store: raw.shop_name,
      last_visit: "", visits: 0, consumption: 0, remaining_packages: 0, sources: [],
    };
    current.name = current.name || row.name;
    current.last_visit = String(current.last_visit || "") > cleanText(row.last_visit_date, 40) ? current.last_visit : row.last_visit_date;
    current.visits = Number(current.visits || 0) + (Number(row.total_visits) || 0);
    current.consumption = Number(current.consumption || 0) + (Number(row.total_consumption) || 0);
    current.remaining_packages = Number(current.remaining_packages || 0) + collectPackages([row], store, scope).filter(pkg => !pkg.expired).length;
    current.shops = Array.from(new Set([...(current.shops as unknown[]), row.shop_name, ...parseArray(row.card_packages).map((pkg) => (pkg as JsonRecord).shop), ...parseArray(row.service_history).map((item) => (item as JsonRecord).shop)].filter(Boolean)));
    current.sources = Array.from(new Set([...(current.sources as unknown[]), "美管加"]));
    index.set(key, current);
  }
  for (const row of imported) {
    const key = cleanPhone(row.customer_phone).length >= 11 ? `${cleanPhone(row.customer_phone)}|${comparableCustomerName(row.customer_name)}` : `import:${row.id}`;
    const current = index.get(key) || {
      phone: cleanPhone(row.customer_phone), name: row.customer_name || "未命名客户", shops: [],
      import_id: row.id, identity_store: row.store,
      last_visit: "", visits: 0, consumption: 0, remaining_packages: 0, sources: [],
    };
    current.last_visit = String(current.last_visit || "") > cleanText(row.visit_date, 40) ? current.last_visit : row.visit_date;
    current.shops = Array.from(new Set([...(current.shops as unknown[]), row.store].filter(Boolean)));
    current.sources = Array.from(new Set([...(current.sources as unknown[]), "历史表格"]));
    index.set(key, current);
  }
  const sortedResults = Array.from(index.values()).sort((a, b) => String(b.last_visit || "").localeCompare(String(a.last_visit || "")));
  const results = phoneSuffix ? sortedResults : sortedResults.slice(0, 60);
  return { query, results, store, customer_scope: scope, read_only: true };
}

function parseArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  return [];
}

function collectPackages(profiles: JsonRecord[], store: string, scope = 'store'): JsonRecord[] {
  const stores = customerReadStores(store, scope);
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const packages: JsonRecord[] = [];
  for (const profile of profiles) {
    for (const item of parseArray(profile.card_packages)) {
      const pkg = (item || {}) as JsonRecord;
      const packageStore = cleanText(pkg.shop ?? pkg.shop_name, 100);
      if (packageStore && !stores.includes(packageStore)) continue;
      const left = Number(pkg.left ?? pkg.remaining ?? pkg.leavetimes ?? 0) || 0;
      const total = Number(pkg.total ?? pkg.sumtimes ?? 0) || 0;
      if (left <= 0) continue;
      const normalized = {
        name: cleanText(pkg.name ?? pkg.itemname, 200) || "套餐",
        package_name: cleanText(pkg.package_name, 200),
        left,
        total,
        shop: cleanText(pkg.shop ?? profile.shop_name, 100),
        expire_date: cleanText(pkg.expire_date ?? pkg.validdate, 40),
        status: cleanText(pkg.status, 40),
        expired: ['expired', '已过期'].includes(cleanText(pkg.status, 40)) || (/^\d{4}-\d{2}-\d{2}/.test(cleanText(pkg.expire_date ?? pkg.validdate, 40)) && cleanText(pkg.expire_date ?? pkg.validdate, 40).slice(0, 10) < today),
      };
      const key = pkg.id || pkg.source_id ? `${normalized.shop}|${pkg.id || pkg.source_id}` : [normalized.name, normalized.package_name, normalized.left, normalized.total, normalized.shop, normalized.expire_date].join("|");
      if (!seen.has(key)) { seen.add(key); packages.push(normalized); }
    }
  }
  return packages.sort((a, b) => Number(a.left) / Math.max(1, Number(a.total)) - Number(b.left) / Math.max(1, Number(b.total)));
}

function historyFromProfiles(profiles: JsonRecord[], store: string, scope = 'store'): JsonRecord[] {
  const stores = customerReadStores(store, scope);
  const history: JsonRecord[] = [];
  for (const profile of profiles) {
    for (const item of parseArray(profile.service_history)) {
      const row = (typeof item === "string" ? { items: [{ name: item }] } : (item || {})) as JsonRecord;
      const historyStore = cleanText(row.shop ?? row.shop_name ?? profile.shop_name, 100);
      if (historyStore && !stores.includes(historyStore)) continue;
      const items = parseArray(row.items).map((project) => cleanText((project as JsonRecord)?.name ?? (project as JsonRecord)?.itemname ?? project, 200)).filter(Boolean);
      history.push({
        source: "美管加档案",
        source_id: row.source_id || row.id || "",
        date: row.date || cleanText(profile.last_visit_date, 10),
        time: row.time || "",
        items,
        amount: Number(row.amount ?? row.consumefee ?? 0) || 0,
        amount_known: row.amount != null || row.consumefee != null,
        staff: parseArray(row.staff).map((x) => cleanText(x, 100)).filter(Boolean),
        barber: row.barber || profile.barber_name || "",
        shop: historyStore,
        note: row.comment || "",
      });
    }
  }
  return history;
}

function selectCustomerRows(
  rows: JsonRecord[],
  phone: string,
  name: string,
  phoneField: string,
  nameField: string,
): JsonRecord[] {
  if (!phone) {
    const comparable = comparableCustomerName(name);
    return rows.filter((row) => comparableCustomerName(row[nameField]) === comparable);
  }
  const matches = rows.filter((row) => {
    const value = cleanPhone(row[phoneField]);
    return value && (customerPhonesMatch(phone, value) || (phone.length >= 4 && value.endsWith(phone)));
  });
  if (phone.length >= 11) return matches;
  const distinctPhones = new Set(matches.map((row) => cleanPhone(row[phoneField])).filter(Boolean));
  if (distinctPhones.size === 1) return matches;
  const comparable = comparableCustomerName(name);
  return matches.filter((row) => comparable && comparableCustomerName(row[nameField]) === comparable);
}

// For modern clients do not transfer the old inline photo blobs, even between the
// DB and Edge. Preserve every legacy identity/store fallback needed by the original filters.
const hairBaseColumns = 'id,customer_name,customer_phone,technician,barber,status,created_at';
const hairOutlineKeys = ['shopName','shop_name','store','customerPhone','customerPhoneNormalized','customerName','visitDate','bookingDate','date','technician','barber'];
const hairOutlineColumns = hairBaseColumns + ',' + hairOutlineKeys.map(key => 'hdr_'+key+':record_data->>'+key).join(',')+
  ',hdr_form_phone:record_data->formFields->>hair-form-phone,hdr_form_name:record_data->formFields->>hair-form-name';
async function hairOutlines(phone: string): Promise<JsonRecord[]> {
  const rows=await readCustomerPages(`hair_records?select=${hairOutlineColumns}&status=neq.deleted&${customerHairPhoneFilter(phone)}&order=created_at.desc,id.asc`);
  return rows.map(row=>{
    const data:JsonRecord={formFields:{'hair-form-phone':row.hdr_form_phone,'hair-form-name':row.hdr_form_name}};
    for(const key of hairOutlineKeys)data[key]=row['hdr_'+key];
    return {id:row.id,customer_name:row.customer_name,customer_phone:row.customer_phone,technician:row.technician,barber:row.barber,status:row.status,created_at:row.created_at,record_data:data,archive_deferred:true};
  });
}
function permittedHair(rows: JsonRecord[],phone: string,name: string,store: string,scope: string): JsonRecord[] {
  return scopeCustomerHairRecords(customerHairIdentityRows(rows,phone,name),store,scope);
}
async function customerArchiveBody(id: string,phone: string,name: string,store: string,scope: string): Promise<JsonRecord> {
  const unavailable='该档案不可用或已变更，请返回客户资料重新核对。';
  if(phone.length<11||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw new Error(unavailable);
  const family=await hairOutlines(phone);
  if(!permittedHair(family,phone,name,store,scope).some(row=>String(row.id)===id))throw new Error(unavailable);
  const rows=await restRows(`hair_records?select=${hairBaseColumns},record_data&id=eq.${encodeURIComponent(id)}&status=neq.deleted&${customerHairPhoneFilter(phone)}&limit=1`);
  if(rows.length!==1||String(rows[0].id)!==id)throw new Error(unavailable);
  // Re-check the actual row (which may have moved, changed name, or been deleted)
  // together with the other family identities, not in isolation.
  const matched=permittedHair(family.filter(row=>String(row.id)!==id).concat(rows),phone,name,store,scope).find(row=>String(row.id)===id);
  if(!matched||!matched.record_data||typeof matched.record_data!=='object')throw new Error(unavailable);
  return {store,customer_scope:scope,read_only:true,archive_id:id,archive_projection:'body-v1',record_data:matched.record_data};
}
async function customerDetail(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const scope = cleanText(payload.customer_scope || 'store', 20);
  customerReadStores(store, scope);
  const phone = cleanPhone(payload.phone);
  const name = cleanText(payload.name, 160);
  if (!phone && !name) throw new Error("缺少客户信息");
  if(payload.archive_projection==='body-v1')return customerArchiveBody(String(payload.archive_id||''),phone,name,store,scope);
  const outline=payload.archive_projection==='outline-v1';
  const profileFilter = phone
    ? `phone=ilike.${encodeURIComponent(`*${phone}*`)}`
    : `name=eq.${encodeURIComponent(name)}`;
  const serviceFilter = phone
    ? `customer_phone=ilike.${encodeURIComponent(`*${phone}*`)}`
    : `customer_name=eq.${encodeURIComponent(name)}`;
  const importedFilter = phone
    ? `customer_phone=ilike.${encodeURIComponent(`*${phone}*`)}`
    : `customer_name=eq.${encodeURIComponent(name)}`;
  const fullIdentity = phone.length >= 11;
  const profileId = /^\d+$/.test(String(payload.profile_id || '')) ? String(payload.profile_id) : '';
  const importId = /^\d+$/.test(String(payload.import_id || '')) ? String(payload.import_id) : '';
  const [profileRows, liveRows, importedRows, hairRows] = await Promise.all([
    fullIdentity || profileId ? restRows(`customer_profiles?select=*&${fullIdentity ? profileFilter : 'id=eq.' + profileId}&${customerProfileStoreFilter(store, scope)}&order=last_visit_date.desc.nullslast&limit=200`) : Promise.resolve([]),
    fullIdentity ? readCustomerPages(`mgj_service_records?select=source_id,bill_no,customer_phone,customer_name,shop_name,service_date,service_time,staff,items,service_types,amount,synced_at&${serviceFilter}&${customerRecordsStoreFilter('shop_name', store, scope)}&order=service_date.desc,service_time.desc,source_id.asc`) : Promise.resolve([]),
    fullIdentity || importId ? readCustomerPages(`frontdesk_import_records?select=id,customer_phone,customer_name,visit_date,coupon_code,service_items,barber_name,technician_name,assistant_name,amount,payment_summary,package_note,store,source_file&${fullIdentity ? importedFilter : 'id=eq.' + importId}&${customerRecordsStoreFilter('store', store, scope)}&order=visit_date.desc,id.asc`) : Promise.resolve([]),
    fullIdentity ? (outline ? hairOutlines(phone) : readCustomerPages(`hair_records?select=id,customer_name,customer_phone,technician,barber,status,record_data,created_at&status=neq.deleted&${customerHairPhoneFilter(phone)}&order=created_at.desc,id.asc`)) : Promise.resolve([]),
  ]);
  const profiles: JsonRecord[] = (fullIdentity ? customerIdentityRows(profileRows, phone, name) : profileRows).map((row: JsonRecord) => scopeCustomerProfile(row, store, scope)).filter(Boolean);
  const live = customerIdentityRows(liveRows, phone, name, "customer_phone", "customer_name");
  const imported: JsonRecord[] = fullIdentity ? customerIdentityRows(importedRows, phone, name, "customer_phone", "customer_name") : importedRows;
  const hair = permittedHair(hairRows,phone,name,store,scope);
  const history = historyFromProfiles(profiles, store, scope);
  for (const row of live) {
    history.push({
      source: "美管加实时",
      source_id: row.source_id,
      date: row.service_date,
      time: row.service_time || "",
      items: parseArray(row.items).map((item) => cleanText((item as JsonRecord)?.name ?? (item as JsonRecord)?.itemname ?? item, 200)).filter(Boolean),
      amount: Number(row.amount) || 0,
      amount_known: row.amount != null,
      staff: parseArray(row.staff).map((x) => cleanText(x, 100)).filter(Boolean),
      barber: "",
      shop: row.shop_name || "",
      note: "",
    });
  }
  for (const row of imported) {
    history.push({
      source: "历史表格",
      source_id: `legacy-${row.id}`,
      date: row.visit_date,
      time: "",
      items: cleanText(row.service_items, 500).split(/[、,，/]/).map((x) => x.trim()).filter(Boolean),
      amount: Number(row.amount) || 0,
      amount_known: row.amount != null,
      staff: [row.barber_name, row.technician_name, row.assistant_name].map((x) => cleanText(x, 100)).filter(Boolean),
      barber: row.barber_name || "",
      shop: row.store || "",
      note: [row.payment_summary, row.package_note, row.coupon_code ? `券码 ${row.coupon_code}` : ""].filter(Boolean).join(" · "),
    });
  }
  const deduped = new Map<string, JsonRecord>();
  for (const row of history) {
    const key = row.source_id ? `${row.shop}|${cleanText(row.source_id, 160)}` : [row.date, row.time, row.amount, JSON.stringify(row.items), row.shop].join("|");
    if (!deduped.has(key)) deduped.set(key, row);
  }
  const timeline = Array.from(deduped.values()).sort((a, b) => `${b.date || ""} ${b.time || ""}`.localeCompare(`${a.date || ""} ${a.time || ""}`));
  const summary = profiles.reduce<{visits: number; consumption: number; last_visit: string}>((total, row) => ({
    visits: total.visits + (Number(row.total_visits) || 0),
    consumption: total.consumption + (Number(row.total_consumption) || 0),
    last_visit: String(total.last_visit) > cleanText(row.last_visit_date, 40) ? total.last_visit : cleanText(row.last_visit_date, 40),
  }), { visits: 0, consumption: 0, last_visit: "" });
  const profilesMissingHistory = profiles.filter((row) =>
    (Number(row.total_visits) || Number(row.total_consumption)) && parseArray(row.service_history).length === 0
  ).length;
  return {
    store,
    customer_scope: scope,
    read_only: true,
    identity_warning: !fullIdentity ? '缺少完整手机号，只展示所选来源档案，不自动关联同名客户。' : profileRows.length > profiles.length || liveRows.length > live.length || importedRows.length > imported.length ? '该手机号存在姓名不一致的来源记录，仅展示当前姓名匹配的资料，请核对身份，不自动合并。' : '',
    customer: { phone, name: name || profiles[0]?.name || imported[0]?.customer_name || "未命名客户" },
    summary,
    historical_import: { rows: imported.length, amount: imported.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) },
    packages: collectPackages(profiles, store, scope),
    hair_records: hair,
    hair_scope_note: scope === 'all' ? '历史发质档案未记录门店的，标为“门店待确认”；不推测所属门店。' : '本店仅展示门店已确认的发质档案；旧档案请切换“全部门店”查看。',
    timeline,
    notes: profiles.map((row) => row.notes ? `${row.home_store || row.shop_name}：${cleanText(row.notes, 500)}` : '').filter(Boolean),
    data_quality: {
      profile_rows: profiles.length,
      live_rows: live.length,
      imported_rows: imported.length,
      summary_without_history: profilesMissingHistory,
      message: profilesMissingHistory > 0
        ? "美管加档案包含到店/消费汇总，但尚未返回对应逐笔明细；当前时间线只展示已经同步和导入的记录。"
        : "当前时间线已展示可用的美管加明细和历史导入记录。",
    },
  };
}

async function readCustomerPages(path: string): Promise<JsonRecord[]> {
  const rows: JsonRecord[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await restRows(`${path}&limit=500&offset=${offset}`);
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime());
}

function normalizeImportRows(value: unknown): JsonRecord[] {
  if (!Array.isArray(value) || value.length > 250) throw new Error("单次最多导入 250 行");
  return value.map((raw, index) => {
    const row = (raw || {}) as JsonRecord;
    const date = cleanText(row.visit_date, 10);
    const name = cleanText(row.customer_name, 160);
    const phone = cleanPhone(row.customer_phone);
    if (!validDate(date)) throw new Error(`第 ${index + 1} 行日期无效`);
    if (!name && !phone) throw new Error(`第 ${index + 1} 行缺少客户姓名或手机号`);
    const amount = Math.max(0, Math.min(99999999, Number(row.amount) || 0));
    return {
      source_row: Math.max(1, Number(row.source_row) || index + 2),
      visit_date: date,
      coupon_code: cleanText(row.coupon_code, 160),
      customer_name: name || "未命名客户",
      customer_phone: phone,
      service_items: cleanText(row.service_items, 500),
      barber_name: cleanText(row.barber_name, 120),
      technician_name: cleanText(row.technician_name, 120),
      assistant_name: cleanText(row.assistant_name, 120),
      amount,
      payment_summary: cleanText(row.payment_summary, 500),
      package_note: cleanText(row.package_note, 500),
      raw_row: typeof row.raw_row === "object" && row.raw_row ? row.raw_row : {},
    };
  });
}

async function importRows(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  if (!canImport(session)) throw new Error("只有店长或管理员可以导入历史表格");
  const batchId = cleanText(payload.batch_id, 60);
  const filename = cleanText(payload.filename, 240);
  if (!/^[0-9a-f-]{36}$/i.test(batchId) || !filename) throw new Error("导入批次信息无效");
  const rows = normalizeImportRows(payload.rows);
  const response = await rest("rpc/import_frontdesk_records", {
    method: "POST",
    body: JSON.stringify({
      p_batch_id: batchId,
      p_filename: filename,
      p_operator: session.username,
      p_store: selectedStore(session, payload),
      p_rows: rows,
      p_complete: payload.complete === true,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`导入失败 (${response.status}) ${detail.slice(0, 180)}`);
  }
  return await response.json();
}

async function importBatches(session: JsonRecord): Promise<JsonRecord> {
  if (!canImport(session)) throw new Error("只有店长或管理员可以查看导入记录");
  const store = cleanText(session.store, 100);
  const path = withStore(
    "frontdesk_import_batches?select=id,original_filename,total_rows,imported_rows,duplicate_rows,imported_by,store,status,created_at,completed_at&order=created_at.desc&limit=30",
    "store",
    cleanText(session.role, 40) === "admin" ? "" : store,
  );
  return { batches: await restRows(path) };
}

function ledgerDate(value: unknown): string {
  if (value == null || value === "") return "";
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) {
    throw new Error("日期格式错误");
  }
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) throw new Error("日期无效");
  return value;
}

async function ledgerRecords(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const rawPhoneSuffix = cleanText(payload.phone_suffix, 20);
  if (rawPhoneSuffix && !/^\d{4}$/.test(rawPhoneSuffix)) throw new Error("手机号后4位格式错误");
  const rawDate = ledgerDate(payload.business_date);
  const from = ledgerDate(payload.date_from);
  const to = ledgerDate(payload.date_to);
  if ((from || to) && (rawDate || !from || !to)) throw new Error("请选择完整的日期范围");
  if (from > to) throw new Error("结束日期不能早于开始日期");
  const phoneSuffixFilter = rawPhoneSuffix
    ? `&customer_phone=ilike.${encodeURIComponent(`*${rawPhoneSuffix}`)}`
    : "";
  const dateFilter = (column: string) => {
    if (rawDate) return `&${column}=eq.${rawDate}`;
    return from ? `&${column}=gte.${from}&${column}=lte.${to}` : "";
  };
  // Page dated searches in a stable order. Keep the undated overview bounded.
  const readLedger = (path: string) => (from || rawDate) ? readCustomerPages(path) : restRows(`${path}&limit=1000`);
  const importedPath = withStore(
    `frontdesk_import_records?select=id,visit_date,customer_name,customer_phone,service_items,barber_name,technician_name,assistant_name,amount,payment_summary,package_note,source_file,updated_by,created_at,updated_at&order=visit_date.desc,created_at.desc,id.asc${phoneSuffixFilter}${dateFilter("visit_date")}`,
    "store",
    store,
  );
  const receptionPath = withStore(
    `frontdesk_today_customers?select=id,business_date,customer_name,customer_phone,barber_name,technician_name,assistant_name,arrival_time,visit_source,service_intent,amount,payment_summary,reception_notes,status,is_new_customer,shampoo_qualified,created_by,updated_by,created_at,updated_at&order=business_date.desc,arrival_time.desc.nullslast,created_at.desc,id.asc${phoneSuffixFilter}${dateFilter("business_date")}`,
    "store",
    store,
  );
  const [imported, reception] = await Promise.all([
    readLedger(importedPath),
    readLedger(receptionPath),
  ]);
  const rows = [
    ...imported.map((row) => ({
      record_id: row.id,
      row_type: "imported",
      source: "历史导入",
      business_date: row.visit_date,
      arrival_time: "",
      customer_name: row.customer_name,
      customer_phone: cleanPhone(row.customer_phone),
      service_items: row.service_items,
      barber_name: row.barber_name,
      technician_name: row.technician_name,
      assistant_name: row.assistant_name,
      amount: Number(row.amount) || 0,
      payment_summary: row.payment_summary,
      package_note: row.package_note,
      status: "已导入",
      notes: "",
      is_new_customer: false,
      shampoo_qualified: false,
      source_detail: row.source_file,
      updated_by: row.updated_by,
      created_at: row.created_at,
      updated_at: row.updated_at || row.created_at,
    })),
    ...reception.map((row) => ({
      record_id: row.id,
      row_type: "today",
      source: "当日接待",
      business_date: row.business_date,
      arrival_time: cleanText(row.arrival_time, 8),
      customer_name: row.customer_name,
      customer_phone: cleanPhone(row.customer_phone),
      service_items: row.service_intent,
      barber_name: row.barber_name,
      technician_name: row.technician_name,
      assistant_name: row.assistant_name,
      amount: Number(row.amount) || 0,
      payment_summary: row.payment_summary,
      package_note: "",
      status: row.status,
      notes: row.reception_notes,
      visit_source: row.visit_source,
      is_new_customer: row.is_new_customer === true,
      shampoo_qualified: row.shampoo_qualified === true,
      created_by: row.created_by,
      updated_by: row.updated_by,
      source_detail: "独立接待信息",
      created_at: row.created_at,
      updated_at: row.updated_at,
    })),
  ].sort((a, b) =>
    `${b.business_date || ""} ${b.arrival_time || ""} ${b.updated_at || ""}`
      .localeCompare(`${a.business_date || ""} ${a.arrival_time || ""} ${a.updated_at || ""}`)
  );
  return {
    store,
    rows,
    imported_count: imported.length,
    today_count: reception.length,
    phone_suffix: rawPhoneSuffix,
    business_date: rawDate,
    ...(from ? { date_from: from, date_to: to } : {}),
    original_customer_profiles_untouched: true,
  };
}

async function saveLedgerRecord(payload: JsonRecord, session: JsonRecord): Promise<JsonRecord> {
  const store = selectedStore(session, payload);
  if (!store) throw new Error("请先选择分店");
  const rowType = cleanText(payload.row_type, 20);
  const id = cleanText(payload.record_id, 80);
  if (!id || !["today", "imported"].includes(rowType)) throw new Error("台账记录无效");
  const common = {
    barber_name: cleanText(payload.barber_name, 120),
    technician_name: cleanText(payload.technician_name, 120),
    assistant_name: cleanText(payload.assistant_name, 120),
    amount: frontdeskAmount(payload.amount),
    payment_summary: cleanText(payload.payment_summary, 500),
    updated_by: cleanText(session.username, 80),
    updated_at: new Date().toISOString(),
  };
  const path = rowType === "today"
    ? `frontdesk_today_customers?id=eq.${encodeURIComponent(id)}&store=eq.${encodeURIComponent(store)}`
    : `frontdesk_import_records?id=eq.${encodeURIComponent(id)}&store=eq.${encodeURIComponent(store)}`;
  const body = rowType === "today"
    ? { ...common, service_intent: cleanText(payload.service_items, 500), reception_notes: cleanText(payload.notes, 800) }
    : { ...common, service_items: cleanText(payload.service_items, 500) };
  const response = await rest(path, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`台账保存失败 (${response.status})`);
  const saved = await response.json();
  if (!Array.isArray(saved) || saved.length !== 1) throw new Error("台账记录不存在或已变化");
  return { saved: true, row_type: rowType, record_id: id, original_sources_untouched: true };
}

function adminStore(admin: JsonRecord, payload: JsonRecord): string {
  const ownStore = cleanText(admin.store, 100);
  if (cleanText(admin.role, 40) === "store_admin") return ownStore;
  return cleanText(payload.store, 100);
}

async function frontdeskAdminOverview(payload: JsonRecord): Promise<JsonRecord> {
  const admin = await requireFrontdeskAdmin(payload);
  const stores = await availableStores(admin);
  const store = adminStore(admin, payload) || stores[0] || "";
  if (!store || !stores.includes(store)) throw new Error("请选择有效门店");
  const accountPath = `staff?select=id,username,role,position,store,active,employment_status,created_at&position=ilike.${encodeURIComponent("*前台*")}&store=eq.${encodeURIComponent(store)}&order=employment_status.asc,username.asc&limit=300`;
  const sessionPath = `frontdesk_sessions?select=token_hash,username,role,position,store,created_at,last_used_at,expires_at&store=eq.${encodeURIComponent(store)}&order=last_used_at.desc&limit=300`;
  const batchPath = `frontdesk_import_batches?select=id,original_filename,total_rows,imported_rows,duplicate_rows,imported_by,store,status,created_at,completed_at&store=eq.${encodeURIComponent(store)}&order=created_at.desc&limit=30`;
  const [accounts, sessions, batches, ledger] = await Promise.all([
    restRows(accountPath),
    restRows(sessionPath),
    restRows(batchPath),
    ledgerRecords({ store }, { username: admin.username, role: admin.role, store: cleanText(admin.role, 40) === "store_admin" ? store : "" }),
  ]);
  return {
    role: admin.role,
    stores,
    store,
    accounts,
    sessions,
    batches,
    ledger_rows: (ledger.rows as JsonRecord[]).slice(0, 100),
    counts: {
      pending_accounts: accounts.filter((row) => cleanText(row.employment_status, 40) === "pending").length,
      active_accounts: accounts.filter((row) => cleanText(row.employment_status, 40) === "active" && row.active !== false).length,
      active_sessions: sessions.length,
      ledger_rows: (ledger.rows as JsonRecord[]).length,
    },
  };
}

async function revokeFrontdeskSession(payload: JsonRecord): Promise<JsonRecord> {
  const admin = await requireFrontdeskAdmin(payload);
  const tokenHash = cleanText(payload.session_id, 128);
  if (!tokenHash) throw new Error("请选择要退出的前台设备");
  const store = adminStore(admin, payload);
  const rows = await restRows(`frontdesk_sessions?select=token_hash,store&token_hash=eq.${encodeURIComponent(tokenHash)}&limit=1`);
  const row = rows[0];
  if (!row || (cleanText(admin.role, 40) === "store_admin" && cleanText(row.store, 100) !== store)) {
    throw new Error("无权退出该前台设备");
  }
  const response = await rest(`frontdesk_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`, {
    method: "DELETE", headers: { Prefer: "return=representation" },
  });
  if (!response.ok) throw new Error(`设备退出失败 (${response.status})`);
  return { revoked: true };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 200, headers: cors });
  if (request.method !== "POST") return json({ error: "POST required" }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "service not configured" }, 503);
  let payload: JsonRecord;
  try { payload = await request.json(); } catch { return json({ error: "请求格式错误" }, 400); }
  const operation = cleanText(payload.operation, 40);
  try {
    if (operation === "registration_options") return json(await registrationOptions());
    if (operation === "register") return json(await registerFrontdesk(payload));
    if (operation === "login") return json(await login(payload));
    if (operation === "logout") return json(await logout(payload));
    if (operation === "admin_overview") return json(await frontdeskAdminOverview(payload));
    if (operation === "admin_revoke_session") return json(await revokeFrontdeskSession(payload));
    const session = await requireSession(payload);
    if (operation === "session") return json({ user: await sessionUser(session), expires_at: session.expires_at });
    if (operation === "dashboard") return json(await encodeReadSync(payload.read_sync, await dashboard(payload, session)));
    if (operation === "business_details") return json(await businessDetails(payload, session));
    if (operation === "today_customer_save") return json(await saveTodayCustomer(payload, session));
    if (operation === "today_mark_new_customer") return json(await markNewCustomer(payload, session));
    if (operation === "today_mark_shampoo_qualified") return json(await markShampooQualified(payload, session));
    if (operation === "today_customer_delete") return json(await deleteTodayCustomer(payload, session));
    if (operation === "customer_search") return json(await customerSearch(payload, session));
    if (operation === "customer_detail") return json(await customerDetail(payload, session));
    if (operation === "import_rows") return json(await importRows(payload, session));
    if (operation === "import_batches") return json(await importBatches(session));
    if (operation === "ledger_records") {
      const data = await ledgerRecords(payload, session);
      // Suffix lookups and undated, multi-day client histories are always live.
      return json(data.business_date && !data.phone_suffix ? await encodeReadSync(payload.read_sync, data) : data);
    }
    if (operation === "ledger_record_save") return json(await saveLedgerRecord(payload, session));
    if (operation === "shampoo_qualification_stats") return json(await shampooQualificationStats(payload, session));
    return json({ error: "不支持的操作" }, 400);
  } catch (error) {
    const message = (error as Error).message || "请求失败";
    const authError = /登录|账号|密码|权限|过期/.test(message);
    return json({ error: message }, authError ? 403 : 400);
  }
});
