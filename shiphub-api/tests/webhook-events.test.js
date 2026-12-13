// Covers the iteration-6 review: duplicates, failure handling, carrier
// webhook adapters, supported statuses and socket room isolation.
// Needs --experimental-test-module-mocks (set in the npm test script).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

// ---- Mocks (registered before the modules under test are imported) ----

let shipmentByReference;
let applyResult;
const notifyCalls = [];
const syncCalls = [];

mock.module('../repositories/shipment.repository.js', {
    namedExports: {
        findShipmentByCarrierReference: async () => shipmentByReference,
        applyCarrierWebhookEvent: async () => applyResult,
    },
});

mock.module('../repositories/order.repository.js', {
    namedExports: {
        syncOrderItemShipmentStatus: async (args) => { syncCalls.push(args); },
        findOrderById: () => ({ lean: async () => null }),
    },
});

mock.module('../services/notify-api-socket.worker.service.js', {
    namedExports: {
        notifyItemUpdated: async (args) => { notifyCalls.push(args); },
    },
});

const queue = { messages: [], deleted: [], retried: [] };
mock.module('../queues/shipment-webhook.queue.js', {
    namedExports: {
        publishShipmentWebhook: async () => ({ messageId: 'msg-1' }),
        receiveShipmentWebhooks: async ({ abortSignal }) => {
            if (queue.messages.length) return queue.messages.splice(0);
            await new Promise((resolve) => abortSignal.addEventListener('abort', resolve, { once: true }));
            return [];
        },
        acknowledgeShipmentWebhook: async (handle) => { queue.deleted.push(handle); },
        changeShipmentWebhookVisibility: async (handle) => { queue.retried.push(handle); },
    },
});

const { processShipmentWebhook, STATUS_MAP } = await import('../services/shipment-webhook-processor.service.js');
const { SUPPORTED_STATUSES } = await import('../services/carrier-webhook.service.js');
const { startShipmentWebhookWorker } = await import('../workers/shipment-webhook.worker.js');
const { PermanentError } = await import('../lib/permanent-error.js');
const { normalizeCarrierWebhook } = await import('../integrations/carriers/adapters/webhook-adapter.js');
const { canSubscribeToOrder, orderRoom } = await import('../sockets/handlers/item-handler.js');
const { ALLOWED_TRANSITIONS } = await import('../constants/shipment-status.js');

const shipment = {
    id: 'ship-1',
    sellerId: 'seller-1',
    orderId: 'order-1',
    itemId: 'item-1',
    status: 'IN_TRANSIT',
    trackingNumber: 'TRK-1',
};

const message = (overrides = {}) => ({
    version: 1,
    type: 'SHIPMENT.TRACKING_UPDATED',
    carrierCode: 'MOCK_EXPRESS',
    receivedAt: '2026-01-01T00:00:01.000Z',
    event: {
        eventId: 'evt-1',
        reference: 'SHP-1',
        status: 'IN_TRANSIT',
        occurredAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    },
});

// ---- Duplicates: socket notify only when the event was applied ----

test('notifies only when the event was applied', async () => {
    shipmentByReference = shipment;
    notifyCalls.length = 0;
    syncCalls.length = 0;

    applyResult = { duplicate: false, applied: true, shipment };
    const first = await processShipmentWebhook(message());

    applyResult = { duplicate: true, shipment };
    const duplicate = await processShipmentWebhook(message());

    applyResult = { duplicate: false, applied: false, shipment }; // out of order
    const stale = await processShipmentWebhook(message());

    assert.equal(first.notified, true);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.notified, false);
    assert.equal(stale.notified, false);
    assert.equal(notifyCalls.length, 1);
    // MongoDB is still synced every time, so a half-finished earlier run recovers.
    assert.equal(syncCalls.length, 3);
});

// ---- Failure handling ----

test('invalid message and unknown shipment are permanent failures', async () => {
    await assert.rejects(processShipmentWebhook(null), PermanentError);
    await assert.rejects(processShipmentWebhook({ ...message(), version: 99 }), PermanentError);
    await assert.rejects(processShipmentWebhook(message({ status: 'TELEPORTED' })), PermanentError);

    shipmentByReference = null;
    await assert.rejects(processShipmentWebhook(message()), PermanentError);
});

