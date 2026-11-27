// Minimal WebSocket server (RFC 6455), server-to-client broadcast only.
// Clients may send pings/pongs/close; any data frames are ignored. No deps.

import { createHash } from "node:crypto";
import { STATUS_CODES } from "node:http";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_INCOMING = 4096;
const MAX_BUFFERED = 1 << 20;

/** Encode one unmasked server frame. */
export function frame(opcode, payload = Buffer.alloc(0)) {
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

class Client {
  constructor(socket, ip, onClose) {
    this.socket = socket;
    this.ip = ip;
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    socket.setNoDelay(true);
    socket.setTimeout(0);
    socket.on("data", (chunk) => this.receive(chunk));
    socket.on("error", () => socket.destroy());
    socket.on("close", () => onClose(this));
  }

  write(data) {
    if (this.socket.destroyed) return;
    // A client that stopped reading gets dropped instead of growing our memory.
    if (this.socket.writableLength > MAX_BUFFERED) return this.socket.destroy();
    this.socket.write(data);
  }

  send(text) {
    this.write(frame(0x1, Buffer.from(text)));
  }

  close(code = 1000) {
    if (this.socket.destroyed) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    this.socket.end(frame(0x8, payload));
  }

  receive(chunk) {
    this.alive = true;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 2) {
      const buf = this.buffer;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let length = buf[1] & 0x7f;
      let offset = 2;
      if (!masked) return this.close(1002); // clients must mask
      if (length === 126) {
        if (buf.length < 4) return;
        length = buf.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_INCOMING)) return this.close(1009);
        length = Number(big);
        offset = 10;
      }
      if (length > MAX_INCOMING) return this.close(1009);
      if (buf.length < offset + 4 + length) return;
      const mask = buf.subarray(offset, offset + 4);
      const payload = Buffer.from(buf.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
      this.buffer = buf.subarray(offset + 4 + length);
      if (opcode === 0x8) return this.close(1000);
      if (opcode === 0x9) this.write(frame(0xa, payload));
      // 0xA pong: `alive` is already set. Data frames are ignored.
    }
  }
}

function reject(socket, status) {
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * Accept WebSocket upgrades on `path` and return a broadcast hub.
 * @param {import("node:http").Server} server
 * @param {{ path: string, origin?: string, maxClients?: number, maxPerIp?: number, heartbeatMs?: number,
 *           onConnect?: (client: Client, req: import("node:http").IncomingMessage) => void,
 *           onDisconnect?: (client: Client) => void }} options
 */
export function createHub(server, { path, origin, maxClients = 1000, maxPerIp = 20, heartbeatMs = 30_000, onConnect, onDisconnect }) {
  const clients = new Set();
  const perIp = new Map();

  const removed = (client) => {
    if (!clients.delete(client)) return;
    onDisconnect?.(client);
    const count = (perIp.get(client.ip) ?? 1) - 1;
    if (count > 0) perIp.set(client.ip, count);
    else perIp.delete(client.ip);
  };

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== path) return reject(socket, 404);
    const key = req.headers["sec-websocket-key"];
    if (String(req.headers.upgrade).toLowerCase() !== "websocket" || !key || req.headers["sec-websocket-version"] !== "13") {
      return reject(socket, 400);
    }
    if (origin && req.headers.origin !== origin) return reject(socket, 403);
    const ip = String(req.headers["x-real-ip"] || socket.remoteAddress || "?");
    if (clients.size >= maxClients || (perIp.get(ip) ?? 0) >= maxPerIp) return reject(socket, 503);

    const accept = createHash("sha1").update(key + GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const client = new Client(socket, ip, removed);
    clients.add(client);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    if (head?.length) client.receive(head);
    onConnect?.(client, req);
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.socket.destroy();
        continue;
      }
      client.alive = false;
      client.write(frame(0x9));
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    get size() {
      return clients.size;
    },
    /** Every connected client (for per-user lookups). */
    clients() {
      return [...clients];
    },
    /** Send one JSON message to every connected client (encoded once). */
    broadcast(message) {
      const data = frame(0x1, Buffer.from(JSON.stringify(message)));
      for (const client of clients) client.write(data);
    },
    close() {
      clearInterval(heartbeat);
      for (const client of clients) client.close(1001);
    },
  };
}
