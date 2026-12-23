// shipmentTracking reads history from the Tracking Service, with a timeout
// and a fallback to the order copy (iteration-7 review, must-fix 1).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const SHIPMENT_ID = '0b9f6c1e-4a7d-4c1b-9a3e-2f5d8e7c6b10';
const orderShipment = {
    id: SHIPMENT_ID,
    status: 'IN_TRANSIT',
    trackingEvents: [
        { eventId: 'order-2', status: 'IN_TRANSIT', occurredAt: '2026-12-01T10:00:00.000Z' },
        { eventId: 'order-1', status: 'BOOKED', occurredAt: '2026-12-01T09:00:00.000Z' },
    ],
};

mock.module('../src/modules/shipments/shipment.repository.js', {
    namedExports: {
        getShipmentById: async () => ({ ...orderShipment }),
        findShipmentByIdForSeller: async () => ({ ...orderShipment }),
        updateShipmentTracking: async () => null,
    },
});
mock.module('../src/modules/shipments/shipment-item-sync.service.js', {
    namedExports: { syncItemFromShipment: async () => {} },
});

const { fetchTrackingHistory, TrackingServiceError } = await import('../src/modules/shipments/tracking/tracking-service.client.js');
const { getShipmentTracking, HISTORY_SOURCE } = await import('../src/modules/shipments/tracking/carrier-tracking.service.js');

function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('client sends the internal key and maps snake_case rows', async () => {
    let seen;
    const fetchImpl = async (url, init) => {
        seen = { url, init };
        return jsonResponse(200, {
            success: true,
            data: {
                current_status: 'IN_TRANSIT',
                events: [{ event_id: 'e1', status: 'IN_TRANSIT', occurred_at: '2026-12-01T10:00:00.000Z', location: 'Kochi' }],
            },
        });
    };

    const history = await fetchTrackingHistory(SHIPMENT_ID, { fetchImpl, url: 'http://tracking:3001', internalKey: 'k' });

    assert.equal(seen.url, `http://tracking:3001/internal/v1/shipments/${SHIPMENT_ID}/tracking`);
    assert.equal(seen.init.headers['x-internal-key'], 'k');
    assert.ok(seen.init.signal instanceof AbortSignal);
    assert.deepEqual(history.events, [
        { eventId: 'e1', status: 'IN_TRANSIT', description: null, location: 'Kochi', occurredAt: '2026-12-01T10:00:00.000Z' },
    ]);
});

test('client returns null on 404 and throws on 5xx', async () => {
    assert.equal(await fetchTrackingHistory(SHIPMENT_ID, { fetchImpl: async () => jsonResponse(404, {}) }), null);
    await assert.rejects(
        fetchTrackingHistory(SHIPMENT_ID, { fetchImpl: async () => jsonResponse(503, {}) }),
        TrackingServiceError,
    );
});

test('client gives up after the timeout', async () => {
    // AbortSignal.timeout's timer is unref'd; keep the loop alive meanwhile.
    const keepAlive = setTimeout(() => {}, 5000);
    const hang = (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const started = Date.now();
    await assert.rejects(
        fetchTrackingHistory(SHIPMENT_ID, { fetchImpl: hang, timeoutMs: 100 }),
        /timed out after 100ms/,
    );
    assert.ok(Date.now() - started < 1000);
    clearTimeout(keepAlive);
});

test('history comes from the Tracking Service when it answers', async () => {
    const result = await getShipmentTracking({ shipmentId: SHIPMENT_ID }, {
        fetchHistory: async () => ({
            events: [{ eventId: 't1', status: 'IN_TRANSIT', occurredAt: '2026-12-01T10:00:00.000Z' }],
        }),
    });

    assert.equal(result.historySource, HISTORY_SOURCE.TRACKING_SERVICE);
    assert.deepEqual(result.trackingEvents.map((e) => e.eventId), ['t1']);
    assert.equal(result.status, 'IN_TRANSIT');
});

test('falls back to the order copy, oldest first, when the Tracking Service fails', async () => {
    const result = await getShipmentTracking({ shipmentId: SHIPMENT_ID }, {
        fetchHistory: async () => { throw new TrackingServiceError('Tracking Service timed out after 1500ms'); },
    });

    assert.equal(result.historySource, HISTORY_SOURCE.ORDER_FALLBACK);
    assert.deepEqual(result.trackingEvents.map((e) => e.eventId), ['order-1', 'order-2']);
});

test('falls back when the Tracking Service has no record yet', async () => {
    const result = await getShipmentTracking({ shipmentId: SHIPMENT_ID }, { fetchHistory: async () => null });
    assert.equal(result.historySource, HISTORY_SOURCE.ORDER_FALLBACK);
});
