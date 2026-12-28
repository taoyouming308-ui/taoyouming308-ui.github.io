-- REVIEW CANDIDATE ONLY; NOT APPROVED FOR PRODUCTION
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $scope_guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.mgj_ingest_business_details(text,date,timestamp with time zone,jsonb)') AND md5(pg_get_functiondef(p.oid))='f1021275c88dc2d8c9d657ce23920727' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: public.mgj_ingest_business_details'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.mgj_read_business_details(text,date)') AND md5(pg_get_functiondef(p.oid))='852f54865aa0172f46ba5145181bd564' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: public.mgj_read_business_details'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.zysyr_fill_daily_sheet_blanks(uuid,uuid,uuid,uuid,date,integer)') AND md5(pg_get_functiondef(p.oid))='4dbed152db6f8bed7437773d87e404c6' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: public.zysyr_fill_daily_sheet_blanks'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('zysyr_daily_electronic_private.apply_daily_autofill(text,date,uuid,integer,uuid)') AND md5(pg_get_functiondef(p.oid))='a7d4f32070223a689a87772d02681bc2' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: zysyr_daily_electronic_private.apply_daily_autofill'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('zysyr_daily_electronic_private.ingest_daily_electronic_source(uuid,uuid,date,text,timestamp with time zone,jsonb)') AND md5(pg_get_functiondef(p.oid))='d0f01b6ec09a0f43abfb26b912003ead' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: zysyr_daily_electronic_private.ingest_daily_electronic_source'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('zysyr_daily_electronic_private.read_daily_electronic_source(uuid,uuid,date,date,text,uuid)') AND md5(pg_get_functiondef(p.oid))='978924a381f3fa3bd68cd0dd51fe1f0b' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: zysyr_daily_electronic_private.read_daily_electronic_source'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.zysyr_correct_daily_draft_from_source(uuid,uuid,uuid,uuid,date,integer,text,uuid[])') AND md5(pg_get_functiondef(p.oid))='2db3566a22dcdb17ecb5cb91b59c7cc5' AND p.proowner::regrole::text='postgres' AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres}' AND p.prosecdef IS TRUE) THEN RAISE EXCEPTION 'CROSS_YEAR_GUARD_CHANGED: public.zysyr_correct_daily_draft_from_source'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mgj_business_detail_snapshots'::regclass AND conname='mgj_business_detail_snapshots_business_date_check' AND pg_get_constraintdef(oid)='CHECK (((business_date >= ''2026-01-01''::date) AND (business_date < ''2028-01-01''::date)))' AND convalidated) THEN RAISE EXCEPTION 'CROSS_YEAR_CONSTRAINT_CHANGED: mgj_business_detail_snapshots_business_date_check'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.zysyr_daily_electronic_snapshots'::regclass AND conname='zysyr_daily_electronic_snapshots_business_date_check' AND pg_get_constraintdef(oid)='CHECK (((business_date >= ''2026-01-01''::date) AND (business_date <= ''2027-12-31''::date)))' AND convalidated) THEN RAISE EXCEPTION 'CROSS_YEAR_CONSTRAINT_CHANGED: zysyr_daily_electronic_snapshots_business_date_check'; END IF;
 IF EXISTS(SELECT 1 FROM public.mgj_business_detail_snapshots WHERE business_date>=DATE '2027-01-01') OR EXISTS(SELECT 1 FROM public.zysyr_daily_electronic_snapshots WHERE business_date>=DATE '2027-01-01') OR EXISTS(SELECT 1 FROM public.zysyr_daily_sheet_drafts WHERE report_date>=DATE '2027-01-01') THEN RAISE EXCEPTION 'ROLLBACK_REFUSED_2027_DATA_EXISTS'; END IF;
