// Logout must delete the refresh cookie: same name and Path as when it was set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setRefreshCookie, clearRefreshCookie, REFRESH_COOKIE_PATH } from '../src/core/http/cookie.js';

function captured(fn) {
    const headers = [];
    fn({ append: (name, value) => headers.push([name, value]) });
    return headers[0][1];
}
const pathOf = (cookie) => cookie.split('; ').find((part) => part.startsWith('Path='));

test('clearing the refresh cookie uses the same Path it was set with', () => {
    const set = captured((res) => setRefreshCookie(res, 'token', 3600, { secure: true }));
    const cleared = captured((res) => clearRefreshCookie(res, { secure: true }));
    assert.equal(pathOf(set), `Path=${REFRESH_COOKIE_PATH}`);
    assert.equal(pathOf(cleared), pathOf(set));
    assert.match(cleared, /Max-Age=0/);
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
});
