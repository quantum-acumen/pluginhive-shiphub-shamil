import { test } from "node:test";
import assert from "node:assert/strict";

import { failureInjection } from "../src/middlewares/failure-injection.js";

function run(middleware, path) {
    const res = {
        statusCode: 200,
        headers: {},
        body: null,
        set(name, value) { this.headers[name] = value; return this; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
    let passed = false;
    middleware({ path }, res, () => { passed = true; });
    return { res, passed };
}

test("rate 0 never fails a request", () => {
    const { res, passed } = run(failureInjection({ rate: 0, random: () => 0 }), "/mock-express/rates");
    assert.equal(passed, true);
    assert.equal(res.statusCode, 200);
});

test("a hit returns 503 with Retry-After", () => {
    const { res, passed } = run(failureInjection({ rate: 0.5, random: () => 0.1 }), "/mock-express/rates");
    assert.equal(passed, false);
    assert.equal(res.statusCode, 503);
    assert.equal(res.headers["Retry-After"], "1");
    assert.equal(res.body.error.code, "INJECTED_FAILURE");
});

test("a miss passes the request through", () => {
    const { passed } = run(failureInjection({ rate: 0.5, random: () => 0.9 }), "/mock-express/rates");
    assert.equal(passed, true);
});

test("/health is never failed", () => {
    const { passed } = run(failureInjection({ rate: 1, random: () => 0 }), "/health");
    assert.equal(passed, true);
});
