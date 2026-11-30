import {trafficValues} from '../analytics/traffic-values.mjs';

const origins = new Set(['https://www.totoyahawaii.com', 'https://totoyahawaii.com']);
const periods = new Set(['today','yesterday','7','30','90']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const url = Deno.env.get('SUPABASE_URL') || '';
const key = crypto.subtle.importKey('raw', encoder.encode(serviceKey), {name:'HMAC', hash:'SHA-256'}, false, ['sign','verify']);
const signable = (origin: string, time: string, nonce: string) => encoder.encode(['totoya-traffic:visit:v1',origin,time,nonce].join('|'));
async function makeToken(origin: string) {
  const time = String(Math.floor(Date.now()/1000) + 600);
  const nonce = crypto.randomUUID();
  return [time,nonce,hex(await crypto.subtle.sign('HMAC',await key,signable(origin,time,nonce)))].join('.');
}
async function validToken(value: string | null, origin: string) {
  const match = /^Bearer (\d{10})\.([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(value || '');
  if (!match) return false;
  const [,time,nonce,sig] = match;
  const now = Math.floor(Date.now()/1000);
  if (+time < now || +time > now+600 || !uuid.test(nonce)) return false;
  const bytes = Uint8Array.from(sig.match(/../g)!, v => parseInt(v,16));
  return crypto.subtle.verify('HMAC',await key,bytes,signable(origin,time,nonce));
}
async function rpc(method: string, args: object) {
  const result = await fetch(url+'/rest/v1/rpc/'+method, {method:'POST',
    headers:{'content-type':'application/json', apikey:serviceKey, authorization:'Bearer '+serviceKey},
    body:JSON.stringify(args)});
  if (!result.ok) throw new Error('RPC unavailable');
  return result;
}
async function smallJson(req: Request) {
  const reader = req.body?.getReader();
  if (!reader || Number(req.headers.get('content-length'))>1800) return null;
  const bytes: number[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (bytes.length+chunk.value.length > 1800) { await reader.cancel(); return null; }
      bytes.push(...chunk.value);
    }
    return JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
  } catch { return null; }
}
function exactKeys(value: unknown, keys: string[]) {
  return !!value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(k => Object.hasOwn(value,k));
}
Deno.serve(async req => {
  const origin = req.headers.get('origin') || '';
  const headers = new Headers({'content-type':'application/json', 'cache-control':'no-store',
    'x-content-type-options':'nosniff', vary:'Origin'});
  const reply = (status: number, data?: unknown) => new Response(data===undefined ? null : JSON.stringify(data), {status,headers});
  if (origin && !origins.has(origin)) return reply(403);
  if (origin) headers.set('access-control-allow-origin',origin);
  const route = new URL(req.url);
  const action = route.pathname.split('/').pop();
  if (!['ready','report','visit'].includes(action || '')) return reply(404);
  if (req.method==='OPTIONS' && origin) {
    headers.set('access-control-allow-methods','GET, POST, OPTIONS');
    headers.set('access-control-allow-headers','authorization, content-type');
    return reply(204);
  }
  try {
    if (action==='report' && req.method==='GET') {
      const period = route.searchParams.get('period') || '7';
      if (!periods.has(period)) return reply(400);
      return reply(200,await (await rpc('totoya_traffic_report',{p_period:period})).json());
    }
    if (!origin || req.headers.get('dnt')==='1' || req.headers.get('sec-gpc')==='1') return reply(403);
    if (action==='ready' && req.method==='GET') return reply(200,{version:1,token:await makeToken(origin)});
    if (action!=='visit' || req.method!=='POST') return reply(405);
    if (!await validToken(req.headers.get('authorization'),origin)) return reply(401);
    if (!/^application\/json(?:;|$)/i.test(req.headers.get('content-type') || '')) return reply(415);
    const event = await smallJson(req);
    const sourceKeys = ['referrerHost','utmSource','utmMedium','utmCampaign'];
    if (!exactKeys(event,['sessionId','startedAt','source']) || typeof event.sessionId!=='string' ||
      !uuid.test(event.sessionId) || !Number.isSafeInteger(event.startedAt) || event.startedAt<0 ||
      event.startedAt>8.64e15 || !exactKeys(event.source,sourceKeys) ||
      !sourceKeys.every(k=>typeof event.source[k] === 'string')) return reply(400);
    const source = trafficValues(event.source);
    const digest = hex(await crypto.subtle.digest('SHA-256',encoder.encode('totoya-traffic:v1:'+event.sessionId.toLowerCase())));
    await rpc('totoya_traffic_register',{p_hash:digest,p_started:new Date(event.startedAt).toISOString(),
      p_host:source.referrerHost,p_source:source.utmSource,p_medium:source.utmMedium,p_campaign:source.utmCampaign});
    return reply(204);
  } catch {
    return reply(503,{error:'Traffic analytics unavailable'});
  }
});
