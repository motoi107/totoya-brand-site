const origins = new Set(['https://www.totoyahawaii.com', 'https://totoyahawaii.com']);
const periods = new Set(['today', 'yesterday', '7', '30', '90']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bytes = new TextEncoder();
const tokenLife = 600;
const maxBody = 512;
const maxDistrict = [null,11,8,4,3,3,4,4,0,3,3,4,3,0,5,0,0,0,0,null,4,0,3,0,2,4,0,5,5,6,14,4,11,0,0,0,0];

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), value => value.toString(16).padStart(2, '0')).join('');
}

function validObservation(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      typeof data.sessionId !== 'string' || !uuid.test(data.sessionId)) return false;
  if (data.status === 'outside' || data.status === 'uncertain') return Object.keys(data).length === 2;
  if (data.status !== 'district' || Object.keys(data).length !== 4 ||
      !Number.isInteger(data.board) || !Number.isInteger(data.district)) return false;
  const maximum = maxDistrict[data.board];
  return maximum != null && data.district >= 0 && data.district <= maximum &&
    (data.district !== 0 || maximum === 0 || data.board === 30);
}

// Bound both ordinary and chunked requests before parsing JSON or passing any values to Postgres.
async function readObservation(request) {
  if (Number(request.headers.get('content-length')) > maxBody) return {status: 413};
  const reader = request.body?.getReader();
  if (!reader) return {status: 400};
  const buffer = new Uint8Array(maxBody);
  let offset = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    if (offset + value.length > maxBody) {
      await reader.cancel();
      return {status: 413};
    }
    buffer.set(value, offset);
    offset += value.length;
  }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(buffer.subarray(0, offset)));
    return validObservation(data) ? {data} : {status: 400};
  } catch {
    return {status: 400};
  }
}

export function createAreaHandler({rpc, secret}) {
  let key;
  const reports = new Map();
  function signingKey() {
    return key ??= crypto.subtle.importKey('raw', bytes.encode(secret()), {name:'HMAC',hash:'SHA-256'}, false, ['sign','verify']);
  }
  function message(origin, expiry, nonce) {
    return bytes.encode(['totoya-area-visit-v1',origin,expiry,nonce].join('|'));
  }
  async function issue(origin) {
    const expiry = Math.floor(Date.now()/1000) + tokenLife;
    const nonce = crypto.randomUUID();
    const signature = await crypto.subtle.sign('HMAC', await signingKey(), message(origin, expiry, nonce));
    return [expiry,nonce,hex(signature)].join('.');
  }
  async function authorized(request, origin) {
    const match = /^Bearer ([0-9]{10})\.([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(request.headers.get('authorization') || '');
    if (!match) return false;
    const [,expiry,nonce,mac] = match;
    const now = Math.floor(Date.now()/1000);
    if (Number(expiry) <= now || Number(expiry) > now + tokenLife || !uuid.test(nonce)) return false;
    const signature = Uint8Array.from(mac.match(/../g), pair => parseInt(pair,16));
    return crypto.subtle.verify('HMAC', await signingKey(), signature, message(origin, expiry, nonce));
  }
  async function report(period) {
    const now = Date.now();
    const hstDay = Math.floor((now-36000000)/86400000);
    const existing = reports.get(period);
    if (existing && existing.hstDay===hstDay && existing.expires>now) return existing.result;
    const result = rpc('report',{p_period:period});
    const entry = {result,hstDay,expires:now+15000};
    reports.set(period,entry);
    try {return await result;} catch(error) {
      if(reports.get(period)===entry) reports.delete(period);
      throw error;
    }
  }

  return async request => {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const headers = {'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'};
    if (origins.has(origin)) Object.assign(headers,{
      'Access-Control-Allow-Origin':origin,
      'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type, Authorization'
    });
    const respond = (status, value) => new Response(value===undefined ? null : JSON.stringify(value), {status,headers});
    if (origin && !origins.has(origin)) return respond(403);
    // Gateways may preserve or strip /functions/v1; never accept a route under another function name.
    const path = url.pathname.replace(/^\/functions\/v1\//,'/').replace(/\/$/,'');
    if (!['/totoya-area/ready','/totoya-area/report','/totoya-area/visit'].includes(path)) return respond(404);
    if (request.method === 'OPTIONS') return respond(origins.has(origin) ? 204 : 403);
    try {
      if (path === '/totoya-area/report' && request.method === 'GET') {
        const period = url.searchParams.get('period');
        if (url.searchParams.size!==1 || !periods.has(period)) return respond(400);
        return respond(200,await report(period));
      }
      if (url.search) return respond(400);
      if (path === '/totoya-area/ready' && request.method === 'GET') {
        await report('today');
        return respond(200, origins.has(origin) ? {version:1,token:await issue(origin)} : {version:1});
      }
      if (path !== '/totoya-area/visit' || request.method !== 'POST') return respond(405);
      if (!origins.has(origin)) return respond(403);
      if (!await authorized(request,origin)) return respond(401,{error:'expired_or_invalid'});
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return respond(415);
      const parsed = await readObservation(request);
      if (!parsed.data) return respond(parsed.status);
      const data = parsed.data;
      const digest = await crypto.subtle.digest('SHA-256',bytes.encode('totoya-area-session-v1|'+data.sessionId.toLowerCase()));
      const accepted = await rpc('record',{p_hash:hex(digest),p_status:data.status,p_board:data.board??null,p_district:data.district??null});
      return respond(accepted ? 204 : 429);
    } catch {
      return respond(503,{error:'unavailable'});
    }
  };
}
