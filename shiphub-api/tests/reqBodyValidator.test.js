
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReqBody } from '../src/core/http/req-body.validator.js';

describe('validateReqBody', () => {
    // --------------------------------------------------
    // Happy path
    // --------------------------------------------------

    describe('happy path', () => {
        test('returns true for a valid plain object body with no options', () => {
            const body = {
                name: 'Alice',
                age: 30,
                tags: ['admin'],
            };

            assert.equal(validateReqBody(body), true);
        });

        test('passes when required fields, schema types, and nested data are valid', () => {
            const body = {
                name: 'Alice',
                age: 30,
                tags: ['user', 'editor'],
                meta: { active: true },
                verified: false,
            };

            const options = {
                required: ['name', 'age'],
                schema: {
                    name: 'string',
                    age: 'number',
                    tags: 'array',
                    meta: 'object',
                    verified: 'boolean',
                },
            };

            assert.equal(validateReqBody(body, options), true);
        });

        test('skips schema type validation when optional fields are undefined or null', () => {
            const body = {
                name: 'Alice',
                age: undefined,
                tags: null,
            };

            const options = {
                schema: {
                    name: 'string',
                    age: 'number',
                    tags: 'array',
                },
            };

            assert.equal(validateReqBody(body, options), true);
        });

        test('accepts empty arrays and empty objects for their respective types', () => {
            const body = {
                tags: [],
                meta: {},
            };

            assert.equal(
                validateReqBody(body, {
                    schema: {
                        tags: 'array',
                        meta: 'object',
                    },
                }),
                true,
            );
        });

        test('accepts legitimate HTML-like text and MongoDB operator strings', () => {
            const body = {
                note: 'Box size < 10 > 5',
                address: 'Apartment <A> Building',
                description: '<b>Important information</b>',
                query: '$ne $gt $lt $regex $where',
            };

            assert.equal(validateReqBody(body), true);
        });

        test('accepts nested text containing HTML-like characters and MongoDB operators', () => {
            const body = {
                profile: {
                    notes: [
                        'Box size < 10 > 5',
                        '<div>Some description</div>',
                        '$ne is just text here',
                    ],
                },
            };

            assert.equal(validateReqBody(body), true);
        });
    });

    // --------------------------------------------------
    // Body shape
    // --------------------------------------------------

    describe('body shape', () => {
        for (const [label, body] of [
            ['undefined', undefined],
            ['null', null],
            ['string', 'hello'],
            ['number', 42],
            ['boolean', true],
            ['array', [1, 2, 3]],
        ]) {
            test(`rejects ${label} body`, () => {
                assert.throws(
                    () => validateReqBody(body),
                    {
                        message: 'Request body must be a valid JSON object',
                    },
                );
            });
        }
    });

    // --------------------------------------------------
    // Required fields
    // --------------------------------------------------

    describe('required fields', () => {
        for (const [label, value] of [
            ['missing', undefined],
            ['null', null],
            ['empty string', ''],
            ['whitespace-only string', '   '],
        ]) {
            test(`rejects required field that is ${label}`, () => {
                const body = { email: value };

                assert.throws(
                    () => validateReqBody(body, {
                        required: ['email'],
                    }),
                    {
                        message: 'email is required',
                    },
                );
            });
        }

        test('allows falsy values like 0 and false for required fields', () => {
            const body = {
                count: 0,
                active: false,
            };

            assert.equal(
                validateReqBody(body, {
                    required: ['count', 'active'],
                }),
                true,
            );
        });

        test('accepts a valid non-empty required string', () => {
            const body = { email: 'alice@example.com' };

            assert.equal(
                validateReqBody(body, {
                    required: ['email'],
                }),
                true,
            );
        });

        test('validates multiple required fields', () => {
            const body = {
                name: 'Alice',
                email: null,
            };

            assert.throws(
                () => validateReqBody(body, {
                    required: ['name', 'email'],
                }),
                {
                    message: 'email is required',
                },
            );
        });
    });

    // --------------------------------------------------
    // Schema type validation
    // --------------------------------------------------

    describe('schema type validation', () => {
        test('rejects non-array when array is expected', () => {
            assert.throws(
                () => validateReqBody(
                    { tags: 'not-an-array' },
                    { schema: { tags: 'array' } },
                ),
                {
                    message: 'tags must be an array',
                },
            );
        });

        for (const [label, badNumber] of [
            ['string', '42'],
            ['NaN', NaN],
            ['boolean', true],
            ['infinity', Infinity],
        ]) {
            test(`rejects ${label} when number is expected`, () => {
                assert.throws(
                    () => validateReqBody(
                        { age: badNumber },
                        { schema: { age: 'number' } },
                    ),
                    {
                        message: 'age must be a valid number',
                    },
                );
            });
        }

        test('skips null when number is expected', () => {
            assert.equal(
                validateReqBody(
                    { age: null },
                    { schema: { age: 'number' } },
                ),
                true,
            );
        });

        test('rejects non-string when string is expected', () => {
            assert.throws(
                () => validateReqBody(
                    { name: 123 },
                    { schema: { name: 'string' } },
                ),
                {
                    message: 'name must be a string',
                },
            );
        });

        for (const [label, badObject] of [
            ['array', []],
            ['string', 'obj'],
            ['number', 42],
            ['boolean', false],
        ]) {
            test(`rejects ${label} when object is expected`, () => {
                assert.throws(
                    () => validateReqBody(
                        { meta: badObject },
                        { schema: { meta: 'object' } },
                    ),
                    {
                        message: 'meta must be an object',
                    },
                );
            });
        }

        test('rejects non-boolean when boolean is expected', () => {
            assert.throws(
                () => validateReqBody(
                    { active: 'true' },
                    { schema: { active: 'boolean' } },
                ),
                {
                    message: 'active must be a boolean',
                },
            );
        });

        test('accepts boolean values when boolean is expected', () => {
            assert.equal(
                validateReqBody(
                    { active: true, verified: false },
                    {
                        schema: {
                            active: 'boolean',
                            verified: 'boolean',
                        },
                    },
                ),
                true,
            );
        });

        test('rejects unsupported schema types', () => {
            assert.throws(
                () => validateReqBody(
                    { value: 'anything' },
                    { schema: { value: 'date' } },
                ),
                {
                    message: 'Unsupported validation type: date',
                },
            );
        });
    });

    // --------------------------------------------------
    // Security: dangerous object keys
    // --------------------------------------------------

    describe('security & dangerous keys', () => {
        for (const key of ['constructor', 'prototype']) {
            test(`blocks dangerous prototype pollution key "${key}"`, () => {
                const body = {
                    [key]: {
                        polluted: true,
                    },
                };

                assert.throws(
                    () => validateReqBody(body),
                    {
                        message: `Invalid field key: ${key}`,
                    },
                );
            });
        }

        test('blocks __proto__ when defined as an own enumerable property', () => {
            const malicious = JSON.parse(
                '{"__proto__": {"admin": true}}',
            );

            assert.throws(
                () => validateReqBody(malicious),
                {
                    message: 'Invalid field key: __proto__',
                },
            );
        });

        test('blocks dangerous keys in deeply nested objects', () => {
            const body = {
                profile: {
                    settings: {
                        constructor: {
                            polluted: true,
                        },
                    },
                },
            };

            assert.throws(
                () => validateReqBody(body),
                {
                    message: 'Invalid field key: constructor',
                },
            );
        });

        test('blocks dangerous keys inside arrays', () => {
            const malicious = JSON.parse(
                '{"items": [{"prototype": {"admin": true}}]}',
            );

            assert.throws(
                () => validateReqBody(malicious),
                {
                    message: 'Invalid field key: prototype',
                },
            );
        });

        test('allows normal object keys containing dangerous-looking words', () => {
            const body = {
                constructorName: 'Alice',
                prototypeVersion: '1.0',
                description: 'Normal text',
            };

            assert.equal(validateReqBody(body), true);
        });
    });

    // --------------------------------------------------
    // Error metadata
    // --------------------------------------------------

    describe('error metadata', () => {
        test('returns BAD_USER_INPUT with HTTP 400 for validation errors', () => {
            assert.throws(
                () => validateReqBody(null),
                (error) => {
                    assert.equal(error.extensions.code, 'BAD_USER_INPUT');
                    assert.equal(error.extensions.http.status, 400);
                    return true;
                },
            );
        });
    });
});
