/* Supabase Realtime 원시 프로토콜 확인용 프로브 (개발용, 앱에는 쓰이지 않음)
 * 두 클라이언트를 붙여 presence / broadcast 가 실제로 오가는지 확인한다.
 *   node test/realtime-probe.mjs
 */
const URL = 'wss://zdcdvjlssncsawpqsjwe.supabase.co/realtime/v1/websocket?apikey=sb_publishable_pLkbspw3eIAOO41uVSr-tA_9Asecqzq&vsn=1.0.0';
const TOPIC = 'realtime:theko:room:PROBE1';

function client(name) {
  const ws = new WebSocket(URL);
  const log = [];
  const clientId = name + '-' + Math.random().toString(36).slice(2, 8);
  let ref = 0;

  function send(event, payload, joinRef) {
    ref += 1;
    const frame = { topic: TOPIC, event, payload, ref: String(ref) };
    if (joinRef) frame.join_ref = joinRef;
    ws.send(JSON.stringify(frame));
    return String(ref);
  }

  ws.addEventListener('message', (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.event === 'phx_reply' || msg.event === 'presence_state' || msg.event === 'presence_diff' || msg.event === 'broadcast') {
      log.push([name, msg.event, JSON.stringify(msg.payload).slice(0, 220)]);
    }
  });

  return {
    name, clientId, log,
    open: () => new Promise((res, rej) => {
      ws.addEventListener('open', () => res());
      ws.addEventListener('error', (e) => rej(new Error('ws error ' + name)));
    }),
    join: () => send('phx_join', { config: { broadcast: { self: false, ack: false }, presence: { key: clientId }, private: false } }, String(ref + 1)),
    track: () => send('presence', { type: 'presence', event: 'track', payload: { nickname: name } }),
    say: (text) => send('broadcast', { type: 'broadcast', event: 'hello', payload: { from: name, text } }),
    close: () => ws.close(),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const a = client('A');
const b = client('B');
await a.open();
a.join();
await sleep(1200);
await a.track();
await sleep(800);
await b.open();
b.join();
await sleep(1200);
await b.track();
await sleep(800);
a.say('from-A');
b.say('from-B');
await sleep(1500);
a.close();
await sleep(1200);

for (const c of [a, b]) {
  console.log('=== ' + c.name + ' ===');
  for (const row of c.log) console.log(row.join(' | '));
}
process.exit(0);
