import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createAreaHandler } from './handler.mjs';

const origin = 'https://www.totoyahawaii.com';
const base = 'https://example.invalid/functions/v1/totoya-area/';
const sessionId = '99180a9d-f35f-4623-acd7-5c87f839738e';

async function setup() {
  const observations = [];
  const handler = createAreaHandler({
    rpc: async (operation, args) => {
      if (operation === 'report') return {version:1,measured:0,counts:[],boards:[],hours:[],subdistricts:[],coverage:null};
      observations.push(args);
      return true;
    },
    secret: () => 'unit-test-only'
  });
  const ready = await handler(new Request(base+'ready',{headers:{Origin:origin}}));
  assert.equal(ready.status,200);
  assert.equal(ready.headers.get('access-control-allow-origin'),origin);
  const {token} = await ready.json();
  const post = (data, site=origin, bearer=token) => handler(new Request(base+'visit',{
    method:'POST', headers:{Origin:site,Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify(data)
  }));
  return {handler,observations,post};
}

test('each board and subdistrict in the bundled GIS is admitted, including undivided areas',async () => {
  const {post,observations} = await setup();
  const boundary = JSON.parse(await readFile(new URL('../../analytics/oahu-neighborhoods.geojson',import.meta.url),'utf8'));
  const valid = new Set(boundary.features.map(({properties:p})=>Number(p.board_num)+'-'+(Number(p.dist_num)||0)));
  for(const key of valid) {
    const [board,district] = key.split('-').map(Number);
    assert.equal((await post({sessionId,status:'district',board,district})).status,204,key);
  }
  assert.equal(observations.length,valid.size);
  assert.match(observations[0].p_hash,/^[0-9a-f]{64}$/);
  assert.ok(observations.every(row=>row.p_hash===observations[0].p_hash));
  assert.ok(!JSON.stringify(observations).includes(sessionId));
});

test('foreign origins, invalid tokens, coordinates, postcodes and non-listed districts never reach storage',async () => {
  const {post,observations} = await setup();
  const normal = {sessionId,status:'district',board:4,district:1};
  assert.equal((await post(normal,'https://example.invalid')).status,403);
  assert.equal((await post(normal,'https://totoyahawaii.com')).status,401);
  assert.equal((await post(normal,origin,'invalid')).status,401);
  for(const data of [{...normal,latitude:0},{...normal,longitude:0},{...normal,postcode:'test'},
      {...normal,district:4},{...normal,board:19},{...normal,district:0},
      {sessionId,status:'outside',board:4},{sessionId,status:'uncertain',district:1}]) {
    assert.equal((await post(data)).status,400);
  }
  assert.equal((await post({...normal,more:'a'.repeat(600)})).status,413);
  assert.equal(observations.length,0);
});

test('only named periods can query the aggregate and unknown origins get no write capability',async () => {
  const {handler,post,observations} = await setup();
  for(const name of ['today','yesterday','7','30','90']) {
    assert.equal((await handler(new Request(base+'report?period='+name))).status,200);
  }
  assert.equal((await handler(new Request(base+'report?period=1'))).status,400);
  assert.equal((await handler(new Request(base+'report?period=7&date=2026-01-01'))).status,400);
  assert.deepEqual(await (await handler(new Request(base+'ready'))).json(),{version:1});
  for(const status of ['uncertain','outside']) assert.equal((await post({sessionId,status})).status,204);
  assert.ok(observations.every(row=>row.p_board===null && row.p_district===null));
});
