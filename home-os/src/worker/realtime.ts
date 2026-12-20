/**
 * HomeHub keeps open apps up to date. While someone has Home OS open it reads each service at
 * that service's pace, and right after a command it reads the device back quickly until the
 * change is confirmed or the deadline passes. It tells connected apps when something changed;
 * they then fetch the home again, so every screen shows the same stored, checked state.
 * It uses WebSocket hibernation, so it costs nothing while idle.
 */
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';
import { checkPending, pollInterval, syncDue } from './home/devices';
import { runForChanges } from './home/automations';
import { connectedIntegrations } from './integrations/registry';

const FAST_STEPS = [1500, 2500, 4000, 6000, 9000, 12000];

export class HomeHub extends DurableObject<Env> {
  private fastStep = 0;
  private forceNext = false;

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/live') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      await this.schedule(250);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === '/command') {
      // A command was just sent: confirm it quickly.
      this.fastStep = 0;
      await this.schedule(FAST_STEPS[0], true);
      this.broadcast();
      return new Response('ok');
    }
    if (url.pathname === '/changed') {
      this.broadcast();
      return new Response('ok');
    }
    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message === 'ping') ws.send('pong');
    else if (message === 'refresh') {
      this.forceNext = true;
      await this.schedule(100, true);
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code, 'closing'); } catch {}
  }

  private broadcast() {
    const msg = JSON.stringify({ type: 'update', at: Date.now() });
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(msg); } catch {}
    }
  }

  private async schedule(delay: number, sooner = false) {
    const at = Date.now() + delay;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || (sooner && at < current) || current < Date.now()) await this.ctx.storage.setAlarm(at);
  }

  async alarm() {
    const viewers = this.ctx.getWebSockets().length;
    let changed = false;
    try {
      if (viewers > 0 || this.forceNext) {
        const results = await syncDue(this.env, { force: this.forceNext });
        this.forceNext = false;
        for (const r of results) {
          if (r.changes.length || !r.ok) changed = true;
          await runForChanges(this.env, r.changes);
        }
        if (results.length) changed = true; // fresher "checked" times
      }
      const pending = await checkPending(this.env);
      if (pending.settled) changed = true;
      if (changed) this.broadcast();

      if (pending.remaining > 0) {
        this.fastStep = Math.min(this.fastStep + 1, FAST_STEPS.length - 1);
        await this.ctx.storage.setAlarm(Date.now() + FAST_STEPS[this.fastStep]);
        return;
      }
      this.fastStep = 0;
      if (viewers > 0) await this.ctx.storage.setAlarm(Date.now() + (await this.nextDue()));
    } catch (err) {
      console.error('HomeHub alarm failed', err);
      if (viewers > 0) await this.ctx.storage.setAlarm(Date.now() + 30_000);
    }
  }

  /** Time until the next integration is due for a read, between 3 seconds and 10 minutes. */
  private async nextDue(): Promise<number> {
    let next = 10 * 60_000;
    for (const { integration, row } of await connectedIntegrations(this.env)) {
      const interval = await pollInterval(this.env, integration);
      if (!Number.isFinite(interval)) continue;
      const due = (row.last_sync_at ?? 0) + interval - Date.now();
      next = Math.min(next, Math.max(due, 3000));
    }
    return next;
  }
}

export function hub(env: Env) {
  return env.HUB.get(env.HUB.idFromName('home'));
}

export async function notifyHub(env: Env, path: '/command' | '/changed') {
  try {
    await hub(env).fetch(`https://hub${path}`, { method: 'POST' });
  } catch (err) {
    console.error('Could not reach HomeHub', err);
  }
}
