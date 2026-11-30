import { createAreaHandler } from './handler.mjs';

const project = Deno.env.get('SUPABASE_URL');
function secret(): string {
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  const key = keys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) throw new Error('Server credential unavailable');
  return key;
}

async function rpc(action: 'report' | 'record', args: Record<string, unknown>) {
  const key = secret();
  const headers: Record<string,string> = {apikey:key,'Content-Type':'application/json'};
  if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
  const response = await fetch(project + '/rest/v1/rpc/totoya_area_' + action, {
    method:'POST',headers,body:JSON.stringify(args),signal:AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error('Area database unavailable');
  return response.json();
}

Deno.serve(createAreaHandler({rpc,secret}));