test('a database error is a temporary failure', async () => {
    shipmentByReference = shipment;
    applyResult = undefined;
    await assert.rejects(processShipmentWebhook(message()), (error) => !(error instanceof PermanentError));
});

async function runWorkerOnce(body) {
    queue.deleted.length = 0;
    queue.retried.length = 0;
    queue.messages.push({ MessageId: 'm1', ReceiptHandle: 'r1', Body: body, Attributes: {} });

    const worker = startShipmentWebhookWorker({ concurrency: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await worker.stop();
}

test('worker deletes permanent failures instead of retrying', async () => {
    shipmentByReference = null; // unknown shipment
    await runWorkerOnce(JSON.stringify(message()));
    assert.deepEqual(queue.deleted, ['r1']);
    assert.deepEqual(queue.retried, []);

    await runWorkerOnce('not json');
    assert.deepEqual(queue.deleted, ['r1']);
    assert.deepEqual(queue.retried, []);
});

test('worker retries temporary failures', async () => {
    shipmentByReference = shipment;
    applyResult = undefined; // looks like a lost row: retry
    await runWorkerOnce(JSON.stringify(message()));
    assert.deepEqual(queue.deleted, []);
    assert.deepEqual(queue.retried, ['r1']);
});

test('worker deletes the message after success', async () => {
    shipmentByReference = shipment;
    applyResult = { duplicate: false, applied: true, shipment };
    await runWorkerOnce(JSON.stringify(message()));
    assert.deepEqual(queue.deleted, ['r1']);
    assert.deepEqual(queue.retried, []);
});

// ---- Supported statuses ----

test('every status the webhook accepts can be processed', async () => {
    shipmentByReference = shipment;
    applyResult = { duplicate: false, applied: true, shipment };

    for (const status of SUPPORTED_STATUSES) {
        assert.ok(STATUS_MAP[status], `${status} has no mapping`);
        await processShipmentWebhook(message({ status }));
    }
});

test('every mapped shipment status is part of the transition table', () => {
    for (const status of new Set(Object.values(STATUS_MAP))) {
        assert.ok(status in ALLOWED_TRANSITIONS, `${status} missing from ALLOWED_TRANSITIONS`);
    }
});

// ---- Carrier webhook adapters ----

test('Swift Post webhook normalizes to `reference`', () => {
    const event = normalizeCarrierWebhook('swift_post', {
        id: 'sp-1',
        timestamp: '2026-01-01T00:00:00Z',
        shipment: { tracking_code: 'SHP-1', status: 'IN_TRANSIT' },
    });
    assert.equal(event.eventId, 'sp-1');
    assert.equal(event.reference, 'SHP-1');
    assert.equal('trackingReference' in event, false);
    assert.ok(SUPPORTED_STATUSES.has(event.status));
});

test('Mock Express webhook normalizes to `reference`', () => {
    const event = normalizeCarrierWebhook('mock_express', {
        event_id: 'e-1',
        occurred_at: '2026-01-01T00:00:00Z',
        data: { reference: 'SHP-1', current_status: 'AT_TRANSIT_HUB' },
    });
    assert.equal(event.eventId, 'e-1');
    assert.equal(event.reference, 'SHP-1');
    assert.ok(SUPPORTED_STATUSES.has(event.status));
});

test('adapters reject invalid payloads', () => {
    assert.throws(() => normalizeCarrierWebhook('swift_post', { shipment: {} }));
    assert.throws(() => normalizeCarrierWebhook('mock_express', { data: {} }));
    assert.throws(() => normalizeCarrierWebhook('unknown', {}));
});

// ---- Socket room isolation ----

test('a seller can only subscribe to orders that contain their items', () => {
    const order = { id: 'order-1', items: [{ item_id: 'i1', sellerId: 'seller-1' }] };
    assert.equal(canSubscribeToOrder(order, 'seller-1'), true);
    assert.equal(canSubscribeToOrder(order, 'seller-2'), false);
    assert.equal(canSubscribeToOrder(null, 'seller-1'), false);
    assert.equal(canSubscribeToOrder(order, null), false);
});

test('order rooms are separate per seller', () => {
    assert.notEqual(orderRoom('order-1', 'seller-1'), orderRoom('order-1', 'seller-2'));
});
