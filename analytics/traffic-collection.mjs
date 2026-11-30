import {trafficValues} from './traffic-values.mjs';

const endpoint = 'https://ienpcqwouqvnfrqnisoj.supabase.co/functions/v1/totoya-traffic';
const options = {credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store'};
export async function registerTraffic(session, allowed, complete) {
  if (!allowed()) return;
  const ready = await fetch(endpoint + '/ready', options);
  if (!ready.ok || !allowed()) return;
  const {token} = await ready.json();
  if (typeof token !== 'string' || !allowed()) return;
  const event = {sessionId: session.id, startedAt: session.started, source: trafficValues(session.source)};
  const response = await fetch(endpoint + '/visit', {...options, method: 'POST', keepalive: true,
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token},
    body: JSON.stringify(event)});
  if (response.ok && allowed()) complete();
}
