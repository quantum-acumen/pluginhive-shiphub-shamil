import test from 'node:test';
import assert from 'node:assert/strict';
import { paginateArrayItems, buildPaginatedResponse } from '../src/core/http/pagination.js';
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

// ---------- paginateArrayItems ----------

test('paginateArrayItems defaults to page 1 with a limit of 20', () => {
  const result = paginateArrayItems(range(45));
  assert.equal(result.page, 1);
  assert.equal(result.limit, 20);
  assert.deepEqual(result.data, range(20));
});

test('paginateArrayItems returns the slice for the requested page', () => {
  const result = paginateArrayItems(range(25), 2, 10);
  assert.deepEqual(result, {
    data: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    page: 2,
    limit: 10,
    total: 25,
    totalPages: 3,
  });
});

test('paginateArrayItems returns a partial last page', () => {
  const result = paginateArrayItems(range(25), 3, 10);
  assert.deepEqual(result.data, [21, 22, 23, 24, 25]);
});

test('paginateArrayItems does not add an extra page when total is an exact multiple', () => {
  const result = paginateArrayItems(range(40), 2, 20);
  assert.equal(result.totalPages, 2);
  assert.deepEqual(result.data, range(40).slice(20));
});

test('paginateArrayItems returns empty data for a page past the end', () => {
  const result = paginateArrayItems(range(5), 3, 10);
  assert.deepEqual(result, { data: [], page: 3, limit: 10, total: 5, totalPages: 1 });
});

test('paginateArrayItems keeps one page for an empty array', () => {
  assert.deepEqual(paginateArrayItems([], 1, 20), {
    data: [], page: 1, limit: 20, total: 0, totalPages: 1,
  });
});

test('paginateArrayItems does not modify the original array', () => {
  const items = Object.freeze(range(10)); // mutation would throw
  const result = paginateArrayItems(items, 1, 5);
  assert.deepEqual(items, range(10));
  assert.notEqual(result.data, items);
});

// ---------- buildPaginatedResponse ----------

test('buildPaginatedResponse wraps data and pageInfo', () => {
  assert.deepEqual(
    buildPaginatedResponse({ data: ['a', 'b'], total: 42, page: 2, limit: 20 }),
    {
      data: ['a', 'b'],
      pageInfo: { page: 2, total: 42, totalPages: 3, limit: 20 },
    },
  );
});

test('buildPaginatedResponse rounds totalPages up', () => {
  const { pageInfo } = buildPaginatedResponse({ data: [], total: 21, page: 1, limit: 20 });
  assert.equal(pageInfo.totalPages, 2);
});

test('buildPaginatedResponse does not add an extra page for exact multiples', () => {
  const { pageInfo } = buildPaginatedResponse({ data: [], total: 40, page: 1, limit: 20 });
  assert.equal(pageInfo.totalPages, 2);
});

test('buildPaginatedResponse passes the data array through untouched', () => {
  const data = [{ id: 1 }];
  assert.equal(buildPaginatedResponse({ data, total: 1, page: 1, limit: 20 }).data, data);
});

// paginateArrayItems returns totalPages: 1 for an empty collection, but this
// returns 0. Marked todo so it reports without failing the run; remove the flag
// once you decide on the behavior (probably Math.max(1, ...)).
test('buildPaginatedResponse keeps one page for an empty collection', { todo: true }, () => {
  const { pageInfo } = buildPaginatedResponse({ data: [], total: 0, page: 1, limit: 20 });
  assert.equal(pageInfo.totalPages, 1);
});