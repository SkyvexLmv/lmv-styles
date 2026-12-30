// Telefon-Server für LMV Styles.
// Verbindet genau zwei Leute, die denselben geheimen Raum kennen, und reicht ihre Pakete weiter.
// Die Pakete sind schon in der Mod verschlüsselt. Hier wird nichts gespeichert, nichts mitgeschrieben
// und keine Adresse an den anderen weitergegeben.
import { DurableObject } from "cloudflare:workers";

const PROTO = "lmv-telefon", MAX_BYTES = 1200, MAX_PER_SECOND = 70, MAX_MS = 4 * 60 * 60 * 1000;

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/v1\/([0-9a-f]{40})\/([ab])$/);
    if (!m) return new Response("LMV Telefon läuft\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Nur für die Mod", { status: 426 });
    if (!(req.headers.get("Sec-WebSocket-Protocol") ?? "").split(",").some((p) => p.trim() === PROTO)) return new Response("Nur für die Mod", { status: 400 });
    // Raum in Europa, damit die Wege kurz sind
    const room = env.ROOM.get(env.ROOM.idFromName(m[1]), { locationHint: "weur" });
    return room.fetch(new Request("https://raum/" + m[2], { headers: { Upgrade: "websocket" } }));
  },
};

export class Room extends DurableObject {
  rate = new Map();

  fetch(req) {
    const side = new URL(req.url).pathname.slice(1);
    // Kommt jemand nach einem Wackler wieder, ersetzt die neue Verbindung die alte. Mehr als zwei Leute gehen nie.
    for (const old of this.ctx.getWebSockets(side)) try { old.close(4000, "ersetzt"); } catch {}
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [side]);
    server.serializeAttachment({ side, since: Date.now() });
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": PROTO } });
  }

  webSocketMessage(ws, data) {
    const me = ws.deserializeAttachment(), now = Date.now();
    if (typeof data === "string" || data.byteLength > MAX_BYTES || now - me.since > MAX_MS) return ws.close(1008, "nicht erlaubt");
    const r = this.rate.get(me.side) ?? { at: now, n: 0 };
    if (now - r.at >= 1000) { r.at = now; r.n = 0; }
    this.rate.set(me.side, r);
    if (++r.n > MAX_PER_SECOND) return;
    for (const other of this.ctx.getWebSockets(me.side === "a" ? "b" : "a")) try { other.send(data); } catch {}
  }

  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
  webSocketError() {}
}
