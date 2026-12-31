// Synthetic data only. No network, host volumes, persistent database or API keys.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const name = 'mgj-history-test-' + randomUUID();
const docker = (args, input) => execFileSync('docker', args, {
  input, encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'],
}).trim();
const sql = input => docker(['exec', '-i', '-e', 'PGOPTIONS=-c statement_timeout=5000 -c lock_timeout=500',
  name, 'psql', '-XqAtw', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input);
const migration = file => readFileSync(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');
const json = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
const store = '自由手艺人', other = '向里造型';
const rpc = 'public.mgj_reconcile_profile_history';
const profiles = () => JSON.parse(sql('select jsonb_agg(p order by id) from customer_profiles p;'));
const sources = () => sql(`
  select jsonb_agg(d order by shop_name) from mgj_daily_consumption d;
  select jsonb_agg(b order by shop) from fixture_details b;`);
let started = false;
try {
  docker(['run', '-d', '--rm', '--pull=never', '--name', name, '--network=none',
    '--tmpfs', '/var/lib/postgresql/data:rw', '--memory=320m', '--cpus=1', '--pids-limit=100',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17']);
  started = true;
  for (let i = 0; ; i++) {
    try { docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); break; }
    catch (e) {
      if (i >= 100) throw e;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
  }
  sql('create role anon; create role authenticated; create role service_role bypassrls;');
  sql(migration('20260927141046_frontdesk_daily_consumption_snapshot.sql'));
  sql(`
    create table customer_profiles (
      id bigint primary key, name text not null, phone text unique not null, shop_name text not null,
      service_history jsonb default '[]', last_visit_date text, last_updated timestamptz default now(),
      total_visits integer default 37, total_consumption numeric default 123.45,
      notes text default 'retained', card_packages jsonb default '[{"left":4}]', barber_name text default 'existing'
    );
    grant select, update(service_history, last_visit_date, last_updated) on customer_profiles to service_role;
    revoke insert, update on mgj_daily_consumption from service_role;
    create table fixture_details(shop text, day date, bills jsonb, changed boolean default false, primary key(shop,day));
    create function public.mgj_read_business_details(p_shop text,p_day date) returns jsonb
      language sql stable security definer set search_path='' as $$
        select jsonb_build_object('available', d.shop is not null, 'shop', p_shop, 'date', p_day,
          'source_scope', 'project_consumption', 'source_list_changed', d.changed,
          'bills', coalesce(d.bills,'[]'::jsonb))
        from (values(1)) as base(i) left join public.fixture_details d on d.shop=p_shop and d.day=p_day;
      $$;
    revoke all on function public.mgj_read_business_details(text,date) from public;
    grant execute on function public.mgj_read_business_details(text,date) to service_role;
  `);
  sql(migration('20261231032344_mgj_reconcile_profile_history.sql'));
  const day = sql("select (now() at time zone 'Asia/Shanghai')::date;");
  const call = (shop = store, role = 'service_role') => JSON.parse(sql(
    `set role ${role}; select ${rpc}('${shop}', date '${day}');`));
  assert.equal(sql(`select prosecdef from pg_proc where oid='${rpc}(text,date)'::regprocedure;`), 'f');
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_function_privilege('${role}','${rpc}(text,date)','execute');`), 'f');
    assert.throws(() => call(store, role), /permission denied for function mgj_reconcile_profile_history/);
  }
  for (const scope of ["'无效门店', date '" + day + "'", "'向里造型', null",
    "'向里造型', date '" + day + "'-1", "'自由手艺人', date '" + day + "'+1"]) {
    assert.throws(() => sql(`set role service_role; select ${rpc}(${scope});`), /invalid reconciliation scope/);
  }
  console.log('PASS invoker only, browser roles denied, only known shop and Shanghai today accepted');

  // Customer 1 has a prior bill and a fresh bill; 2 has a real zero-cent bill.
  const service = (id, overrides = {}) => ({
    source_id: String(900000000 + id), bill_no: 'X' + (26000000000 + id),
    shop_name: store, service_date: day, service_time: '17:49',
    customer_phone: String(13000000000 + id), customer_name: '合成测试' + id,
    items: [{name: '测试项目'}], staff: ['测试员工'], service_types: [],
    amount: id === 2 ? 0 : 32.17, ...overrides,
  });
  const detail = s => {
    const cents = Math.round(100 * s.amount);
    return {
      shop_id: s.shop_name === store ? '1009951' : '1837032',
      source_bill_id: s.source_id, business_date: s.service_date, source_scope_verified: true,
      source_type: s.amount === 0 ? 4 : 0, source_status: 0,
      source_bill_amount_cents: cents, source_posted_amount_cents: cents,
      items: [{item_name: s.items[0].name, amount_cents: cents}],
      payments: [{amount_cents: cents, known:true}], gaps: [],
    };
  };
  const rows = [
    service(1), service(2), service(3), service(4, {customer_name:'不同名'}),
    service(5, {customer_phone:''}), service(6), service(7), service(8),
    service(9), service(10), service(11), service(13),
  ];
  const bills = rows.map(detail);
  bills[7].payments[0].amount_cents++; // Does not balance.
  bills[8].source_bill_amount_cents++;
  bills[9].source_status = 99;
  const existing = [{date:'2025-01-01', time:'17:00', source_id:'50001',
    shop:store, amount:12, items:[{name:'保留项目'}], comment:'retained'}];
  const prior = (id, data) => json([{date:'2025-01-01', time:'17:49', shop:store, amount:service(id).amount, ...data}]);
  const secondStore = [service(12, {shop_name:other})];
  sql(`
    insert into customer_profiles(id, name, phone, shop_name, service_history, last_visit_date)
      select n, '合成测试' || n, (13000000000+n)::text,
        case when n in (3,12) then '${other}' else '${store}' end,
        case n when 1 then ${json(existing)}
          when 6 then ${prior(6,{source_id:service(6).source_id})}
          when 7 then ${prior(7,{bill_no:service(7).bill_no})}
          when 14 then ${prior(13,{id:service(13).source_id})}
          else '[]'::jsonb end, '2025-01-01 17:00'
      from generate_series(1,16) n where n <> 11;
    insert into mgj_daily_consumption values
      ('${store}', '${day}', ${json(rows)}, now()),
      ('${other}', '${day}', ${json(secondStore)}, now());
    insert into fixture_details values ('${other}', '${day}', ${json(secondStore.map(detail))}, false);`);
  const before = profiles();
  assert.equal(call().added, 0);
  assert.deepEqual(profiles(), before, 'no snapshot, no write');
  sql(`insert into fixture_details values ('${store}', '${day}', ${json(bills)}, true);`);
  assert.equal(call().added, 0);
  assert.deepEqual(profiles(), before, 'stale snapshot, no write');
  sql(`update fixture_details set changed=false where shop='${store}';`);
  console.log('PASS missing and stale details defer without touching either store');

  const sourceBefore = sources();
  const check = (shop, expected, ids, originals) => {
    const result = call(shop);
    assert.ok(Number.isInteger(result.scanned) && result.scanned >= ids.length);
    assert.equal(result.added, ids.length);
    assert.equal(result.profiles, ids.length);
    const after = profiles();
    assert.equal(after.length, originals.length, 'no new customer');
    for (const [index, row] of after.entries()) {
      const previous = originals[index];
      if (!ids.includes(row.id)) {
        assert.deepEqual(row, previous, 'unchanged profile ' + previous.id);
        continue;
      }
      const {service_history:history, last_updated, last_visit_date, ...protectedFields} = row;
      assert.deepEqual({...previous, ...protectedFields}, previous, 'identity, totals and cards unchanged');
      const s = expected.find(item => item.customer_phone === row.phone);
      assert.equal(last_visit_date, day + ' ' + s.service_time);
      assert.notEqual(last_updated, previous.last_updated);
      assert.equal(history.length, previous.service_history.length + 1);
      assert.deepEqual(history.filter(entry => entry.source_id !== s.source_id), previous.service_history);
      const item = history.find(entry => entry.source_id === s.source_id);
      assert.ok(item);
      assert.deepEqual([item.bill_no, item.shop, item.date, item.time, item.amount, item.staff, item.items[0].name],
        [s.bill_no, shop, day, s.service_time, s.amount, s.staff, s.items[0].name]);
    }
    assert.equal(call(shop).added, 0);
    assert.deepEqual(profiles(), after, 'second pass is a no-op, including timestamps');
    assert.equal(sources(), sourceBefore);
    return after;
  };
  const first = check(store, rows, [1,2], before);
  check(other, secondStore, [12], first);
  console.log('PASS two stores, cents and zero, exact identity, bill dedupe, no new profiles, totals and sources unchanged');

  const [start, outside] = JSON.parse(sql(`select jsonb_build_array(
    greatest(date '${day}'-6, date '2026-01-01'), greatest(date '${day}'-6, date '2026-01-01')-1);`));
  for (const [id, date] of [[15, start], [16, outside]]) {
    const entry = service(id, {service_date:date});
    sql(`
      insert into mgj_daily_consumption values ('${store}', '${date}', ${json([entry])}, now());
      insert into fixture_details values ('${store}', '${date}', ${json([detail(entry)])}, false);`);
  }
  const beforeRetry = profiles();
  assert.equal(call().added, 1);
  const retried = profiles();
  assert.equal(retried.find(p => p.id === 15).service_history[0].date, start);
  assert.deepEqual(retried.filter(p => p.id !== 15), beforeRetry.filter(p => p.id !== 15));
  assert.equal(call().added, 0);
  console.log('PASS retry includes first eligible day but never the preceding day');
} finally {
  if (started) docker(['rm', '--force', name]);
}
