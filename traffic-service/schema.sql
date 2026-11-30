-- Dedicated TOTOYA traffic data. Only the edge service may call the two public RPCs.
create schema totoya_traffic;
revoke all on schema totoya_traffic from public, anon, authenticated;
grant usage on schema totoya_traffic to service_role;

create table totoya_traffic.settings (
  singleton boolean primary key default true check (singleton),
  coverage_start date not null,
  cutover_day date not null
);
insert into totoya_traffic.settings(coverage_start,cutover_day)
select d,d from (select (now() at time zone 'Pacific/Honolulu')::date d) x;
create table totoya_traffic.visits (
  session_hash text primary key check (session_hash ~ '^[0-9a-f]{64}$'),
  day_hst date not null,
  hour_hst smallint not null check(hour_hst between 0 and 23),
  referrer_host text not null check(length(referrer_host)<=120),
  utm_source text not null check(length(utm_source)<=80),
  utm_medium text not null check(length(utm_medium)<=80),
  utm_campaign text not null check(length(utm_campaign)<=80)
);
create index totoya_traffic_visit_day on totoya_traffic.visits(day_hst);
create table totoya_traffic.history (
  day_hst date not null,
  hour_hst smallint not null check(hour_hst between 0 and 23),
  referrer_host text not null check(length(referrer_host)<=120),
  utm_source text not null check(length(utm_source)<=80),
  utm_medium text not null check(length(utm_medium)<=80),
  utm_campaign text not null check(length(utm_campaign)<=80),
  sessions integer not null check(sessions>0),
  primary key(day_hst,hour_hst,referrer_host,utm_source,utm_medium,utm_campaign)
);
alter table totoya_traffic.settings enable row level security;
alter table totoya_traffic.visits enable row level security;
alter table totoya_traffic.history enable row level security;
revoke all on all tables in schema totoya_traffic from public, anon, authenticated;
grant select on all tables in schema totoya_traffic to service_role;
grant insert on totoya_traffic.visits to service_role;

create function public.totoya_traffic_register(
  p_hash text, p_started timestamptz, p_host text, p_source text, p_medium text, p_campaign text
) returns void language sql volatile security invoker set search_path='' as $$
  insert into totoya_traffic.visits(session_hash,day_hst,hour_hst,referrer_host,utm_source,utm_medium,utm_campaign)
  select p_hash, start_hst::date,extract(hour from start_hst)::smallint,p_host,p_source,p_medium,p_campaign
  from (select (case when p_started between now() - interval '1 day' and now() + interval '1 minute'
    then least(p_started,now()) else now() end) at time zone 'Pacific/Honolulu' as start_hst) t
  on conflict(session_hash) do nothing;
$$;

create function public.totoya_traffic_report(p_period text)
returns jsonb language sql stable security invoker set search_path='' as $$
  with dates as (
    select (now() at time zone 'Pacific/Honolulu')::date - case when p_period='yesterday' then 1 else 0 end as last_day,
    case p_period when '90' then 90 when '30' then 30 when '7' then 7 else 1 end as span
  ), bounds as (
    select last_day-span+1 as first_day, last_day from dates
  ), rows as materialized (
    select v.day_hst,v.hour_hst,v.referrer_host,v.utm_source,v.utm_medium,v.utm_campaign,1 as n
      from totoya_traffic.visits v,bounds where v.day_hst between first_day and last_day
    union all
    select h.day_hst,h.hour_hst,h.referrer_host,h.utm_source,h.utm_medium,h.utm_campaign,h.sessions
      from totoya_traffic.history h,bounds where h.day_hst between first_day and last_day
  ), channels as (
    select referrer_host as "referrerHost",utm_source as "utmSource",utm_medium as "utmMedium",utm_campaign as "utmCampaign",
      sum(n) as sessions from rows group by 1,2,3,4 having sum(n)>=5 order by 5 desc,1,2,3,4 limit 500
  ), hosts as (
    select referrer_host as "referrerHost",sum(n) as sessions from rows group by 1
    having sum(n)>=5 or referrer_host='' or referrer_host ~ '^((www|maps|l|m|lm|search|news)\.)?(google\.(com|co\.jp|com\.au|ca|co\.uk)|instagram\.com|facebook\.com|bing\.com|yahoo\.(com|co\.jp)|yelp\.com|duckduckgo\.com|t\.co|x\.com|tiktok\.com|tripadvisor\.com|youtube\.com|linktr\.ee|toasttab\.com|funergygroup\.com)$'
    order by 2 desc,1 limit 500
  ), campaign_sources as (
    select utm_source as "utmSource",sum(n) as sessions from rows where utm_source<>'' group by 1
    having sum(n)>=5 or utm_source in ('instagram','ig','facebook','fb','meta','google','googlemaps','google_maps','google-maps','google_business_profile','gmb','gbp','yelp','line','threads','youtube','tiktok','email','newsletter','bing','yahoo','tripadvisor','x','twitter','linktree','toast','funergy')
    order by 2 desc,1 limit 500
  ), slots as (
    select extract(dow from day_hst)::int as weekday,hour_hst as hour,sum(n) as sessions from rows group by 1,2 order by 1,2
  )
  select jsonb_build_object(
    'period',jsonb_build_object('from',first_day,'to',last_day,'timeZone','Pacific/Honolulu'),
    'coverageStart',coverage_start,'coverageCutover',cutover_day,
    'summary',jsonb_build_object('sessions',(select coalesce(sum(n),0) from rows)),
    'sources',(select coalesce(jsonb_agg(to_jsonb(c) order by sessions desc,"referrerHost","utmSource","utmMedium","utmCampaign"),'[]'::jsonb) from channels c),
    'domains',(select coalesce(jsonb_agg(to_jsonb(h) order by sessions desc,"referrerHost"),'[]'::jsonb) from hosts h),
    'utmSources',(select coalesce(jsonb_agg(to_jsonb(u) order by sessions desc,"utmSource"),'[]'::jsonb) from campaign_sources u),
    'timeSlots',(select coalesce(jsonb_agg(to_jsonb(s) order by weekday,hour),'[]'::jsonb) from slots s)
  ) from bounds,totoya_traffic.settings;
$$;
revoke all on function public.totoya_traffic_register(text,timestamptz,text,text,text,text), public.totoya_traffic_report(text) from public,anon,authenticated;
grant execute on function public.totoya_traffic_register(text,timestamptz,text,text,text,text), public.totoya_traffic_report(text) to service_role;

select cron.schedule('totoya_traffic_cleanup_90d', '18 10 * * *', $cleanup$
  delete from totoya_traffic.visits where day_hst < (now() at time zone 'Pacific/Honolulu')::date - 89;
  delete from totoya_traffic.history where day_hst < (now() at time zone 'Pacific/Honolulu')::date - 89;
$cleanup$);
