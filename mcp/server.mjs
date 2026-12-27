#!/usr/bin/env node
// Minimal MCP server (stdio, no dependencies): lets an assistant build links that open the tool with given settings,
// and work live on the copy of the tool it serves at http://localhost:7337 (METABALL_PORT to change).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';

const BASE = 'https://memo-es.github.io/metaball-effects/';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const styles = [...html.match(/const STYLES = \{([\s\S]*?)\n\};/)[1].matchAll(/^  (\w+):/gm)].map((m) => m[1]);
const parts = Object.fromEntries([...html.match(/const PARTS = \{([\s\S]*?)\n\};/)[1].matchAll(/(\w+): words\('([^']+)'\)/g)].map((m) => [m[1], m[2].split(' ')]));

// ---- live link: this computer only, and only the page this server itself serves ----
const PORT = Number(process.env.METABALL_PORT) || 7337, LOCAL = `http://localhost:${PORT}`;
const OURS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
let page = null, portError = null, nextId = 0;
const waiting = new Map();
const web = createServer((req, res) => {
  const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
  const foreign = !OURS.includes(req.headers.host) || (origin && !OURS.some((h) => origin === `http://${h}`)) || (req.url !== '/' && site && site !== 'same-origin' && site !== 'none');
  if (foreign) return res.writeHead(403).end();
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html'))
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(new URL('../index.html', import.meta.url)));
  if (req.method === 'GET' && req.url === '/live') {   // the newest tab is the one Claude works on
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write('event: ready\ndata: 1\n\n');
    page?.end('event: bye\ndata: 1\n\n'); page = res; req.on('close', () => { if (page === res) page = null; });
    return;
  }
  if (req.method === 'POST' && req.url === '/reply' && req.headers['content-type'] === 'application/json') {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 2e7) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      try { const msg = JSON.parse(Buffer.concat(chunks).toString()); waiting.get(msg.id)?.(msg); } catch {}
      res.writeHead(204).end();
    });
    return;
  }
  res.writeHead(404).end();
});
web.on('error', (e) => { portError = e.message; });
web.listen(PORT, '127.0.0.1');

function ask(cmd, args) {
  if (portError) throw new Error(`The live link could not start: ${portError}`);
  if (!page) throw new Error(`No tool tab is connected. Open ${LOCAL} in the browser, then try again.`);
  return new Promise((resolve, reject) => {
    const id = ++nextId, timer = setTimeout(() => { waiting.delete(id); reject(new Error('The tool tab did not answer.')); }, 15000);
    waiting.set(id, (msg) => { clearTimeout(timer); waiting.delete(id); msg.error ? reject(new Error(msg.error)) : resolve(msg.result); });
    page.write(`data: ${JSON.stringify({ id, cmd, args })}\n\n`);
  });
}

const TOOLS = [
  { name: 'list_options', description: 'List the styles and the setting names, grouped by topic.', inputSchema: { type: 'object', properties: {} } },
  { name: 'make_link', description: 'Build a link that opens the tool with these settings, for example {"source":"text","text":"Fluid","style":"Ring"}. source is balls, text or svg. points is a list of {x,y,r,type,amt,motion} on a 1600 by 900 frame.',
    inputSchema: { type: 'object', properties: { settings: { type: 'object' } }, required: ['settings'] } },
  { name: 'get_current', description: `Read every setting of the tool as it is on screen now (the tab open at ${LOCAL}).`, inputSchema: { type: 'object', properties: {} } },
  { name: 'change_current', description: 'Change settings on the open tool, in real time. Send only what should change. dotScale resizes all dots together.',
    inputSchema: { type: 'object', properties: { settings: { type: 'object' } }, required: ['settings'] } },
  { name: 'see_current', description: 'Return a picture of what the open tool is showing now.', inputSchema: { type: 'object', properties: {} } },
];

function check(set) {
  const known = new Set(Object.values(parts).flat()), bad = Object.keys(set).filter((k) => !known.has(k));
  if (bad.length) throw new Error(`Unknown settings: ${bad.join(', ')}`);
  if (set.style && !styles.includes(set.style)) throw new Error(`Unknown style: ${set.style}`);
  return set;
}
const text = (t) => [{ type: 'text', text: t }];

async function call(name, args) {
  if (name === 'list_options') return text(JSON.stringify({ styles, settings: parts, deformTypes: ['melt', 'smear', 'attract', 'bulge', 'twirl', 'ripple', 'drop'], movements: ['still', 'pulse', 'bounce', 'orbit', 'wander', 'follow'] }));
  if (name === 'make_link') return text(`${BASE}#s=${Buffer.from(JSON.stringify(check(args?.settings ?? {}))).toString('base64url')}`);
  if (name === 'get_current') return text(JSON.stringify(await ask('state')));
  if (name === 'change_current') return text(JSON.stringify(await ask('apply', { settings: check(args?.settings ?? {}) })));
  if (name === 'see_current') return [{ type: 'image', data: await ask('screenshot'), mimeType: 'image/png' }];
  throw new Error(`Unknown tool: ${name}`);
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg; if (id === undefined) return;
  const reply = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
  if (method === 'initialize') reply({ result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'metaball-effects', version: '1.0.0' } } });
  else if (method === 'tools/list') reply({ result: { tools: TOOLS } });
  else if (method === 'tools/call') {
    call(params.name, params.arguments).then((content) => reply({ result: { content } }))
      .catch((e) => reply({ result: { isError: true, content: text(e.message) } }));
  } else if (method === 'ping') reply({ result: {} });
  else reply({ error: { code: -32601, message: 'Method not found' } });
});
process.stdin.on('end', () => setTimeout(() => process.exit(0), 100));
