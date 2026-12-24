// Auth rate limit (Day 43): successful logins and token renewals are not
// counted, failed attempts are, so normal use behind one IP is never locked
// out and password guessing still is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { authLimiter } from '../src/core/security/rate-limit.js';

async function withAuthApp(run) {
    const app = express();
    app.use('/auth', authLimiter);
    app.post('/auth/refresh', (req, res) => res.json({ ok: true }));
    app.post('/auth/login', (req, res) => res.status(401).json({ error: 'Invalid credentials' }));
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        await run((path) => fetch(`${base}${path}`, { method: 'POST' }).then((r) => r.status));
    } finally {
        server.close();
    }
}

test('successful auth requests are never counted: 50 renewals from one IP all pass', async () => {
    await withAuthApp(async (post) => {
        for (let i = 0; i < 50; i++) assert.equal(await post('/auth/refresh'), 200, `request ${i + 1}`);
    });
});

test('failed attempts are counted: the 21st failure in 15 minutes is refused with 429', async () => {
    await withAuthApp(async (post) => {
        for (let i = 0; i < 20; i++) assert.equal(await post('/auth/login'), 401, `attempt ${i + 1}`);
        assert.equal(await post('/auth/login'), 429);
        // Locked out means locked out, even for a request that would succeed.
        assert.equal(await post('/auth/refresh'), 429);
    });
});
