#!/usr/bin/env node
// Minimal MCP server (stdio, no dependencies): lets an assistant build links that open the tool with given settings.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const BASE = 'https://memo-es.github.io/metaball-effects/';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const styles = [...html.match(/const STYLES = \{([\s\S]*?)\n\};/)[1].matchAll(/^  (\w+):/gm)].map((m) => m[1]);
const parts = Object.fromEntries([...html.match(/const PARTS = \{([\s\S]*?)\n\};/)[1].matchAll(/(\w+): words\('([^']+)'\)/g)].map((m) => [m[1], m[2].split(' ')]));

const TOOLS = [
  { name: 'list_options', description: 'List the styles and the setting names, grouped by topic.', inputSchema: { type: 'object', properties: {} } },
  { name: 'make_link', description: 'Build a link that opens the tool with these settings, for example {"source":"text","text":"Fluid","style":"Ring"}. source is balls, text or svg. points is a list of {x,y,r,type,amt,motion} on a 1600 by 900 frame.',
    inputSchema: { type: 'object', properties: { settings: { type: 'object' } }, required: ['settings'] } },
];

function call(name, args) {
  if (name === 'list_options') return JSON.stringify({ styles, settings: parts, deformTypes: ['melt', 'smear', 'attract', 'bulge', 'twirl', 'ripple', 'drop'], movements: ['still', 'pulse', 'bounce', 'orbit', 'wander', 'follow'] });
  if (name === 'make_link') {
    const set = args?.settings ?? {}, known = new Set(Object.values(parts).flat()), bad = Object.keys(set).filter((k) => !known.has(k));
    if (bad.length) throw new Error(`Unknown settings: ${bad.join(', ')}`);
    if (set.style && !styles.includes(set.style)) throw new Error(`Unknown style: ${set.style}`);
    return `${BASE}#s=${Buffer.from(JSON.stringify(set)).toString('base64url')}`;
  }
  throw new Error(`Unknown tool: ${name}`);
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg; if (id === undefined) return;
  const reply = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
  if (method === 'initialize') reply({ result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'metaball-effects', version: '1.0.0' } } });
  else if (method === 'tools/list') reply({ result: { tools: TOOLS } });
  else if (method === 'tools/call') {
    try { reply({ result: { content: [{ type: 'text', text: call(params.name, params.arguments) }] } }); }
    catch (e) { reply({ result: { isError: true, content: [{ type: 'text', text: e.message }] } }); }
  } else if (method === 'ping') reply({ result: {} });
  else reply({ error: { code: -32601, message: 'Method not found' } });
});
