// A fake OpenAI-compatible AI server for the AI chat smoke test (#129), ported from DabbleCAD Plus
// (see NOTICE). It streams a scripted reply (one get_summary tool call, then text that quotes the
// tool's result) and remembers the Authorization header it last saw.
// Usage: node tools/fakeai.js <file to write its address to>
const http = require('node:http');
const fs = require('node:fs');

let seen = { authorization: null, path: null }, calls = 0;
const chunk = (res, obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
const base = { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'fake-model' };

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    if (req.url === '/page') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><head><title>LM7805 datasheet</title><script>var x=1</script></head><body><nav>menu</nav><main><h1>LM7805</h1><p>Pinout (TO-220): <b>1 IN, 2 GND, 3 OUT</b>.</p><table><tr><td>Vout</td><td>5 V</td></tr></table><a href="/more">More</a></main></body></html>'); return; }
    if (req.url === '/moved') { res.writeHead(302, { Location: 'http://192.168.88.210/rr_status' }); res.end(); return; }
    if (req.url === '/seen') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ ...seen, calls })); return; }
    seen = { authorization: req.headers.authorization || null, path: req.url };
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'Content-Type': 'application/json', ...cors }); res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-model', object: 'model' }] })); return; }
    if (req.url.endsWith('/chat/completions')) {
      calls++;
      const body = JSON.parse(raw || '{}');
      const answered = (body.messages || []).some((m) => m.role === 'tool');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', ...cors });
      if (!answered) {
        chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'get_summary', arguments: '{' } }] } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '}' } }] } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
      } else {
        // quote the summary back, so the test sees the tool really ran on the open Project
        const result = (body.messages || []).filter((m) => m.role === 'tool').pop();
        let n = '?';
        try { const s = JSON.parse(result.content); n = Array.isArray(s.components) ? s.components.length : s.components.count; } catch { /* left as ? */ }
        chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: 'The project has ' } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: { content: `${n} components.` } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      }
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(404, cors); res.end('{}');
  });
});
server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  if (process.argv[2]) fs.writeFileSync(process.argv[2], url); else console.log(url);
});
