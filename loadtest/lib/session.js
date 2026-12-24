import http from 'k6/http';
import encoding from 'k6/encoding';
import { API, required } from './config.js';

// Logs in the way the web app does: the password is RSA-OAEP encrypted with
// the api's public key, the access token lives 90 seconds and is renewed with
// the refresh-token cookie (rotated on every use). One Session is one browser
// tab: it belongs to one VU and is never shared, because a rotated refresh
// token used twice is treated as theft and the session is revoked.

const REFRESH_AFTER_MS = 70_000; // the access token lives 90 s
const AUTH_PARAMS = { tags: { name: 'auth' }, responseCallback: http.expectedStatuses(200) };

export function fetchPublicKey() {
    const res = http.post(`${API}/auth/public-key`, null, AUTH_PARAMS);
    if (res.status !== 200) throw new Error(`public key: HTTP ${res.status}`);
    return res.json('publicKey');
}

let cryptoKey = null; // per VU
async function encryptPassword(publicKeyPem, password) {
    if (!cryptoKey) {
        const der = encoding.b64decode(publicKeyPem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
        cryptoKey = await crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    }
    const plain = new TextEncoder().encode(JSON.stringify({ password, ts: Date.now() }));
    return encoding.b64encode(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, cryptoKey, plain));
}

function refreshCookieFrom(res) {
    const cookie = res.cookies.shiphub_refresh;
    return cookie && cookie[0] ? cookie[0].value : null;
}

// A throwaway jar per call: the refresh cookie is sent by hand, so k6's own
// jar never adds a second copy (or drops it for being Secure over plain http).
function authPost(path, body, cookie) {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = `shiphub_refresh=${cookie}`;
    return http.post(`${API}${path}`, body, { ...AUTH_PARAMS, headers, jar: new http.CookieJar() });
}

export class Session {
    // passwordVar: the environment variable holding this login's password.
    constructor(email, publicKeyPem, passwordVar = 'SELLER_PASSWORD') {
        this.email = email;
        this.publicKeyPem = publicKeyPem;
        this.passwordVar = passwordVar;
        this.token = null;
        this.refresh = null;
        this.sellerId = null;
        this.issuedAt = 0;
    }

    async login() {
        const password = await encryptPassword(this.publicKeyPem, required(this.passwordVar));
        const res = authPost('/auth/login', JSON.stringify({ email: this.email, password }));
        if (res.status !== 200) throw new Error(`login ${this.email}: HTTP ${res.status}`);
        this.token = res.json('data.accessToken');
        this.sellerId = res.json('data.user.sellerId');
        this.refresh = refreshCookieFrom(res);
        this.issuedAt = Date.now();
    }

    renew() {
        const res = authPost('/auth/refresh', null, this.refresh);
        if (res.status !== 200) throw new Error(`refresh ${this.email}: HTTP ${res.status}`);
        this.token = res.json('data.accessToken');
        this.refresh = refreshCookieFrom(res) || this.refresh;
        this.issuedAt = Date.now();
    }

    // A session logged in by setup() and handed to one VU (plain data crosses
    // from setup to the VUs, not objects).
    toJSON() {
        return { email: this.email, passwordVar: this.passwordVar, token: this.token, refresh: this.refresh, sellerId: this.sellerId, issuedAt: this.issuedAt };
    }

    static restore(saved, publicKeyPem) {
        return Object.assign(new Session(saved.email, publicKeyPem), saved);
    }

    // Returns a valid access token, logging in or renewing as the web app would.
    async accessToken() {
        if (!this.token) await this.login();
        else if (Date.now() - this.issuedAt > REFRESH_AFTER_MS) this.renew();
        return this.token;
    }
}

export function gql(token, query, variables, params = {}) {
    return http.post(`${API}/graphql`, JSON.stringify({ query, variables }), {
        ...params,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...(params.headers || {}),
        },
    });
}

// GraphQL answers 200 with an errors array on failure.
export function gqlErrors(res) {
    if (res.status !== 200) return `HTTP ${res.status}`;
    let body;
    try { body = res.json(); } catch { return 'invalid JSON'; }
    if (body.errors && body.errors.length) return body.errors.map((e) => e.message).join('; ');
    return null;
}
