// The tools an assistant gets, shared by the local server (server.mjs) and the hosted relay (relay/worker.mjs).
export const BASE = 'https://memo-es.github.io/metaball-effects/';

export function makeTools(html, where) {
  const styles = [...html.match(/const STYLES = \{([\s\S]*?)\n\};/)[1].matchAll(/^  (\w+):/gm)].map((m) => m[1]);
  const parts = Object.fromEntries([...html.match(/const PARTS = \{([\s\S]*?)\n\};/)[1].matchAll(/(\w+): words\('([^']+)'\)/g)].map((m) => [m[1], m[2].split(' ')]));
  const none = { type: 'object', properties: {} }, settings = { type: 'object', properties: { settings: { type: 'object' } }, required: ['settings'] };
  const TOOLS = [
    { name: 'list_options', description: 'List the styles and the setting names, grouped by topic.', inputSchema: none },
    { name: 'make_link', description: 'Build a link that opens the tool with these settings, for example {"source":"text","text":"Fluid","style":"Ring"}. source is balls, text or svg. points is a list of {x,y,r,type,amt,motion} on a 1600 by 900 frame.', inputSchema: settings },
    { name: 'get_current', description: `Read every setting of the tool as it is on screen now (${where}).`, inputSchema: none },
    { name: 'change_current', description: 'Change settings on the open tool, in real time. Send only what should change. dotScale resizes all dots together. saveAs saves what is then on screen as a saved look with that name, replacing a look of the same name.', inputSchema: settings },
    { name: 'see_current', description: 'Return a picture of what the open tool is showing now.', inputSchema: none },
  ];
  const text = (t) => [{ type: 'text', text: t }];
  const check = (set) => {
    const known = new Set(Object.values(parts).flat()), bad = Object.keys(set).filter((k) => !known.has(k));
    if (bad.length) throw new Error(`Unknown settings: ${bad.join(', ')}`);
    if (set.style && !styles.includes(set.style)) throw new Error(`Unknown style: ${set.style}`);
    return set;
  };
  const link = (set) => `${BASE}#s=${btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(set)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

  // ask(command, args) reaches the open tab
  async function call(name, args, ask) {
    if (name === 'list_options') return text(JSON.stringify({ styles, settings: parts, deformTypes: ['melt', 'smear', 'attract', 'bulge', 'twirl', 'ripple', 'drop'], movements: ['still', 'pulse', 'bounce', 'orbit', 'wander', 'follow'] }));
    if (name === 'make_link') return text(link(check(args?.settings ?? {})));
    if (name === 'get_current') return text(JSON.stringify(await ask('state')));
    if (name === 'change_current') {
      const { saveAs, ...set } = args?.settings ?? {};
      return text(JSON.stringify(await ask('apply', { settings: { ...check(set), saveAs } })));
    }
    if (name === 'see_current') return [{ type: 'image', data: await ask('screenshot'), mimeType: 'image/png' }];
    throw new Error(`Unknown tool: ${name}`);
  }

  // one JSON-RPC message in, the reply out (undefined for notifications)
  async function rpc(msg, ask) {
    const { id, method, params } = msg ?? {};
    if (id === undefined) return;
    const reply = (body) => ({ jsonrpc: '2.0', id, ...body });
    if (method === 'initialize') return reply({ result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'metaball-effects', version: '1.1.0' } } });
    if (method === 'tools/list') return reply({ result: { tools: TOOLS } });
    if (method === 'ping') return reply({ result: {} });
    if (method !== 'tools/call') return reply({ error: { code: -32601, message: 'Method not found' } });
    try { return reply({ result: { content: await call(params.name, params.arguments, ask) } }); }
    catch (e) { return reply({ result: { isError: true, content: text(e.message) } }); }
  }
  return { rpc };
}
