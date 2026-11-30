-- Internal service tables. Site visitors can only call the area-specific Edge Function.
create schema totoya_area;
revoke all on schema totoya_area from public, anon, authenticated;
grant usage on schema totoya_area to service_role;

-- The only per-session record has no district, address, device, or cross-site visitor identifier.
create table totoya_area.session_keys (
  session_hash text primary key check (session_hash ~ '^[0-9a-f]{64}$'),
  first_day date not null,
  uncertain_hour timestamptz
);
create index totoya_area_session_expiry on totoya_area.session_keys(first_day);

create table totoya_area.hourly_totals (
  hour_start timestamptz not null,
  status text not null check (status in ('district','uncertain','outside')),
  board smallint not null,
  district smallint not null,
  n bigint not null check (n >= 0),
  primary key (hour_start, status, board, district),
  check ((status = 'district' and board between 1 and 36 and board <> 19 and district between 0 and 14)
    or (status <> 'district' and board = 0 and district = 0))
);

create table totoya_area.ingest_limit (
  singleton boolean primary key check (singleton),
  minute_start timestamptz not null,
  requests integer not null
);

alter table totoya_area.session_keys enable row level security;
alter table totoya_area.hourly_totals enable row level security;
alter table totoya_area.ingest_limit enable row level security;
revoke all on all tables in schema totoya_area from public, anon, authenticated;
grant select, insert, update on all tables in schema totoya_area to service_role;

create function public.totoya_area_record(p_hash text,p_status text,p_board integer,p_district integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  measured_hour timestamptz := date_trunc('hour', statement_timestamp(), 'Pacific/Honolulu');
  measured_day date := (measured_hour at time zone 'Pacific/Honolulu')::date;
  tick timestamptz := date_trunc('minute',statement_timestamp());
  previous_hour timestamptz;
  -- Maximum official subdistrict number for each board, as in the site's GIS snapshot.
  max_district integer[] := array[11,8,4,3,3,4,4,0,3,3,4,3,0,5,0,0,0,0,null,4,0,3,0,2,4,0,5,5,6,14,4,11,0,0,0,0];
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_status is null or p_status not in ('district','uncertain','outside') then
    raise exception using errcode='22023', message='invalid observation';
  end if;
  if p_status='district' then
    if max_district[p_board] is null or p_district is null or p_district < 0 or p_district > max_district[p_board]
       or (p_district=0 and max_district[p_board]<>0 and p_board<>30) then
      raise exception using errcode='22023', message='invalid district';
    end if;
  elsif p_board is not null or p_district is not null then
    raise exception using errcode='22023', message='unexpected district';
  end if;

  -- A site-wide ceiling bounds new observations without tracking network identifiers.
  insert into totoya_area.ingest_limit as limits values (true,tick,1)
  on conflict (singleton) do update set
    minute_start=excluded.minute_start,
    requests=case when limits.minute_start=excluded.minute_start then limits.requests+1 else 1 end
  where limits.minute_start<>excluded.minute_start or limits.requests<180;
  if not found then return false; end if;

  insert into totoya_area.session_keys(session_hash,first_day,uncertain_hour)
  values(p_hash,measured_day,case when p_status='uncertain' then measured_hour end)
  on conflict do nothing;
  if not found then
    if p_status<>'district' then return true; end if;
    select uncertain_hour into previous_hour from totoya_area.session_keys where session_hash=p_hash for update;
    if previous_hour is null then return true; end if;
    update totoya_area.session_keys set uncertain_hour=null, first_day=measured_day where session_hash=p_hash;
    update totoya_area.hourly_totals set n=n-1
    where hour_start=previous_hour and status='uncertain' and board=0 and district=0 and n>0;
  end if;

  insert into totoya_area.hourly_totals as h values(measured_hour,p_status,coalesce(p_board,0),coalesce(p_district,0),1)
  on conflict (hour_start,status,board,district) do update set n=h.n+1;
  return true;
end;
$$;

create function public.totoya_area_report(p_period text)
returns jsonb language sql stable security invoker set search_path = '' as $$
with bounds as (
  select (statement_timestamp() at time zone 'Pacific/Honolulu')::date as today,
    case p_period when 'today' then 1 when 'yesterday' then 1 when '7' then 7 when '30' then 30 when '90' then 90 end as days
), span as (
  select today + case when p_period='yesterday' then 0 else 1 end as end_date, days from bounds
), source as materialized (
  select h.*, h.hour_start at time zone 'Pacific/Honolulu' as local_hour from totoya_area.hourly_totals h, span s
  where h.hour_start >= ((s.end_date - s.days)::timestamp at time zone 'Pacific/Honolulu')
    and h.hour_start < (s.end_date::timestamp at time zone 'Pacific/Honolulu') and h.n>0
), buckets as (
  select 'status' as kind, 0 as parent, status as label, 0 as part, 0 as hour, sum(n)::bigint as n from source group by status
  union all select 'board',0,'',board,0,sum(n)::bigint from source where status='district' group by board
  union all select 'district',board,'',district,0,sum(n)::bigint from source where status='district' group by board,district
  union all select 'hour',board,'',extract(dow from local_hour)::int,extract(hour from local_hour)::int,sum(n)::bigint
    from source where status='district' group by board,extract(dow from local_hour),extract(hour from local_hour)
), ranked as (
  select *, count(*) filter(where n<5) over w as small_groups,
    row_number() over(partition by kind,parent order by (n>=5) desc,n,part,hour,label) as sort_order
  from buckets window w as (partition by kind,parent)
), visible as (
  -- Suppress a second bucket if a single small bucket could be recovered by subtraction.
  select * from ranked where n>=5 and not(small_groups=1 and sort_order=1)
), board_rows as (
  select * from visible where kind='board' and exists(select from visible where kind='status' and label='district')
), children as (
  select v.* from visible v join board_rows b on b.part=v.parent where v.kind in('district','hour')
), total as (
  select coalesce(sum(n),0)::bigint as measured from source
)
select jsonb_build_object(
  'version',1,'coverage',null,'measured',case when measured=0 or measured>=5 then measured end,
  'counts',coalesce((select jsonb_agg(jsonb_build_object('status',label,'n',n) order by n desc,label) from visible where kind='status'),'[]'::jsonb),
  'boards',coalesce((select jsonb_agg(jsonb_build_object('board',part,'n',n) order by n desc,part) from board_rows),'[]'::jsonb),
  'subdistricts',coalesce((select jsonb_agg(jsonb_build_object('board',parent,'district',part,'n',n) order by parent,n desc,part) from children where kind='district' and part<>0),'[]'::jsonb),
  'hours',coalesce((select jsonb_agg(jsonb_build_object('board',parent,'weekday',part::text,'hour',lpad(hour::text,2,'0'),'n',n) order by parent,part,hour) from children where kind='hour'),'[]'::jsonb)
) from total;
$$;

revoke all on function public.totoya_area_record(text,text,integer,integer), public.totoya_area_report(text) from public,anon,authenticated;
grant execute on function public.totoya_area_record(text,text,integer,integer), public.totoya_area_report(text) to service_role;

-- Schedule is UTC, so 11:10 runs at 01:10 Honolulu local time.
select cron.schedule('totoya_area_expire_90_days','10 11 * * *',$job$
  delete from totoya_area.session_keys where first_day < (now() at time zone 'Pacific/Honolulu')::date - 89;
  delete from totoya_area.hourly_totals where hour_start < (((now() at time zone 'Pacific/Honolulu')::date - 89)::timestamp at time zone 'Pacific/Honolulu');
$job$);
