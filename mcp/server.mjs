#!/usr/bin/env node
// Minimal MCP server (stdio, no dependencies): lets an assistant build links that open the tool with given settings,
// and work live on the copy of the tool it serves at http://localhost:7337 (METABALL_PORT to change).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { makeTools } from './tools.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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

const { rpc } = makeTools(html, `the tab open at ${LOCAL}`);

createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const out = await rpc(msg, ask);
  if (out) process.stdout.write(JSON.stringify(out) + '\n');
});
process.stdin.on('end', () => setTimeout(() => process.exit(0), 100));