END;
$scope_guard$;
CREATE OR REPLACE FUNCTION public.mgj_ingest_business_details(p_shop text, p_day date, p_fetched_at timestamp with time zone, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
 expected_shop text; n integer; b jsonb; r jsonb; k text; v jsonb;
 live_services jsonb; expected_ids text[]; actual_ids text[]; sha text; sid uuid; existing boolean;
 old_time timestamptz; old_id uuid; source_amount numeric; posted numeric;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED'; end if;
 expected_shop:=case p_shop when '自由手艺人' then '1009951' when '向里造型' then '1837032' end;
 if expected_shop is null or p_day is null or p_day<date '2026-01-01' or p_day>date '2026-12-31'
 or p_day>(now() at time zone 'Asia/Shanghai')::date
 or p_fetched_at is null or p_fetched_at>now()+interval '10 seconds' or p_fetched_at<now()-interval '2 minutes'
 or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>2097152
 or p_payload->>'contract_version' is distinct from 'mgj-business-day-v1'
 or p_payload->>'shop_id' is distinct from expected_shop or p_payload->>'business_date' is distinct from p_day::text
 or p_payload->>'source_scope' is distinct from 'project_consumption'
 or jsonb_typeof(p_payload->'bills') is distinct from 'array'
 then raise exception 'BUSINESS_INVALID_SCOPE'; end if;
 n:=jsonb_array_length(p_payload->'bills');
 if n>1000 then raise exception 'BUSINESS_TOO_LARGE'; end if;
 -- Stable complete source list already verified by the existing signed sync.
 select services into live_services from public.mgj_daily_consumption
 where shop_name=p_shop and business_date=p_day for share;
 if live_services is null then raise exception 'BUSINESS_LIST_MISSING'; end if;
 select coalesce(array_agg(x->>'source_id' order by x->>'source_id'),'{}') into expected_ids
 from jsonb_array_elements(live_services) x;
 select coalesce(array_agg(x->>'source_bill_id' order by x->>'source_bill_id'),'{}') into actual_ids
 from jsonb_array_elements(p_payload->'bills') x;
 if expected_ids is distinct from actual_ids or cardinality(actual_ids)<>(select count(distinct x) from unnest(actual_ids)x)
 then raise exception 'BUSINESS_INCOMPLETE_OR_DUPLICATE'; end if;
 for b in select value from jsonb_array_elements(p_payload->'bills') loop
  if b->>'contract_version' is distinct from 'mgj-business-detail-v1'
  or b->>'shop_id' is distinct from expected_shop or b->>'business_date' is distinct from p_day::text
  or b->'source_scope_verified' is distinct from 'true'::jsonb
  or b->'report_ready' is distinct from 'false'::jsonb
  or jsonb_typeof(b->'items') is distinct from 'array'
  or jsonb_typeof(b->'payments') is distinct from 'array'
  or jsonb_typeof(b->'employee_allocations') is distinct from 'array'
  or jsonb_typeof(b->'gaps') is distinct from 'array'
  then raise exception 'BUSINESS_INVALID_BILL'; end if;
  posted:=(b->>'source_posted_amount_cents')::numeric;
  select (x->>'amount')::numeric*100 into source_amount from jsonb_array_elements(live_services)x
  where x->>'source_id'=b->>'source_bill_id';
  if posted is null or source_amount is null or posted<>source_amount then raise exception 'BUSINESS_POSTED_AMOUNT_MISMATCH'; end if;
  -- Integer cents and bounded arrays protect server-side aggregation from truncation/NaN.
  for r in select value from jsonb_array_elements(b->'items')
   union all select value from jsonb_array_elements(b->'payments')
   union all select value from jsonb_array_elements(b->'employee_allocations')
   union all select b loop
   if jsonb_typeof(r)<>'object' then raise exception 'BUSINESS_INVALID_ROW'; end if;
   for k,v in select key,value from jsonb_each(r) loop
    if k like '%\_cents' escape '\' and v<>'null'::jsonb then
     if jsonb_typeof(v)<>'number' or v::text !~ '^-?[0-9]+$' or abs((v::text)::numeric)>9007199254740991
     then raise exception 'BUSINESS_INVALID_CENTS'; end if;
    end if;
   end loop;
  end loop;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended('mgj_business:'||p_shop||':'||p_day,0));
 select last_seen_at,snapshot_id into old_time,old_id from public.mgj_business_detail_heads
 where shop_name=p_shop and business_date=p_day;
 if old_time is not null and old_time>p_fetched_at then
  return jsonb_build_object('accepted',false,'reason','older_snapshot','snapshot_id',old_id,'formal_ledger_amount_changed',false);
 end if;
 sha:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 select id into sid from public.mgj_business_detail_snapshots where shop_name=p_shop and business_date=p_day and source_sha256=sha;
 existing:=sid is not null;
 if sid is null then
  insert into public.mgj_business_detail_snapshots(shop_name,business_date,source_count,source_sha256,payload,fetched_at)
  values(p_shop,p_day,n,sha,p_payload,p_fetched_at) returning id into sid;
 end if;
 insert into public.mgj_business_detail_heads values(p_shop,p_day,sid,p_fetched_at)
 on conflict(shop_name,business_date) do update set snapshot_id=excluded.snapshot_id,last_seen_at=excluded.last_seen_at;
 return jsonb_build_object('accepted',true,'snapshot_id',sid,'source_sha256',sha,'source_count',n,
 'shop',p_shop,'date',p_day,'source_scope','project_consumption','deduplicated',existing,
 'stage','business_details','report_ready',false,'formal_ledger_amount_changed',false);
