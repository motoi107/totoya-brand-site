import test from 'node:test';
import assert from 'node:assert/strict';
import {trafficValues} from '../analytics/traffic-values.mjs';
import {registerTraffic} from '../analytics/traffic-collection.mjs';

const origin = 'https://www.totoyahawaii.com';
const base = 'https://example.supabase.co/functions/v1/totoya-traffic/';
let handle;
globalThis.Deno = {serve: fn => { handle = fn; }, env: {get: name => name==='SUPABASE_URL' ? 'https://example.supabase.co' : 'local-test-key'}};
await import('./index.ts');
const request = (action, params={}) => new Request(base+action,{headers:{origin},...params});
test('normalizes public acquisition dimensions and drops identifiers before transport',() => {
  assert.deepEqual(trafficValues({referrerHost:'WWW.Yelp.com.',utmSource:' IG ',utmCampaign:'夏 MENU.2',utmMedium:'social'}),
    {referrerHost:'www.yelp.com',utmSource:'ig',utmMedium:'social',utmCampaign:'夏 menu.2'});
  for (const bad of ['https://site.com/?uid=1','a@b.com','808-555-1234','foo#token','  0123-4567-x','5b87c1c040984d4faba21921']) {
    assert.equal(trafficValues({utmCampaign:bad}).utmCampaign,'');
  }
  for (const bad of ['10.1.2.3','[::1]','www.totoyahawaii.com','office.local','user@www.site.com','foo.internal','abc1234567890.example.com']) {
    assert.equal(trafficValues({referrerHost:bad}).referrerHost,'');
  }
});
test('new collector checks preference again after receipt of ticket',async () => {
  let permitted=true, calls=0;
  const prior=globalThis.fetch;
  globalThis.fetch=async () => { calls++; permitted=false; return Response.json({token:'sample'}); };
  try {
    await registerTraffic({id:'test',source:{}},()=>permitted,()=>assert.fail('unexpected completion'));
    assert.equal(calls,1);
  } finally { globalThis.fetch=prior; }
});
test('signed visitor request reaches only the designated RPC, no raw visitor identifier stored', async () => {
  const prior=globalThis.fetch;
  const rpcCalls=[];
  globalThis.fetch=async (url, options) => {rpcCalls.push([url,JSON.parse(options.body)]);return new Response(null,{status:204});};
  try {
    assert.equal((await handle(request('ready',{headers:{origin:'https://different.example'}}))).status,403);
    assert.equal((await handle(request('ready',{headers:{origin,'sec-gpc':'1'}}))).status,403);
    const {token}=await (await handle(request('ready'))).json();
    const sessionId='e14b5456-45b9-4773-8f61-ca1a75a80de4';
    const body=JSON.stringify({sessionId,startedAt:Date.now(),source:{referrerHost:'www.YELP.com',utmSource:'',utmMedium:'',utmCampaign:'a@b.com'}});
    const headers={origin,'content-type':'application/json',authorization:'Bearer '+token};
    const post=(input=body, custom=headers) => handle(request('visit',{method:'POST',headers:custom,body:input}));
    assert.equal((await post(body,{...headers,origin:'https://totoyahawaii.com'})).status,401);
    assert.equal((await post('{}')).status,400);
    assert.equal((await post(JSON.stringify({data:'x'.repeat(2000)}))).status,400);
    assert.equal((await post()).status,204);
    assert.equal((await post()).status,204);
    assert.match(rpcCalls[0][0],/\/rpc\/totoya_traffic_register$/);
    assert.equal(rpcCalls[0][1].p_hash,rpcCalls[1][1].p_hash);
    assert.match(rpcCalls[0][1].p_hash,/^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(rpcCalls).includes(sessionId));
    assert.equal(rpcCalls[0][1].p_host,'www.yelp.com');
    assert.equal(rpcCalls[0][1].p_campaign,'');
  } finally {globalThis.fetch=prior;}
});
