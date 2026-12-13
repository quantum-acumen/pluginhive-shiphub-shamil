import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/test-env.js';

const { validateTrackingEventV1 } = await import('../../src/contracts/tracking-event.v1.js');

const SID = '3f2b7c1e-8a44-4d8e-9a55-1c2d3e4f5a6b';

// A message exactly as shiphub-api publishes it (contract v1).
const message = (overrides = {}) => ({
    version: 1,
    type: 'SHIPMENT.TRACKING_UPDATED',
    carrierCode: 'mock_express',
    correlationId: 'corr-12345678',
    event: {
        eventId: 'evt-1',
        reference: 'SHP-1',
        shipmentId: SID,
        itemId: '7',
        trackingNumber: 'TRK1',
        status: 'in_transit',
        occurredAt: '2026-12-13T08:00:00.000Z',
        description: 'Left hub',
        location: 'Kochi',
        ...overrides.event,
    },
    ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k !== 'event')),
});

test('accepts a valid v1 event and normalizes it', () => {
    const result = validateTrackingEventV1(message());

    assert.equal(result.eventId, 'evt-1');
    assert.equal(result.correlationId, 'corr-12345678');
    assert.equal(result.carrierCode, 'MOCK_EXPRESS');
    assert.equal(result.data.shipmentId, SID);
    assert.equal(result.data.itemId, '7');
    assert.equal(result.data.status, 'IN_TRANSIT');
    assert.equal(result.data.carrierStatus, 'IN_TRANSIT');
});

test('keeps carrier statuses unchanged, including LABEL_CREATED and BOOKED', () => {
    for (const status of ['LABEL_CREATED', 'BOOKED', 'AT_TRANSIT_HUB', 'DELIVERY_ATTEMPT_FAILED']) {
        assert.equal(validateTrackingEventV1(message({ event: { status } })).data.status, status);
    }
});

test('rejects unknown version, type and status', () => {
    assert.throws(() => validateTrackingEventV1(message({ version: 2 })), /Unsupported tracking event contract/);
    assert.throws(() => validateTrackingEventV1(message({ type: 'other' })), /Unsupported/);
    assert.throws(() => validateTrackingEventV1(message({ event: { status: 'TELEPORTED' } })), /Unsupported tracking status/);
});

test('rejects missing identifiers and bad timestamps', () => {
    assert.throws(() => validateTrackingEventV1(message({ event: { shipmentId: '' } })), /shipmentId/);
    assert.throws(() => validateTrackingEventV1(message({ event: { eventId: undefined } })), /eventId/);
    assert.throws(() => validateTrackingEventV1(message({ event: { occurredAt: 'yesterday' } })), /occurredAt/);
    assert.throws(() => validateTrackingEventV1(null), /Unsupported/);
});

test('rejects a shipmentId that is not a UUID', () => {
    assert.throws(() => validateTrackingEventV1(message({ event: { shipmentId: '42' } })), /UUID/);
});

test('missing correlationId is tolerated (null)', () => {
    assert.equal(validateTrackingEventV1(message({ correlationId: undefined })).correlationId, null);
});
