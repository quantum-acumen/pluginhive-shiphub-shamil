import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const { createContext } = await import('../src/graphql/context.js');
const { getCurrentUser } = await import('../src/modules/auth/auth.controller.js');

function fakeRes() {
    return {
        statusCode: null,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
}

test('GraphQL context without a token has a null user instead of throwing', () => {
    const ctx = createContext({ raw: { user: null } });
    assert.equal(ctx.user, null);
    assert.ok(ctx.loaders.seller);
    assert.ok(ctx.loaders.shipmentByItem);
});

test('/auth/me returns null, not 0, for fields the user does not have', async () => {
    const res = fakeRes();
    await getCurrentUser(
        { user: { userId: 7, email: 'admin@example.test', role: 'ADMIN', sellerId: null, adminId: 3 } },
        res,
        (error) => assert.fail(error),
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.user, {
        userId: 7,
        email: 'admin@example.test',
        role: 'ADMIN',
        sellerId: null,
        sellerName: null,
        adminId: 3,
    });
});

test('/auth/me without a user is a 401', async () => {
    let error;
    await getCurrentUser({ user: null }, fakeRes(), (e) => { error = e; });
    assert.equal(error.status ?? error.statusCode, 401);
});
