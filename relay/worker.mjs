// Hosted relay between an assistant and your open tab, on Cloudflare Workers.
//   /tab/<key>   the tool connects here (WebSocket)
//   /mcp/<key>   the assistant connects here (MCP over HTTP)
// The key is made in your browser and works like a password. Nothing is stored or logged.
import { DurableObject } from 'cloudflare:workers';
import html from '../index.html';
import { makeTools } from '../mcp/tools.mjs';

const { rpc } = makeTools(html, 'the tab you connected with the Connect to Claude switch');
const TOOL_ORIGINS = ['https://memo-es.github.io'];
const local = (origin) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/(tab|mcp)\/([\w-]{43,64})$/);
    if (!m) return new Response('Not found', { status: 404 });
    const [, side, key] = m, origin = req.headers.get('origin');
    if (side === 'tab' && (req.headers.get('upgrade') !== 'websocket' || !(TOOL_ORIGINS.includes(origin) || local(origin ?? '')))) return new Response('Forbidden', { status: 403 });
    if (side === 'mcp' && req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
    return env.ROOM.get(env.ROOM.idFromName(key)).fetch(req);
  },
};

// one room per key: it holds the tab's socket and passes each request to it
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiting = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));   // keeps the socket alive without waking the room
  }

  async fetch(req) {
    if (req.headers.get('upgrade') === 'websocket') {
      for (const old of this.ctx.getWebSockets()) old.close(4000, 'moved to a newer tab');
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    let msg;
    try { msg = await req.json(); } catch { return new Response('Bad request', { status: 400 }); }
    const out = await rpc(msg, (cmd, args) => this.ask(cmd, args));
    return out ? Response.json(out) : new Response(null, { status: 202 });
  }

  ask(cmd, args) {
    const tab = this.ctx.getWebSockets().find((ws) => ws.readyState === 1);
    if (!tab) throw new Error('No tool tab is connected. Open the tool and turn on Connect to Claude, then try again.');
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID(), timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('The tool tab did not answer.')); }, 20000);
      this.waiting.set(id, (msg) => { clearTimeout(timer); this.waiting.delete(id); msg.error ? reject(new Error(msg.error)) : resolve(msg.result); });
      tab.send(JSON.stringify({ id, cmd, args }));
    });
  }

  webSocketMessage(ws, data) {
    try { const msg = JSON.parse(data); this.waiting.get(msg.id)?.(msg); } catch {}
  }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
}
