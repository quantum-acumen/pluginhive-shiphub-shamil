// Minimal Socket.IO v4 client (Engine.IO 4, WebSocket transport only) on
// Node 22's built-in WebSocket, so the journey needs no npm install.
// Supports what the journey needs: connect with auth, emit with an ack,
// listen for events, answer pings. No binary packets, no reconnects.
//
//   const socket = await connectSocket(API_URL, { token });
//   await socket.emitWithAck('seller:items:subscribe');
//   socket.on('seller:item:updated', (item) => ...);
//   socket.close();

const OPEN = '0';
const PING = '2';
const PONG = '3';
const MESSAGE = '4';
// Socket.IO packet types, inside an Engine.IO message.
const CONNECT = '0';
const EVENT = '2';
const ACK = '3';
const CONNECT_ERROR = '4';

export function socketUrl(httpUrl) {
    const url = new URL('/socket.io/', httpUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('EIO', '4');
    url.searchParams.set('transport', 'websocket');
    return url.toString();
}

/** Splits "42[...]" / "4312[...]" into { type, id, payload }. */
export function parsePacket(data) {
    if (data[0] !== MESSAGE) return { engine: data[0], payload: data.slice(1) };
    const type = data[1];
    const m = data.slice(2).match(/^(\d*)([\s\S]*)$/);
    return {
        engine: MESSAGE,
        type,
        id: m[1] === '' ? null : Number(m[1]),
        payload: m[2] ? JSON.parse(m[2]) : null,
    };
}

export function connectSocket(httpUrl, auth = {}, { timeoutMs = 10_000 } = {}) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(socketUrl(httpUrl));
        const listeners = new Map();
        const acks = new Map();
        let nextAck = 0;
        let connected = false;

        const timer = setTimeout(() => {
            ws.close();
            reject(new Error(`Socket.IO: not connected after ${timeoutMs}ms`));
        }, timeoutMs);

        const socket = {
            on(event, fn) {
                if (!listeners.has(event)) listeners.set(event, []);
                listeners.get(event).push(fn);
            },
            emitWithAck(event, ...args) {
                const id = nextAck++;
                return new Promise((ok, fail) => {
                    const t = setTimeout(() => {
                        acks.delete(id);
                        fail(new Error(`Socket.IO: no ack for ${event} after ${timeoutMs}ms`));
                    }, timeoutMs);
                    acks.set(id, (payload) => {
                        clearTimeout(t);
                        ok(payload[0]);
                    });
                    ws.send(`${MESSAGE}${EVENT}${id}${JSON.stringify([event, ...args])}`);
                });
            },
            close() {
                ws.close();
            },
        };

        ws.onmessage = ({ data }) => {
            const packet = parsePacket(String(data));
            if (packet.engine === OPEN) {
                ws.send(`${MESSAGE}${CONNECT}${JSON.stringify(auth)}`);
            } else if (packet.engine === PING) {
                ws.send(PONG);
            } else if (packet.engine === MESSAGE) {
                if (packet.type === CONNECT) {
                    connected = true;
                    clearTimeout(timer);
                    resolve(socket);
                } else if (packet.type === CONNECT_ERROR) {
                    clearTimeout(timer);
                    ws.close();
                    reject(new Error(`Socket.IO connect refused: ${packet.payload?.message ?? 'unknown'}`));
                } else if (packet.type === EVENT) {
                    const [event, ...args] = packet.payload;
                    for (const fn of listeners.get(event) ?? []) fn(...args);
                } else if (packet.type === ACK && acks.has(packet.id)) {
                    acks.get(packet.id)(packet.payload);
                    acks.delete(packet.id);
                }
            }
        };
        ws.onerror = (e) => {
            if (!connected) {
                clearTimeout(timer);
                reject(new Error(`Socket.IO: ${e.message ?? 'WebSocket error'}`));
            }
        };
    });
}
