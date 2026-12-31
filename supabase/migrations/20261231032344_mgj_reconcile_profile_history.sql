-- One signed daily receipt may start a seven-day check. No trigger, scheduler,
-- new table, broad data grant, or change to the original posting transaction.
create function public.mgj_reconcile_profile_history(p_shop text,p_day date)
returns jsonb language plpgsql security invoker
set search_path = pg_catalog
set lock_timeout = '500ms'
set statement_timeout = '8s'
as $body$
declare
  v_result jsonb;
  v_from date := greatest(p_day-6, date '2026-01-01');
begin
  if current_setting('role',true) is distinct from 'service_role'
     or p_shop is null or p_shop not in ('自由手艺人','向里造型')
     or p_day is distinct from (statement_timestamp() at time zone 'Asia/Shanghai')::date
  then raise exception 'invalid reconciliation scope'; end if;
  if not pg_try_advisory_xact_lock(715884,case p_shop when '自由手艺人' then 1 else 2 end) then
    raise exception 'reconciliation busy' using errcode='55P03';
  end if;
  -- Use the existing scoped reader. Never grant raw financial detail access.
  with days as materialized (
    select d.shop_name shop,d.business_date dt,d.services,
           public.mgj_read_business_details(d.shop_name,d.business_date) detail
    from public.mgj_daily_consumption d
    where d.shop_name=p_shop and d.business_date between v_from and p_day
  ), bills as materialized (
    select d.shop,d.dt,s,bi,s->>'source_id' sid,s->>'bill_no' bill,
           s->>'customer_phone' ph,lower(regexp_replace(s->>'customer_name','[[:space:]]','','g')) nm,
           d.dt::text||' '||(s->>'service_time') stamp
    from days d cross join lateral jsonb_array_elements(d.services) s
    join lateral jsonb_array_elements(d.detail->'bills') bi on bi->>'source_bill_id'=s->>'source_id'
    where d.detail @> '{"available":true,"source_list_changed":false,"source_scope":"project_consumption"}'
      and d.detail->>'shop'=d.shop and d.detail->>'date'=d.dt::text
      and s->>'shop_name'=d.shop and s->>'service_date'=d.dt::text
      and s->>'service_time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and s->>'source_id' ~ '^[1-9][0-9]{0,19}$' and s->>'bill_no' ~ '^X[0-9]+$'
      and s->>'customer_phone' ~ '^1[0-9]{10}$'
      and bi->>'business_date'=d.dt::text and bi->'source_scope_verified'='true'::jsonb
      and bi->>'shop_id'=case d.shop when '自由手艺人' then '1009951' else '1837032' end
      and bi->>'source_status'='0' and bi->>'source_type' in ('0','4')
      and jsonb_typeof(s->'amount')='number' and (s->>'amount')::numeric>=0
      and jsonb_typeof(s->'items')='array' and jsonb_typeof(s->'staff')='array'
      and jsonb_typeof(bi->'gaps')='array' and not (bi->'gaps' ? 'signed_adjustment_requires_review')
      and (bi->>'source_bill_amount_cents')::numeric=(s->>'amount')::numeric*100
      and (bi->>'source_posted_amount_cents')::numeric=(s->>'amount')::numeric*100
      and (select sum((pay->>'amount_cents')::numeric) from jsonb_array_elements(bi->'payments') pay
           having bool_and(coalesce(jsonb_typeof(pay->'amount_cents')='number' and (pay->>'amount_cents')::numeric>=0,false)))
          =(s->>'amount')::numeric*100
  ), candidates as materialized (
    select p.id,b.*
    from bills b join public.customer_profiles p on p.phone=b.ph
    where b.nm<>'' and lower(regexp_replace(p.name,'[[:space:]]','','g'))=b.nm
      and p.shop_name=b.shop
      and (p.service_history is null or jsonb_typeof(p.service_history)='array')
      and not exists (select from jsonb_array_elements(case when jsonb_typeof(p.service_history)='array' then p.service_history else '[]'::jsonb end) e
        where e->>'source_id'=b.sid or e->>'id' in (b.sid,b.bill) or e->>'bill_no'=b.bill
           or (left(e->>'date',10)=b.dt::text and not coalesce(
              e->>'source_id' ~ '^[1-9][0-9]*$' and e->>'bill_no' ~ '^X[0-9]+$'
              and e->>'time'<>(b.s->>'service_time'),false)))
  ),
  -- Avoid scanning other archives on the normal no-change path. Compare both
  -- identifiers independently, including legacy rows which only carry id.
  seen as materialized (
    select e->>'source_id' sid,e->>'id' legacy,e->>'bill_no' bill
    from public.customer_profiles p cross join lateral jsonb_array_elements(case when jsonb_typeof(p.service_history)='array' then p.service_history else '[]'::jsonb end) e
    where exists (select from candidates)
  ), unique_day as materialized (
    select s->>'source_id' sid,s->>'bill_no' bill
    from public.mgj_daily_consumption d cross join lateral jsonb_array_elements(d.services) s
    where exists (select from candidates)
  ), eligible as materialized (
    select c.id,c.stamp,c.sid,c.bill,c.shop,
        jsonb_build_object('id',c.sid,'source_id',c.sid,'bill_no',c.bill,'shop',c.shop,
          'date',c.dt::text,'time',c.s->>'service_time','amount',c.s->'amount',
          'items',case when jsonb_array_length(c.s->'items')>0 then c.s->'items' else
            (select jsonb_agg(jsonb_build_object('name',it->>'item_name') order by seq)
             from jsonb_array_elements(c.bi->'items') with ordinality i(it,seq)
             where nullif(btrim(it->>'item_name'),'') is not null) end,
          'staff',c.s->'staff','barber',coalesce(c.s->'staff'->>0,''),
          'bill_type',(c.bi->>'source_type')::int,'consume_type',-1,
          'archive_source','mgj_project_v1') entry
    from candidates c
    where c.sid not in (select sid from unique_day where sid is not null group by sid having count(*)>1)
      and c.bill not in (select bill from unique_day where bill is not null group by bill having count(*)>1)
      and not exists (select from seen a where a.sid=c.sid)
      and not exists (select from seen a where a.legacy=c.sid)
      and not exists (select from seen a where a.legacy=c.bill)
      and not exists (select from seen a where a.bill=c.bill)
      and c.ph not in (select ph from bills where ph is not null group by ph having count(distinct nm)>1)
      and c.ph not in (
        select regexp_replace(regexp_replace(other.phone,'[^0-9]','','g'),'^86(1[0-9]{10})$','\1')
        from public.customer_profiles other where other.phone is not null and other.phone !~ '^1[0-9]{10}$')
  ), additions as materialized (
    select id,max(stamp) latest,jsonb_agg(entry order by stamp desc,sid desc) added
    from eligible where jsonb_typeof(entry->'items')='array' and entry->'items'<>'[]'::jsonb
    group by id having count(*)=count(distinct sid) and count(*)=count(distinct bill)
  ), targets as materialized (
    select p.id,p.phone,p.name,p.shop_name,p.service_history old_h,p.last_updated,p.last_visit_date,
           a.added,a.latest
    from public.customer_profiles p join additions a using(id)
    where coalesce(jsonb_array_length(p.service_history),0)+jsonb_array_length(a.added)<=500
    order by p.id limit 50
  ), written as (
    update public.customer_profiles p
       set service_history=t.added||coalesce(t.old_h,'[]'::jsonb),
           last_visit_date=case when nullif(p.last_visit_date,'') is null or
             (p.last_visit_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' and p.last_visit_date<t.latest)
             then t.latest else p.last_visit_date end,
           last_updated=clock_timestamp()
     from targets t
     where p.id=t.id and p.phone=t.phone and p.name=t.name and p.shop_name=t.shop_name
       and p.last_updated is not distinct from t.last_updated
       and p.last_visit_date is not distinct from t.last_visit_date
       and p.service_history is not distinct from t.old_h
    returning jsonb_array_length(t.added) n
  )
  select jsonb_build_object('scanned',(select count(*) from bills),
    'added',coalesce(sum(n),0),'profiles',count(*)) into v_result from written;
  return v_result;
end;
$body$;
revoke all on function public.mgj_reconcile_profile_history(text,date) from public,anon,authenticated;
grant execute on function public.mgj_reconcile_profile_history(text,date) to service_role;
