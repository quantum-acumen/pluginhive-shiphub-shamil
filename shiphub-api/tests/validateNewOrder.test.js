import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fail, ok } from '../src/core/http/validation.js';
import { validateNewOrder } from '../src/modules/orders/order.validator.js';

const items = (n) => Array.from({ length: n }, (_, i) => ({ item_id: `ITEM-${i + 1}` }));
const valid = (overrides = {}) => ({
  customer: 'Acme Ltd',
  priority: 'high',
  items: [{ item_id: 'ITEM-001' }, { item_id: 'ITEM-002' }],
  ...overrides,
});

describe('validateNewOrder', () => {
  describe('happy path', () => {
    test('accepts a valid order and returns the normalized value', () => {
      assert.deepEqual(
        validateNewOrder(valid()),
        ok({ customer: 'Acme Ltd', priority: 'high', itemIds: ['ITEM-001', 'ITEM-002'] }),
      );
    });

    test('defaults priority to normal when omitted', () => {
      const input = valid();
      delete input.priority;
      assert.deepEqual(
        validateNewOrder(input),
        ok({ customer: 'Acme Ltd', priority: 'normal', itemIds: ['ITEM-001', 'ITEM-002'] }),
      );
    });

    test('trims customer name', () => {
      assert.deepEqual(
        validateNewOrder(valid({ customer: '  Acme Ltd  ' })),
        ok({ customer: 'Acme Ltd', priority: 'high', itemIds: ['ITEM-001', 'ITEM-002'] }),
      );
    });

    test('item_id matching is case-insensitive', () => {
      const result = validateNewOrder(valid({ items: [{ item_id: 'item-7' }] }));
      assert.deepEqual(
        result,
        ok({ customer: 'Acme Ltd', priority: 'high', itemIds: ['item-7'] }),
      );
    });

    // NOTE: the validator only trims for checking and duplicate detection, but
    // returns the raw ids (untrimmed). This documents that current behavior.
    test('returns item ids as given, even when they have surrounding whitespace', () => {
      const result = validateNewOrder(valid({ items: [{ item_id: ' ITEM-1 ' }] }));
      assert.deepEqual(
        result,
        ok({ customer: 'Acme Ltd', priority: 'high', itemIds: [' ITEM-1 '] }),
      );
    });
  });

  describe('body shape', () => {
    for (const [label, body] of [
      ['null', null],
      ['undefined', undefined],
      ['a string', 'order'],
      ['an array', []],
    ]) {
      test(`rejects body that is ${label}`, () => {
        assert.deepEqual(
          validateNewOrder(body),
          fail({ body: 'Request body must be an object' }),
        );
      });
    }
  });

  describe('unknown fields', () => {
    test('rejects client-supplied status', () => {
      assert.deepEqual(
        validateNewOrder(valid({ status: 'Shipped' })),
        fail({ status: 'status is not allowed' }),
      );
    });

    test('rejects id and createdAt, reporting every unknown field', () => {
      assert.deepEqual(
        validateNewOrder(valid({ id: 'x', createdAt: 'now' })),
        fail({ id: 'id is not allowed', createdAt: 'createdAt is not allowed' }),
      );
    });
  });

  describe('customer', () => {
    for (const [label, customer] of [
      ['missing', undefined],
      ['empty', ''],
      ['whitespace only', '   '],
      ['not a string', 42],
    ]) {
      test(`rejects customer that is ${label}`, () => {
        assert.deepEqual(
          validateNewOrder(valid({ customer })),
          fail({ customer: 'customer is required' }),
        );
      });
    }

    test('accepts a customer of exactly 100 characters', () => {
      const customer = 'a'.repeat(100);
      assert.deepEqual(
        validateNewOrder(valid({ customer })),
        ok({ customer, priority: 'high', itemIds: ['ITEM-001', 'ITEM-002'] }),
      );
    });

    test('rejects a customer longer than 100 characters', () => {
      assert.deepEqual(
        validateNewOrder(valid({ customer: 'a'.repeat(101) })),
        fail({ customer: 'customer must be at most 100 characters' }),
      );
    });

    test('counts the trimmed customer length, not the raw length', () => {
      const customer = `  ${'a'.repeat(100)}  `;
      assert.deepEqual(
        validateNewOrder(valid({ customer })),
        ok({ customer: 'a'.repeat(100), priority: 'high', itemIds: ['ITEM-001', 'ITEM-002'] }),
      );
    });
  });

  describe('priority', () => {
    for (const priority of ['low', 'normal', 'high']) {
      test(`accepts priority "${priority}"`, () => {
        const result = validateNewOrder(valid({ priority }));
        assert.deepEqual(
          result,
          ok({ customer: 'Acme Ltd', priority, itemIds: ['ITEM-001', 'ITEM-002'] }),
        );
      });
    }

    for (const [label, priority] of [
      ['unknown value', 'urgent'],
      ['wrong case', 'HIGH'],
      ['null', null],
      ['a number', 1],
    ]) {
      test(`rejects priority that is ${label}`, () => {
        assert.deepEqual(
          validateNewOrder(valid({ priority })),
          fail({ priority: 'Priority must be low, normal, or high' }),
        );
      });
    }
  });

  describe('items', () => {
    for (const [label, value] of [
      ['missing', undefined],
      ['not an array', 'ITEM-001'],
      ['empty', []],
    ]) {
      test(`rejects items that is ${label}`, () => {
        assert.deepEqual(
          validateNewOrder(valid({ items: value })),
          fail({ items: 'items must contain at least one item' }),
        );
      });
    }

    test('accepts exactly 50 items', () => {
      const fiftyItems = items(50);
      const result = validateNewOrder(valid({ items: fiftyItems }));
      assert.deepEqual(
        result,
        ok({
          customer: 'Acme Ltd',
          priority: 'high',
          itemIds: fiftyItems.map((i) => i.item_id),
        }),
      );
    });

    test('rejects more than 50 items', () => {
      assert.deepEqual(
        validateNewOrder(valid({ items: items(51) })),
        fail({ items: 'an order can have at most 50 items' }),
      );
    });

    for (const [label, badItems] of [
      ['missing item_id', [{}]],
      ['null entry', [null]],
      ['non-string item_id', [{ item_id: 123 }]],
      ['wrong prefix', [{ item_id: 'PROD-001' }]],
      ['no number', [{ item_id: 'ITEM-' }]],
      ['trailing characters', [{ item_id: 'ITEM-1a' }]],
      ['one bad id among good ones', [{ item_id: 'ITEM-1' }, { item_id: 'nope' }]],
    ]) {
      test(`rejects invalid item: ${label}`, () => {
        assert.deepEqual(
          validateNewOrder(valid({ items: badItems })),
          fail({ items: 'every item needs a valid item_id (e.g. ITEM-001)' }),
        );
      });
    }

    test('rejects duplicate item ids', () => {
      assert.deepEqual(
        validateNewOrder(valid({ items: [{ item_id: 'ITEM-1' }, { item_id: 'ITEM-1' }] })),
        fail({ items: 'the same item cannot be added twice' }),
      );
    });

    test('rejects duplicates that differ only by whitespace', () => {
      assert.deepEqual(
        validateNewOrder(valid({ items: [{ item_id: 'ITEM-1' }, { item_id: ' ITEM-1 ' }] })),
        fail({ items: 'the same item cannot be added twice' }),
      );
    });

    test('rejects duplicates that differ only by case', () => {
      assert.deepEqual(
        validateNewOrder(valid({ items: [{ item_id: 'ITEM-1' }, { item_id: 'item-1' }] })),
        fail({ items: 'the same item cannot be added twice' }),
      );
    });
  });

  describe('multiple errors', () => {
    test('collects errors from several fields at once', () => {
      assert.deepEqual(
        validateNewOrder({ customer: '', priority: 'urgent', items: [], status: 'Pending' }),
        fail({
          status: 'status is not allowed',
          customer: 'customer is required',
          priority: 'Priority must be low, normal, or high',
          items: 'items must contain at least one item',
        }),
      );
    });
  });
});
