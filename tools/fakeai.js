// A fake OpenAI-compatible AI server for the AI chat smoke test (#129), ported from DabbleCAD Plus
// (see NOTICE). It streams a scripted reply (one get_summary tool call, then text that quotes the
// tool's result; "place …" places a part; "look at …" renders a footprint and says if the picture
// came back; "datasheet" reads page 2 of a PDF and says if its picture came back) and remembers the Authorization header it last saw.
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
    if (req.url === '/datasheet.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf', 'Access-Control-Allow-Origin': '*' }); res.end(fs.readFileSync(require('node:path').join(__dirname, '..', 'test', 'fixtures', 'datasheet.pdf'))); return; }
    if (req.url === '/moved') { res.writeHead(302, { Location: 'http://192.168.88.210/rr_status' }); res.end(); return; }
    if (req.url === '/seen') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ ...seen, calls })); return; }
    seen = { authorization: req.headers.authorization || null, path: req.url };
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'Content-Type': 'application/json', ...cors }); res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-model', object: 'model' }] })); return; }
    if (req.url.endsWith('/chat/completions')) {
      calls++;
      const body = JSON.parse(raw || '{}');
      // this turn's tool has answered when the last message is its result (earlier turns don't count)
      // (a tool's picture comes as a user message just after the results)
      const msgs = body.messages || [], last = msgs.at(-1);
      const pictureAfter = last?.role === 'user' && Array.isArray(last.content) && last.content.some((c) => c.type === 'image_url') && msgs.at(-2)?.role === 'tool';
      const answered = last?.role === 'tool' || pictureAfter;
      // "place …" asks for an edit (a 10k resistor); anything else reads the summary
      const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user' && !(Array.isArray(m.content) && m.content.some((c) => c.type === 'image_url')));
      const asked = typeof lastUser?.content === 'string' ? lastUser.content : (lastUser?.content || []).map((c) => c.text || '').join(' ');
      const edit = /\bplace\b/i.test(asked), sheet = /\bdatasheet\b/i.test(asked), look = /\blook at\b/i.test(asked) || sheet;
      // "datasheet": read_pdf_pages, page 2 of the attached PDF, or of /datasheet.pdf here
      const attached = /attached a PDF, "([^"]+)"/.exec(asked);
      const own = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', ...cors });
      if (look && answered) {
        // say whether the picture came back with the result
        const pic = pictureAfter ? last.content.find((c) => c.type === 'image_url').image_url.url : '';
        chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: /^data:image\/jpeg;base64,.{1000,}/.test(pic) ? `I saw a picture (${pic.length} characters).` : 'No picture came back.' } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
        res.end('data: [DONE]\n\n');
        return;
      }
      if (!answered) {
        const [name, args] = sheet ? ['read_pdf_pages', [attached ? `{"file":"${attached[1]}",` : `{"url":"${own}/datasheet.pdf",`, '"pages":[2]}']] : look ? ['render_footprint_model', ['{"footprint":"SOIC-8_3.9x4.9mm_P1.27mm",', '"views":["top"]}']] : edit ? ['place_component', ['{"part":"Resistor",', '"value":"10k"}']] : ['get_summary', ['{', '}']];
        chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: args[0] } }] } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args[1] } }] } }] });
        chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
      } else {
        const result = (body.messages || []).filter((m) => m.role === 'tool').pop();
        if (edit) {
          // say what the tool did (it was skipped in Ask mode, or placed a part)
          const placed = /"ref":"(\w+)"/.exec(result?.content || '');
          chunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: placed ? `Placed ${placed[1]}, a 10k resistor.` : 'I left it.' } }] });
          chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
          res.end('data: [DONE]\n\n');
          return;
        }
        // quote the summary back, so the test sees the tool really ran on the open Project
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
