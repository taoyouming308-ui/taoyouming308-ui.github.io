-- Private, service-role-only identity reconciliation; nothing runs on install.
begin;
create function public.mgj_next_new_walkin()
returns table(receipt uuid,shop text,business_day date,phone text,label text)
language sql stable security invoker set search_path=pg_catalog as $$
  with recent as (
    select f.*,regexp_replace(translate(customer_phone,' +()-',''),'^(0086|86)(1[0-9]{10})$','\2') mobile
    from public.frontdesk_today_customers f
    where business_date between (now() at time zone 'Asia/Shanghai')::date-2 and (now() at time zone 'Asia/Shanghai')::date
      and store in ('自由手艺人','向里造型') and is_new_customer is true and visit_source='walkin'
      and status in ('arrived','in_service','completed')
  )
  select r.id,r.store,r.business_date,r.mobile,r.customer_name from recent r
  where r.mobile ~ '^1[0-9]{10}$' and btrim(r.customer_name)<>''
    and not exists(select 1 from public.customer_profiles p where p.phone=r.mobile)
  order by md5(r.id::text||floor(extract(epoch from now())/300)::text) limit 1
$$;
create function public.mgj_reconcile_walkin(p_receipt uuid,p_shop text,p_day date,p_digest text,p_source_id text,p_label text)
returns table(outcome text) language sql volatile security invoker set search_path=pg_catalog as $$
-- Bind $1 receipt UUID, $2 shop, $3 business date, $4 SHA256 of the exact
-- 11-digit phone used for the successful in-store MGJ lookup, $5 MGJ customer ID.
-- Caller MUST obtain a unique current upstream result, not a name/time guess.
with args as (
  select $1::uuid as receipt,$2::text as shop,$3::date as visit_date,$4::text as digest,$5::text as source_id
), reception as materialized (
  select f.id,f.customer_name,f.store,a.source_id,
    regexp_replace(translate(f.customer_phone,' +()-',''),'^(0086|86)(1[0-9]{10})$','\2') phone,a.digest
  from public.frontdesk_today_customers f join args a on f.id=a.receipt
  where a.shop in ('自由手艺人','向里造型') and f.store=a.shop and f.business_date=a.visit_date
    and f.is_new_customer is true and f.visit_source='walkin' and f.status in ('arrived','in_service','completed')
    and a.source_id ~ '^[1-9][0-9]{0,19}$' and btrim(f.customer_name)<>'' and f.customer_name=$6
  for share of f
), verified as (
  select * from reception where phone ~ '^1[0-9]{10}$'
    and encode(sha256(convert_to(phone,'UTF8')),'hex')=digest
), matches as materialized (
  select p.id,p.shop_name,p.name=v.customer_name same_name,
    regexp_replace(translate(p.phone,' +()-',''),'^(0086|86)(1[0-9]{10})$','\2')=v.phone same_phone,
    coalesce(p.notes,'') ~ ('美管[加家]客户ID[：:][[:space:]]*'||v.source_id||'([^0-9]|$)') same_source,
    coalesce(p.notes,'') ~ '美管[加家]客户ID[：:]' has_source
  from public.customer_profiles p cross join verified v
  where regexp_replace(translate(p.phone,' +()-',''),'^(0086|86)(1[0-9]{10})$','\2')=v.phone
     or coalesce(p.notes,'') ~ ('美管[加家]客户ID[：:][[:space:]]*'||v.source_id||'([^0-9]|$)')
), added as (
  insert into public.customer_profiles(phone,name,shop_name,notes,total_visits,total_consumption,card_packages,service_history)
  select phone,customer_name,store,'美管加客户ID:'||source_id,null,null,null,null from verified
  where not exists(select 1 from matches)
  on conflict (phone) do nothing returning id
)
select case when not exists(select 1 from verified) then 'reception_changed'
  when exists(select 1 from added) then 'created'
  when (select count(*) from matches)=1 and exists(select 1 from matches,verified
    where shop_name=store and same_phone and (same_source or (same_name and not has_source))) then 'already_present'
  when exists(select 1 from matches) then 'identity_conflict'
  else 'retry_readback' end as outcome;
$$;
revoke all on function public.mgj_next_new_walkin(), public.mgj_reconcile_walkin(uuid,text,date,text,text,text) from public, anon, authenticated;
grant execute on function public.mgj_next_new_walkin(), public.mgj_reconcile_walkin(uuid,text,date,text,text,text) to service_role;
commit;
