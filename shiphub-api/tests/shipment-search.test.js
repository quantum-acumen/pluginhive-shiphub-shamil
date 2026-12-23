import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const {
    buildShipmentSearch, toSearchDoc, toMutableFields, upsertBody,
} = await import('../src/modules/shipments/search/shipment-search.service.js');

const shipment = {
    id: '3f2b7c1e-8a44-4d8e-9a55-1c2d3e4f5a6b',
    shipmentReference: 'SHIP-1',
    orderId: 'ORD-7',
    itemId: 'ITEM-2',
    sellerId: 12,
    carrierCode: 'SWIFT_POST',
    trackingNumber: 'SP79',
    status: 'IN_TRANSIT',
    carrierStatus: 'IN_TRANSIT',
    customer: 'Ravi Kumar',
    itemName: 'Steel Bottle',
    createdAt: new Date('2026-12-10T08:00:00.000Z'),
    updatedAt: new Date('2026-12-11T09:30:00.000Z'),
};

describe('shipment search documents', () => {
    test('a new shipment document carries the customer and item name stored on it', () => {
        const doc = toSearchDoc(shipment);
        assert.equal(doc.customer, 'Ravi Kumar');
        assert.equal(doc.itemName, 'Steel Bottle');
        assert.equal(doc.sellerId, '12');
        assert.equal(doc.updatedAt, '2026-12-11T09:30:00.000Z');
    });

    test('later writes never touch customer or item name', () => {
        const fields = toMutableFields(shipment);
        assert.ok(!('customer' in fields));
        assert.ok(!('itemName' in fields));
        assert.deepEqual(Object.keys(fields).sort(), ['carrier', 'carrierStatus', 'status', 'trackingNumber', 'updatedAt']);
    });

    test('upsert body creates the doc when missing and runs the newest-wins guard', () => {
        const body = upsertBody(toSearchDoc(shipment));
        assert.equal(body.scripted_upsert, true);
        assert.deepEqual(body.upsert, {});
        assert.match(body.script.source, /ctx\.op = 'none'/);
        assert.equal(body.script.params.doc.customer, 'Ravi Kumar');
    });
});

describe('buildShipmentSearch', () => {
    const base = { sellerId: 12, page: 2, limit: 10 };

    test('always scopes to the seller and pages newest first', () => {
        const q = buildShipmentSearch(base);
        assert.deepEqual(q.query.bool.filter, [{ term: { sellerId: '12' } }]);
        assert.equal(q.from, 10);
        assert.equal(q.size, 10);
        assert.deepEqual(q.sort[0], { createdAt: { order: 'desc' } });
    });

    test('customer and product become filters on the copied names', () => {
        const { filter } = buildShipmentSearch({ ...base, customer: 'ravi', product: 'bottle' }).query.bool;
        const fields = filter.slice(1).map((f) => Object.keys(f.bool.should[0].match)[0]);
        assert.deepEqual(fields, ['customer', 'itemName']);
        assert.deepEqual(filter[1].bool.should[1], { match_phrase_prefix: { customer: { query: 'ravi' } } });
    });

    test('free-text search escapes wildcard characters', () => {
        const { must } = buildShipmentSearch({ ...base, search: 'SP*7?' }).query.bool;
        assert.equal(must[0].bool.should[1].wildcard.trackingNumber.value, '*SP\\*7\\?*');
    });
});
