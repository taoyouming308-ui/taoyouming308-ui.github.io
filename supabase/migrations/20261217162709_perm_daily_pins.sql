-- Public reference index only. No customer photos, credentials or user-supplied URLs.
create table public.perm_daily_pins (
  curated_on date not null,
  slot smallint not null check (slot between 1 and 20),
  pin_id text not null unique check (pin_id ~ '^[0-9]{6,24}$'),
  image_key text not null unique check (image_key ~ '^[0-9a-f]{32}$'),
  hair_length text not null check (hair_length in ('长发','中发','短发')),
  label text not null check (char_length(btrim(label)) > 0 and char_length(label) <= 20),
  visual_note text not null check (char_length(btrim(visual_note)) > 0 and char_length(visual_note) <= 52),
  primary key (curated_on, slot)
);
alter table public.perm_daily_pins enable row level security;
revoke all on table public.perm_daily_pins from public, anon, authenticated;
grant select (curated_on, slot, pin_id, hair_length, label, visual_note)
  on table public.perm_daily_pins to anon, authenticated;
create policy published_inspiration_read on public.perm_daily_pins
  for select to anon, authenticated
  using (curated_on <= (select (now() at time zone 'Asia/Shanghai')::date));
notify pgrst, 'reload schema';