end $function$;
CREATE OR REPLACE FUNCTION public.mgj_read_business_details(p_shop text, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare s public.mgj_business_detail_snapshots; last_seen timestamptz; current_list jsonb; snapshot_ids text[]; current_ids text[]; changed boolean;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'BUSINESS_SERVICE_REQUIRED'; end if;
 if p_shop not in ('自由手艺人','向里造型') or p_shop is null or p_day is null
 or p_day<date '2026-01-01' or p_day>date '2026-12-31' then raise exception 'BUSINESS_INVALID_SCOPE'; end if;
 select x.* into s from public.mgj_business_detail_heads h
 join public.mgj_business_detail_snapshots x on x.id=h.snapshot_id
 where h.shop_name=p_shop and h.business_date=p_day;
 if s.id is null then return jsonb_build_object('available',false,'shop',p_shop,'date',p_day,'bills','[]'::jsonb,'report_ready',false); end if;
 select h.last_seen_at into last_seen from public.mgj_business_detail_heads h where h.shop_name=p_shop and h.business_date=p_day;
 select services into current_list from public.mgj_daily_consumption where shop_name=p_shop and business_date=p_day;
 select array_agg(x->>'source_bill_id' order by x->>'source_bill_id') into snapshot_ids from jsonb_array_elements(s.payload->'bills')x;
 select array_agg(x->>'source_id' order by x->>'source_id') into current_ids from jsonb_array_elements(current_list)x;
 changed:=current_list is null or snapshot_ids is distinct from current_ids or exists(
 select 1 from jsonb_array_elements(s.payload->'bills')b join jsonb_array_elements(current_list)x on x->>'source_id'=b->>'source_bill_id'
 where (b->>'source_posted_amount_cents')::numeric is distinct from (x->>'amount')::numeric*100);
 return jsonb_build_object('available',true,'shop',p_shop,'date',p_day,'snapshot_id',s.id,'source_sha256',s.source_sha256,
 'source_count',s.source_count,'source_scope',s.source_scope,'fetched_at',last_seen,
 'source_list_changed',changed,'bills',s.payload->'bills','report_ready',false);
end $function$;
CREATE OR REPLACE FUNCTION public.zysyr_fill_daily_sheet_blanks(p_company_id uuid, p_store_id uuid, p_actor_user_id uuid, p_draft_id uuid, p_day date, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 shop text;
begin
 if current_setting('role',true) is distinct from 'service_role' then
  raise exception using errcode='42501',message='AUTOFILL_SERVICE_REQUIRED';
 end if;
 if p_draft_id is null or p_actor_user_id is null or p_expected_revision is null or p_expected_revision<0 then
  raise exception using errcode='22023',message='AUTOFILL_SCOPE_INVALID';
 end if;
 perform zysyr_private.assert_finance_scope(p_actor_user_id,p_company_id,p_store_id,'daily_report.write');
 if p_company_id='02463a53-dfdb-4291-b04d-dd1d85f9d998'::uuid then
  shop:=case p_store_id
   when 'ea7e281f-a254-4664-bb03-cf1acf48d79d'::uuid then '自由手艺人'
   when '8d057980-ff8f-4b2c-9c7f-4dd23a568f35'::uuid then '向里造型'
  end;
 end if;
 if shop is null then
  return jsonb_build_object('status','store_not_connected','automatic_posting_enabled',false);
 end if;
 if p_day is null or p_day<date '2026-01-01' or p_day>date '2026-12-31'
  or p_day>(now() at time zone 'Asia/Shanghai')::date then
  return jsonb_build_object('status','date_not_supported','automatic_posting_enabled',false);
 end if;
 return zysyr_daily_electronic_private.apply_daily_autofill(shop,p_day,p_draft_id,p_expected_revision,p_actor_user_id);
end
$function$;
CREATE OR REPLACE FUNCTION zysyr_daily_electronic_private.apply_daily_autofill(p_shop text, p_day date, p_draft_id uuid, p_expected_revision integer, p_actor_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 company uuid:='02463a53-dfdb-4291-b04d-dd1d85f9d998'; store uuid;
 earned_card numeric; source jsonb; cash_projection jsonb; cells jsonb; gaps jsonb; sid uuid; draft public.zysyr_daily_sheet_drafts;
 conflicts jsonb; before_data jsonb; after_data jsonb; cell jsonb; result jsonb; n integer:=0; is_new boolean:=false;
 fill_blanks boolean:=p_draft_id is not null;
 filled integer:=0;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'AUTOFILL_SERVICE_REQUIRED'; end if;
 store:=case p_shop when '自由手艺人' then 'ea7e281f-a254-4664-bb03-cf1acf48d79d'::uuid
   when '向里造型' then '8d057980-ff8f-4b2c-9c7f-4dd23a568f35'::uuid end;
 if store is null or p_day is null or p_day<date '2026-01-01' or p_day>date '2026-12-31'
  or p_day>(now() at time zone 'Asia/Shanghai')::date then raise exception 'AUTOFILL_SCOPE_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended('daily_autofill:'||store||':'||p_day,0));
 if zysyr_private.period_is_locked(company,store,p_day) then return jsonb_build_object('status','period_locked','automatic_posting_enabled',false); end if;
 if exists(select 1 from public.zysyr_daily_sheet_drafts d where d.company_id=company and d.store_id=store
   and d.report_date=p_day and d.status='confirmed') then return jsonb_build_object('status','confirmed_preserved','automatic_posting_enabled',false); end if;
 source:=public.mgj_read_business_details(p_shop,p_day);
 if source->'available' is distinct from 'true'::jsonb or source->'source_list_changed' is distinct from 'false'::jsonb
 then return jsonb_build_object('status','source_unavailable_or_changed','automatic_posting_enabled',false); end if;
 sid:=(source->>'snapshot_id')::uuid;
 cash_projection:=zysyr_daily_electronic_private.cash_receipt_projection(company,store,p_day);
 if (select count(*) from public.zysyr_daily_sheet_drafts d where d.company_id=company and d.store_id=store
  and d.report_date=p_day and d.status='draft')>1 then return jsonb_build_object('status','multiple_drafts_preserved','automatic_posting_enabled',false); end if;
 select * into draft from public.zysyr_daily_sheet_drafts d where d.company_id=company and d.store_id=store
  and d.report_date=p_day and d.status='draft' for update;
 -- Recheck after waiting on an existing row lock: finance may have confirmed it.
 if exists(select 1 from public.zysyr_daily_sheet_drafts d where d.company_id=company and d.store_id=store
   and d.report_date=p_day and d.status='confirmed') then return jsonb_build_object('status','confirmed_preserved','automatic_posting_enabled',false); end if;
 -- A user action must target the exact open draft and revision.
 if fill_blanks then
  if draft.id is distinct from p_draft_id or draft.edit_revision is distinct from p_expected_revision then
   return jsonb_build_object('status','draft_changed','automatic_posting_enabled',false);
  end if;
  if zysyr_private.period_is_locked(company,store,p_day) then
   return jsonb_build_object('status','period_locked','automatic_posting_enabled',false);
  end if;
  if exists(select 1 from public.zysyr_daily_reports r where r.company_id=company and r.store_id=store
   and r.report_date=p_day and r.status in('submitted','approved')) then
   return jsonb_build_object('status','confirmed_preserved','automatic_posting_enabled',false);
  end if;
 end if;
 -- Only the user action can reuse a completely empty manual template.
 -- Legacy numeric or renamed rows must keep their original coordinate system.
 if draft.id is not null and draft.ocr_model not in('frontdesk-autofill-v1','frontdesk-autofill-v2')
  and (not fill_blanks or draft.ocr_model <> 'manual-entry-v1'
   or exists(select 1 from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id
    and (c.manual_override or c.ocr_numeric is not null or c.corrected_numeric is not null
     or nullif(btrim(c.ocr_text),'') is not null or nullif(btrim(c.manual_text),'') is not null
     or c.row_label_source_method='manual'))) then
  return jsonb_build_object('status','manual_draft_preserved','draft_id',draft.id,'needs_finance_review',true,'automatic_posting_enabled',false);
 end if;
 -- Source-head triggers cannot silently upgrade an existing old mapping.
 if pg_trigger_depth()>0 and draft.id is not null
  and (select e.mapping_version from public.zysyr_daily_autofill_events e
       where e.draft_id=draft.id order by e.revision desc limit 1) is distinct from 'frontdesk-autofill-v10'
 then return jsonb_build_object('status','mapping_upgrade_requires_review','draft_id',draft.id,
  'automatic_posting_enabled',false,'formal_ledger_amount_changed',false); end if;
 if not fill_blanks and sid=(select e.snapshot_id from public.zysyr_daily_autofill_events e where e.draft_id=draft.id order by e.revision desc limit 1) and draft.ocr_model='frontdesk-autofill-v2' and (select e.mapping_version from public.zysyr_daily_autofill_events e where e.draft_id=draft.id order by e.revision desc limit 1)='frontdesk-autofill-v10'
  and draft.ocr_raw_result#>'{autofill,cash_receipts}' is not distinct from cash_projection->'metadata'
 then return jsonb_build_object('status','already_applied','draft_id',draft.id,'automatic_posting_enabled',false); end if;
 cells:=zysyr_daily_electronic_private.autofill_cells(source);
 -- One writer, one immutable before/after event. Replacement by exact cell key
 -- avoids two projections double-counting project payment channels.
 if cash_projection->'available'='true'::jsonb then
  select coalesce(jsonb_agg(x),'[]'::jsonb) into cells from jsonb_array_elements(cells)x
   where not exists(select 1 from jsonb_array_elements(cash_projection->'cells')c
    where c->>'section_code'=x->>'section_code' and c->>'row_key'=x->>'row_key' and c->>'column_code'=x->>'column_code');
  cells:=cells||(cash_projection->'cells');
 end if;
 -- Daily performance totals include EARNED stylist card performance, not raw cardfee.
 -- External receipts / cash_flow remain unchanged for the monthly income path.
 earned_card:=zysyr_daily_electronic_private.earned_card_total(source);
 select coalesce(jsonb_agg(case when x->>'section_code'='summary' and x->>'column_code' in('actual_total','grand_total')
   or x->>'section_code'='payment' and x->>'column_code'='total'
  then jsonb_set(x,'{value}',coalesce(to_jsonb((x->>'value')::numeric+earned_card),'null'::jsonb)) else x end),'[]'::jsonb)
 into cells from jsonb_array_elements(cells)x;
 cells:=cells||jsonb_build_array(jsonb_build_object('section_code','payment','row_key','payment','row_label','支付',
  'column_code','card_consumption','column_label','卡金消费','row_number',33,'column_number',11,
  'cell_role','payment_card_consumption','value',earned_card));
 if jsonb_array_length(cells)>1000 or exists(select 1 from jsonb_array_elements(cells)x
  where (x->>'row_number')::int>120 or length(x->>'row_label')>120)
 then return jsonb_build_object('status','source_too_large','automatic_posting_enabled',false); end if;
 if fill_blanks then
  -- Keep existing source numbers tied to the evidence displayed alongside them.
  -- When they disagree, the entire operation waits for source reconciliation.
  if exists(select 1 from public.zysyr_daily_sheet_cells c
   left join jsonb_array_elements(cells)x on x->>'section_code'=c.section_code
    and x->>'row_key'=c.row_key and x->>'column_code'=c.column_code
   where c.draft_id=draft.id and not c.manual_override and c.ocr_numeric is not null
    and (c.source_method='frontdesk_autofill' or x is not null)
    and (x->>'value')::numeric is distinct from c.ocr_numeric) then
   return jsonb_build_object('status','source_conflict','draft_id',draft.id,'automatic_posting_enabled',false);
  end if;
  select count(*) into filled from jsonb_array_elements(cells)x where x->>'value' is not null
   and not exists(select 1 from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id
    and c.section_code=x->>'section_code' and c.row_key=x->>'row_key' and c.column_code=x->>'column_code'
    and (c.manual_override or c.ocr_numeric is not null or c.corrected_numeric is not null
     or nullif(btrim(c.ocr_text),'') is not null or nullif(btrim(c.manual_text),'') is not null));
  if filled=0 then
   return jsonb_build_object('status','no_fillable_blanks','draft_id',draft.id,'automatic_posting_enabled',false);
  end if;
  -- The detail route rejects reports at its 1000-row read boundary.
  if (select count(*) from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id)
    + (select count(*) from jsonb_array_elements(cells)x
       where not exists(select 1 from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id
        and c.section_code=x->>'section_code' and c.row_key=x->>'row_key' and c.column_code=x->>'column_code')) >= 1000 then
   return jsonb_build_object('status','source_too_large','automatic_posting_enabled',false);
  end if;
 end if;
 select coalesce(jsonb_agg(distinct g),'[]'::jsonb) into gaps from jsonb_array_elements(source->'bills')b
  cross join lateral jsonb_array_elements(b->'gaps')g;
 gaps:=gaps||coalesce(cash_projection->'gaps','[]'::jsonb);
 if earned_card is null then gaps:=gaps||'["earned_card_performance_unknown"]'::jsonb; end if;
 gaps:=gaps||'["financial_review_required","full_business_totals_not_filled","new_old_customer_counts_unknown"]'::jsonb;
 if exists(select 1 from jsonb_array_elements(cells)x where x->>'cell_role'='staff_value'
  and x->>'column_code' in('dianping_group','douyin','wash_cut_blow','makeup_styling','perm','color','treatment')
  and x->>'value' is null) then gaps:=gaps||'["project_or_platform_assignment_unresolved"]'::jsonb; end if;
 if draft.id is null then
  insert into public.zysyr_daily_sheet_drafts(company_id,store_id,report_date,source_voucher_id,source_sha256,
   ocr_provider,ocr_model,ocr_raw_result,created_by_user_id,updated_by_user_id)
  values(company,store,p_day,null,null,'frontdesk-autofill','frontdesk-autofill-v2','{}',null,null) returning * into draft;
  is_new:=true;
 end if;
 before_data:=jsonb_build_object('draft',to_jsonb(draft),'cells',(select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id),'created',is_new);
 if fill_blanks then
  before_data:=before_data||jsonb_build_object('triggered_by_user_id',p_actor_user_id);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('cell_id',c.id,'source_value',(x->>'value')::numeric)),'[]') into conflicts
 from public.zysyr_daily_sheet_cells c join jsonb_array_elements(cells)x
 on x->>'section_code'=c.section_code and x->>'row_key'=c.row_key and x->>'column_code'=c.column_code
 where c.draft_id=draft.id and c.manual_override and c.corrected_numeric is distinct from (x->>'value')::numeric;
 if jsonb_array_length(conflicts)>0 then gaps:=gaps||'["manual_source_conflict"]'::jsonb; end if;
 -- Retain the scheduler's original cleanup behavior. Button writes only blanks.
 if not fill_blanks and draft.ocr_model not in('frontdesk-autofill-v1','frontdesk-autofill-v2') then
  update public.zysyr_daily_sheet_cells c set ocr_numeric=null,corrected_numeric=null,
   ocr_text=null,manual_text=null,manual_override=false,updated_at=now(),updated_by_user_id=null
  where c.draft_id=draft.id and not c.manual_override and c.section_code in('stylist','technician')
   and c.cell_role not in('signature','unclosed_order','note');
 end if;
 for cell in select value from jsonb_array_elements(cells) loop
  insert into public.zysyr_daily_sheet_cells(company_id,store_id,draft_id,section_code,row_key,row_label,
   column_code,column_label,row_number,column_number,cell_role,ocr_text,ocr_numeric,source_method,updated_by_user_id)
  values(company,store,draft.id,cell->>'section_code',cell->>'row_key',cell->>'row_label',cell->>'column_code',cell->>'column_label',
   (cell->>'row_number')::int,(cell->>'column_number')::int,cell->>'cell_role',cell->>'value',(cell->>'value')::numeric,'frontdesk_autofill',p_actor_user_id)
  on conflict(company_id,draft_id,section_code,row_key,column_code) do update
   set column_label=excluded.column_label,row_number=excluded.row_number,
    column_number=excluded.column_number,ocr_text=excluded.ocr_text,ocr_numeric=excluded.ocr_numeric,
    source_method='frontdesk_autofill',manual_override=false,corrected_numeric=null,manual_text=null,
    updated_by_user_id=p_actor_user_id,updated_at=now()
   where not public.zysyr_daily_sheet_cells.manual_override
    and (not fill_blanks or (
     excluded.ocr_numeric is not null
     and public.zysyr_daily_sheet_cells.ocr_numeric is null
     and public.zysyr_daily_sheet_cells.corrected_numeric is null
     and nullif(btrim(public.zysyr_daily_sheet_cells.ocr_text),'') is null
     and nullif(btrim(public.zysyr_daily_sheet_cells.manual_text),'') is null));
  if found then n:=n+1; end if;
 end loop;
 -- Retire superseded machine values, but preserve every human edit.
 -- Unsupported payment/retail fields and text notes are outside the projection.
 update public.zysyr_daily_sheet_cells c set ocr_numeric=null,ocr_text=null,corrected_numeric=null,
  manual_override=false,manual_text=null,updated_at=now(),updated_by_user_id=null
 where not fill_blanks and c.draft_id=draft.id and not c.manual_override and c.source_method='frontdesk_autofill'
  and not exists(select 1 from jsonb_array_elements(cells)x where x->>'section_code'=c.section_code and x->>'row_key'=c.row_key and x->>'column_code'=c.column_code);
 update public.zysyr_daily_sheet_drafts d set ocr_model='frontdesk-autofill-v2',template_code='zysyr_frontdesk_project_draft',
  ocr_raw_result=d.ocr_raw_result||jsonb_build_object('autofill',jsonb_build_object('snapshot_id',sid,
   'source_sha256',source->>'source_sha256','mapping_version','frontdesk-autofill-v10','gaps',gaps,
   'source_scope','project_consumption','automatic_posting_enabled',false,
   'daily_total_policy','cash-plus-earned-card-v1',
   'manual_conflicts',conflicts,'recognition_policy','compare_only',
   'classification_issues',zysyr_daily_electronic_private.project_classification_issues(source),
   'known_absence_display','blank','cash_receipts',cash_projection->'metadata',
   'active_staff_row_keys',(select coalesce(jsonb_agg(distinct k),'[]'::jsonb) from (
    select x->>'row_key' k from jsonb_array_elements(cells)x where x->>'section_code' in('stylist','technician')
    union select c.row_key from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id
     and c.section_code in('stylist','technician')
     and (c.manual_override or (fill_blanks and (
      c.row_label_source_method='manual' or c.ocr_numeric is not null or c.corrected_numeric is not null
      or nullif(btrim(c.ocr_text),'') is not null or nullif(btrim(c.manual_text),'') is not null
      or (draft.ocr_raw_result#>'{autofill,active_staff_row_keys}') ? c.row_key
     )))) preserved_rows))),
  edit_revision=d.edit_revision+1,updated_by_user_id=p_actor_user_id,updated_at=now(),
  validation_result=jsonb_build_object('valid',false,'needs_finance_review',true,'autofill_gaps',gaps,
   'autofill_source_snapshot_id',sid,'autofill_source_sha256',source->>'source_sha256','automatic_posting_enabled',false)
 where d.id=draft.id returning * into draft;
 after_data:=jsonb_build_object('draft',to_jsonb(draft),'cells',(select jsonb_agg(to_jsonb(c) order by c.id) from public.zysyr_daily_sheet_cells c where c.draft_id=draft.id));
 -- Same-source replays use this receipt after the explicit mode has verified
 -- matching stored source numbers and applied every eligible known blank.
 insert into public.zysyr_daily_autofill_events(company_id,store_id,draft_id,snapshot_id,mapping_version,revision,before_snapshot,after_snapshot,review_gaps)
 values(company,store,draft.id,sid,'frontdesk-autofill-v10',draft.edit_revision,before_data,after_data,gaps);
 result:=jsonb_build_object('status','draft_filled','draft_id',draft.id,'snapshot_id',sid,'revision',draft.edit_revision,
  'cell_count',n,'filled_value_count',case when fill_blanks then filled else
   (select count(*) from jsonb_array_elements(cells)x where x->>'value' is not null) end,
  'needs_finance_review',true,'automatic_posting_enabled',false,'formal_ledger_amount_changed',false);
 insert into public.zysyr_daily_autofill_status(shop_name,business_date,snapshot_id,result)
 values(p_shop,p_day,sid,result) on conflict(shop_name,business_date) do update
  set snapshot_id=excluded.snapshot_id,result=excluded.result,updated_at=now();
 return result;
end $function$;
CREATE OR REPLACE FUNCTION zysyr_daily_electronic_private.ingest_daily_electronic_source(p_company_id uuid, p_store_id uuid, p_business_date date, p_source_scope text, p_fetched_at timestamp with time zone, p_source jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_shop text; v_candidate_payload jsonb; v_sha text;
  v_snapshot public.zysyr_daily_electronic_snapshots;
  v_candidate public.zysyr_daily_electronic_candidates;
  v_head public.zysyr_daily_electronic_heads;
  v_had_head boolean; v_inserted boolean:=false; v_advanced boolean:=false; v_version integer;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='DAILY_ELECTRONIC_SERVICE_REQUIRED';
  end if;
  v_shop := zysyr_daily_electronic_private.daily_electronic_shop(p_company_id,p_store_id);
  if p_business_date is null or p_business_date < date '2026-01-01' or p_business_date > date '2026-12-31'
    or p_business_date > (clock_timestamp() at time zone 'Asia/Shanghai')::date then
    raise exception using errcode='22023',message='DAILY_ELECTRONIC_DATE_INVALID';
  end if;
  if p_fetched_at is null or not isfinite(p_fetched_at) or p_fetched_at > clock_timestamp()+interval '5 minutes'
    or p_fetched_at < (p_business_date::timestamp at time zone 'Asia/Shanghai') then
    raise exception using errcode='22023',message='DAILY_ELECTRONIC_FETCH_TIME_INVALID';
  end if;
  if p_source is null or octet_length(p_source::text)>131072 then
    raise exception using errcode='22023',message='DAILY_ELECTRONIC_SOURCE_SIZE_INVALID';
  end if;
  v_candidate_payload := zysyr_daily_electronic_private.daily_electronic_summary_candidate(p_company_id,p_store_id,p_business_date,p_source_scope,p_source);
  v_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_source::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('daily-electronic:'||p_company_id::text||':'||p_store_id::text||':'||p_business_date::text||':'||p_source_scope,0));
  select * into v_head from public.zysyr_daily_electronic_heads
    where company_id=p_company_id and store_id=p_store_id and business_date=p_business_date and source_scope=p_source_scope for update;
  v_had_head := found;
  select * into v_snapshot from public.zysyr_daily_electronic_snapshots
    where company_id=p_company_id and store_id=p_store_id and business_date=p_business_date and source_scope=p_source_scope and source_sha256=v_sha;
  if v_had_head and p_fetched_at=v_head.latest_fetched_at and v_snapshot.id is distinct from v_head.snapshot_id then
    raise exception using errcode='40001',message='DAILY_ELECTRONIC_SAME_TIME_CONFLICT';
  end if;
  if v_snapshot.id is null then
    if v_had_head and p_fetched_at<v_head.latest_fetched_at then
      raise exception using errcode='40001',message='DAILY_ELECTRONIC_STALE_SOURCE';
    end if;
    select coalesce(max(version),0)+1 into v_version from public.zysyr_daily_electronic_snapshots
      where company_id=p_company_id and store_id=p_store_id and business_date=p_business_date and source_scope=p_source_scope;
    insert into public.zysyr_daily_electronic_snapshots(company_id,store_id,business_date,source_scope,version,source_shop_id,source_sha256,source_payload,fetched_at)
      values(p_company_id,p_store_id,p_business_date,p_source_scope,v_version,v_shop,v_sha,p_source,p_fetched_at) returning * into v_snapshot;
    insert into public.zysyr_daily_electronic_candidates(company_id,store_id,snapshot_id,mapping_version,candidate_payload)
      values(p_company_id,p_store_id,v_snapshot.id,'mgj-summary-source-only-v1',v_candidate_payload) returning * into v_candidate;
    v_inserted:=true;
  else
    select * into v_candidate from public.zysyr_daily_electronic_candidates
      where snapshot_id=v_snapshot.id and mapping_version='mgj-summary-source-only-v1';
    if not found then raise exception using errcode='55000',message='DAILY_ELECTRONIC_CANDIDATE_MISSING'; end if;
  end if;
  if not v_had_head or p_fetched_at>v_head.latest_fetched_at then
    insert into public.zysyr_daily_electronic_heads(company_id,store_id,business_date,source_scope,snapshot_id,candidate_id,latest_fetched_at)
      values(p_company_id,p_store_id,p_business_date,p_source_scope,v_snapshot.id,v_candidate.id,p_fetched_at)
      on conflict(company_id,store_id,business_date,source_scope) do update
        set snapshot_id=excluded.snapshot_id,candidate_id=excluded.candidate_id,latest_fetched_at=excluded.latest_fetched_at,updated_at=now();
    insert into public.zysyr_daily_electronic_ingest_events(company_id,store_id,snapshot_id,candidate_id,action,source_sha256,prior_snapshot_id,prior_fetched_at,fetched_at)
      values(p_company_id,p_store_id,v_snapshot.id,v_candidate.id,case when v_inserted then 'source_created' else 'watermark_advanced' end,
        v_sha,v_head.snapshot_id,v_head.latest_fetched_at,p_fetched_at);
    v_advanced:=true;
  end if;
  select * into v_head from public.zysyr_daily_electronic_heads
    where company_id=p_company_id and store_id=p_store_id and business_date=p_business_date and source_scope=p_source_scope;
  return jsonb_build_object('snapshot_id',v_snapshot.id,'candidate_id',v_candidate.id,'source_sha256',v_sha,
    'version',v_snapshot.version,'status','needs_review','stage','source_only','inserted',v_inserted,
    'latest',v_head.snapshot_id=v_snapshot.id,'watermark_advanced',v_advanced,'fetched_at',v_snapshot.fetched_at,
    'latest_fetched_at',v_head.latest_fetched_at,'source_scope',p_source_scope,'scope_verified',false,'formal_ledger_amount_changed',false);
end
$function$;
CREATE OR REPLACE FUNCTION zysyr_daily_electronic_private.read_daily_electronic_source(p_company_id uuid, p_store_id uuid, p_date_from date, p_date_to date, p_source_scope text, p_candidate_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_items jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception using errcode='42501',message='DAILY_ELECTRONIC_SERVICE_REQUIRED';
  end if;
  perform zysyr_daily_electronic_private.daily_electronic_shop(p_company_id,p_store_id);
  if p_date_from is null or p_date_to is null or p_date_from<date '2026-01-01' or p_date_to>date '2026-12-31'
    or p_date_to<p_date_from or p_date_to-p_date_from>30 or
    (p_source_scope is not null and p_source_scope not in ('projects_daily_summary','all_business_daily_summary','operating_daily_summary','card_sales_daily_summary')) then
    raise exception using errcode='22023',message='DAILY_ELECTRONIC_READ_RANGE_INVALID';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('snapshot_id',s.id,'candidate_id',c.id,'business_date',s.business_date,
    'source_scope',s.source_scope,'source_sha256',s.source_sha256,'version',s.version,'fetched_at',s.fetched_at,
    'latest_fetched_at',h.latest_fetched_at,'latest',h.snapshot_id=s.id,'status',c.status,'stage',c.stage,
    'mapping_version',c.mapping_version,'scope_verified',false,'scope_verification','request_only',
    'cash_total_reference_cents',c.candidate_payload->'cash_total_reference_cents',
    'controls',c.candidate_payload->'controls','gaps',c.candidate_payload->'gaps') ||
    case when p_candidate_id is not null then jsonb_build_object('source_payload',s.source_payload,'candidate_payload',c.candidate_payload)
      else '{}'::jsonb end order by s.business_date,s.source_scope),'[]'::jsonb) into v_items
  from public.zysyr_daily_electronic_snapshots s
  join public.zysyr_daily_electronic_candidates c on c.snapshot_id=s.id and c.company_id=s.company_id and c.store_id=s.store_id
  join public.zysyr_daily_electronic_heads h on h.company_id=s.company_id and h.store_id=s.store_id and h.business_date=s.business_date and h.source_scope=s.source_scope
  where s.company_id=p_company_id and s.store_id=p_store_id and s.business_date between p_date_from and p_date_to
    and (p_source_scope is null or s.source_scope=p_source_scope)
    and ((p_candidate_id is null and h.candidate_id=c.id) or c.id=p_candidate_id);
  if p_candidate_id is not null and jsonb_array_length(v_items)=0 then
    raise exception using errcode='P0002',message='DAILY_ELECTRONIC_CANDIDATE_NOT_FOUND';
  end if;
  return jsonb_build_object('items',v_items,'stage','source_only','formal_ledger_amount_changed',false);
end
$function$;
CREATE OR REPLACE FUNCTION public.zysyr_correct_daily_draft_from_source(p_company_id uuid, p_store_id uuid, p_actor_user_id uuid, p_draft_id uuid, p_day date, p_expected_revision integer, p_source_token text, p_selected uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
declare
 d public.zysyr_daily_sheet_drafts%rowtype;
 shop text; s jsonb; projected jsonb; candidates jsonb; token text;
 edits jsonb; saved jsonb; applying boolean:=p_selected is not null;
begin
 if current_setting('role',true) is distinct from 'service_role' then
  raise exception using errcode='42501',message='DAILY_DRAFT_SOURCE_SERVICE_ONLY'; end if;
 if p_expected_revision is null or p_expected_revision not between 0 and 2147483646 or p_actor_user_id is null
  or p_draft_id is null or p_day is null then
  raise exception using errcode='22023',message='DAILY_DRAFT_SOURCE_SCOPE_INVALID'; end if;
 perform zysyr_private.assert_finance_scope(p_actor_user_id,p_company_id,p_store_id,'daily_report.write');
 if p_company_id='02463a53-dfdb-4291-b04d-dd1d85f9d998'::uuid then
  shop:=case p_store_id when 'ea7e281f-a254-4664-bb03-cf1acf48d79d'::uuid then '自由手艺人'
       when '8d057980-ff8f-4b2c-9c7f-4dd23a568f35'::uuid then '向里造型' end;
 end if;
 if shop is null or p_day<date '2026-01-01' or p_day>date '2026-12-31'
  or p_day>(now() at time zone 'Asia/Shanghai')::date then
  return jsonb_build_object('status','source_unavailable'); end if;
 if applying then
  if cardinality(p_selected) not between 1 and 1000
   or (select count(distinct x) from unnest(p_selected) x)<>cardinality(p_selected)
   or coalesce(p_source_token,'') !~ '^[a-f0-9]{64}$' then
   raise exception using errcode='22023',message='DAILY_DRAFT_SOURCE_CONFIRMATION_INVALID'; end if;
  -- Match ingestion's lock order: live bill list, immutable source head, draft.
  perform 1 from public.mgj_daily_consumption where shop_name=shop and business_date=p_day for share;
  if not found then return jsonb_build_object('status','source_unavailable'); end if;
  perform pg_advisory_xact_lock(hashtextextended('mgj_business:'||shop||':'||p_day,0));
  perform pg_advisory_xact_lock(hashtextextended('daily_autofill:'||p_store_id||':'||p_day,0));
  select * into d from public.zysyr_daily_sheet_drafts
   where company_id=p_company_id and store_id=p_store_id and id=p_draft_id and report_date=p_day for update;
 else
  select * into d from public.zysyr_daily_sheet_drafts
   where company_id=p_company_id and store_id=p_store_id and id=p_draft_id and report_date=p_day;
 end if;
 if d.id is null or d.edit_revision<>p_expected_revision then return jsonb_build_object('status','draft_changed'); end if;
 if d.status<>'draft' or zysyr_private.period_is_locked(p_company_id,p_store_id,p_day)
  or exists(select 1 from public.zysyr_daily_reports r where r.company_id=p_company_id and r.store_id=p_store_id
    and r.report_date=p_day and r.status in ('submitted','approved'))
  or exists(select 1 from public.zysyr_daily_sheet_drafts f where f.company_id=p_company_id and f.store_id=p_store_id
    and f.report_date=p_day and f.status='confirmed') then
  return jsonb_build_object('status','not_editable'); end if;
 s:=public.mgj_read_business_details(shop,p_day);
 if s->'available' is distinct from 'true'::jsonb or s->'source_list_changed' is distinct from 'false'::jsonb
  or s->>'shop' is distinct from shop or s->>'date' is distinct from p_day::text
  or s->>'source_scope' is distinct from 'project_consumption'
  or s->>'snapshot_id' is null or coalesce(s->>'source_sha256','') !~ '^[a-f0-9]{64}$'
  or jsonb_typeof(s->'bills') is distinct from 'array' then
  return jsonb_build_object('status','source_unavailable'); end if;
 if jsonb_array_length(s->'bills') not between 1 and 1000 then return jsonb_build_object('status','source_unavailable'); end if;
 if exists(select 1 from jsonb_array_elements(s->'bills') b
  where (b->'gaps') ?| array['empfees_missing','details_missing','signed_adjustment_requires_review']
   or ((b->>'source_posted_amount_cents')::numeric>0 and jsonb_array_length(b->'employee_allocations')=0)) then
  return jsonb_build_object('status','source_unavailable'); end if;
 projected:=zysyr_daily_electronic_private.autofill_cells(s);
 if jsonb_array_length(projected)>1000 then return jsonb_build_object('status','source_unavailable'); end if;
 -- Use original source IDs and the same category rules as autofill. A positive
 -- partial sum is not evidence of the complete employee amount: if any of that
 -- employee's allocations cannot be mapped, do not suggest changes for them.
 with bills as (
  select b,zysyr_daily_electronic_private.platform_item_routes(b) routes from jsonb_array_elements(s->'bills') b
 ), allocations as (
  select a->>'employee_id' employee_id,btrim(a->>'employee_name') employee_name,a->>'source_role' role,
   case when routes->>(i->>'source_item_id')='project' then
    zysyr_daily_electronic_private.report_project_category(b->>'shop_id',i->>'item_code',i->>'item_name')
    when routes->>(i->>'source_item_id') in('dianping_group','douyin') then routes->>(i->>'source_item_id') end category,
   (a->>'performance_cents')::numeric cents
  from bills cross join lateral jsonb_array_elements(b->'employee_allocations') a
  left join lateral (select j from jsonb_array_elements(b->'items') j
    where j->>'source_item_id'=a->>'source_item_id') item(i) on true
 ), source_rows as (
  select employee_id,min(employee_name) name, min(role) role
  from allocations where nullif(employee_id,'') is not null and role ~ '设计师|发型师'
  group by employee_id
  having count(distinct employee_name)=1 and count(distinct role)=1
   and bool_and(employee_name is not null and employee_name<>'')
   and bool_and(cents is not null and cents>=0 and (cents=0 or category is not null))
 ), targets as (
  select c.*,case when manual_override then corrected_numeric else ocr_numeric end before_value
  from public.zysyr_daily_sheet_cells c where company_id=p_company_id and store_id=p_store_id
   and draft_id=p_draft_id and section_code='stylist' and cell_role='staff_value'
 ), eligible as (
  select c.id,c.row_label,c.column_label,c.row_number,c.column_number,c.before_value,(v->>'value')::numeric suggested
  from targets c join source_rows r on r.name=btrim(c.row_label)
  join lateral (select v from jsonb_array_elements(projected) v
   where v->>'section_code'='stylist' and v->>'cell_role'='staff_value'
    and v->>'row_key'='stylist_e'||r.employee_id||'_'||substr(md5(r.role),1,8)
    and v->>'column_code'=c.column_code
    and replace(btrim(v->>'column_label'),'／','/')=replace(btrim(c.column_label),'／','/')) ref on true
  where c.column_code in ('dianping_group','douyin','wash_cut_blow','makeup_styling','perm','color','treatment')
   and c.before_value>=0 and (v->>'value')::numeric>0 and (v->>'value')::numeric<=999999999999.99
   and (v->>'value')::numeric<>c.before_value and round((v->>'value')::numeric,2)=(v->>'value')::numeric
   and (select count(distinct t.row_key) from targets t where btrim(t.row_label)=r.name)=1
   and (select count(distinct a.employee_id) from allocations a where a.employee_name=r.name)=1
   and not exists(select 1 from allocations a where (nullif(a.employee_id,'') is null
     or coalesce(a.role,'')='' or coalesce(a.employee_name,'')='')
     and (a.employee_id=r.employee_id or a.employee_name=r.name or coalesce(a.employee_name,'')='')
     and a.cents is distinct from 0)
 )
 select coalesce(jsonb_agg(jsonb_build_object('cell_id',id,'row_label',row_label,'column_label',column_label,
 'before_value',before_value,'suggested_value',suggested) order by row_number,column_number,id),'[]'::jsonb)
 into candidates from eligible;
 token:=encode(sha256(convert_to(jsonb_build_array(p_company_id,p_store_id,p_actor_user_id,p_draft_id,
  p_day,p_expected_revision,s->>'snapshot_id',s->>'source_sha256',candidates)::text,'UTF8')),'hex');
 if not applying then
  return jsonb_build_object('status','preview','draft_id',d.id,'revision',d.edit_revision,'source_token',token,
   'source_fetched_at',s->>'fetched_at','items',candidates);
 end if;
 if p_source_token is distinct from token then return jsonb_build_object('status','source_changed'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x->>'cell_id','value',x->'suggested_value') order by x->>'cell_id'),'[]'::jsonb)
  into edits from jsonb_array_elements(candidates) x where (x->>'cell_id')::uuid=any(p_selected);
 if jsonb_array_length(edits)<>cardinality(p_selected) then
  raise exception using errcode='22023',message='DAILY_DRAFT_SOURCE_SELECTION_INVALID'; end if;
 saved:=public.zysyr_save_daily_sheet_cells(p_actor_user_id,p_company_id,p_store_id,p_draft_id,edits,
  '财务勾选纠正日报草稿；收银项目来源版本 '||(s->>'snapshot_id')||'；来源指纹 '||(s->>'source_sha256'),p_expected_revision);
 if saved->>'draft_id' is distinct from d.id::text or (saved->>'revision')::integer is distinct from p_expected_revision+1
  or (saved->>'changed_cells')::integer is distinct from cardinality(p_selected) then
  raise exception 'DAILY_DRAFT_SOURCE_SAVE_RECEIPT_INVALID'; end if;
 return jsonb_build_object('status','saved','draft_id',d.id,'revision',p_expected_revision+1,
  'changed_cells',cardinality(p_selected),'formal_ledger_amount_changed',false);
end $function$;
ALTER TABLE public.mgj_business_detail_snapshots DROP CONSTRAINT mgj_business_detail_snapshots_business_date_check, ADD CONSTRAINT mgj_business_detail_snapshots_business_date_check CHECK (((business_date >= '2026-01-01'::date) AND (business_date < '2027-01-01'::date)));
ALTER TABLE public.zysyr_daily_electronic_snapshots DROP CONSTRAINT zysyr_daily_electronic_snapshots_business_date_check, ADD CONSTRAINT zysyr_daily_electronic_snapshots_business_date_check CHECK (((business_date >= '2026-01-01'::date) AND (business_date <= '2026-12-31'::date)));

COMMIT;
