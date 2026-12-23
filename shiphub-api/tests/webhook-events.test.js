// Covers the iteration-6 review: duplicates, failure handling, carrier
// webhook adapters and socket room isolation. Needs
// --experimental-test-module-mocks (set in the npm test script).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

// ---- Mocks (registered before the modules under test are imported) ----

let shipmentByReference;
let applyResult;
const syncCalls = [];

mock.module('../src/modules/shipments/shipment.repository.js', {
    namedExports: {
        findShipmentByCarrierReference: async () => shipmentByReference,
        applyCarrierWebhookEvent: async () => applyResult,
    },
});

mock.module('../src/modules/shipments/shipment-item-sync.service.js', {
    namedExports: {
        syncItemFromShipment: async (shipment, options) => { syncCalls.push(options); },
    },
});

const queue = { messages: [], deleted: [], retried: [] };
mock.module('../src/modules/shipments/tracking/tracking-result.queue.js', {
    namedExports: {
        TRACKING_RESULT_QUEUE_URL: 'https://sqs.test/000/webhooks',
        receiveTrackingResults: async ({ abortSignal }) => {
            if (queue.messages.length) return queue.messages.splice(0);
            await new Promise((resolve) => abortSignal.addEventListener('abort', resolve, { once: true }));
            return [];
        },
        acknowledgeTrackingResult: async (handle) => { queue.deleted.push(handle); },
        changeTrackingResultVisibility: async (handle) => { queue.retried.push(handle); },
    },
});

let processImpl;
const { processShipmentWebhook } = await import('../src/modules/shipments/tracking/shipment-webhook-processor.service.js');
mock.module('../src/modules/shipments/tracking/shipment-webhook-processor.service.js', {
    namedExports: { processShipmentWebhook: (payload) => processImpl(payload) },
});

const { startTrackingResultWorker } = await import('../src/modules/shipments/tracking/tracking-result.worker.js');
const { PermanentError } = await import('../src/core/errors/permanent-error.js');
const { buildTrackingMessage } = await import('../src/modules/shipments/tracking/tracking-event.contract.js');
const { normalizeCarrierWebhook } = await import('../src/modules/carriers/client/adapters/webhook-adapter.js');
const { canSubscribeToOrder, orderRoom } = await import('../src/modules/orders/order-items.socket.js');

const shipment = { id: 'ship-1', sellerId: 'seller-1', orderId: 'order-1', itemId: 'item-1', status: 'IN_TRANSIT' };

const message = () => buildTrackingMessage({
    carrierCode: 'MOCK_EXPRESS',
    correlationId: 'corr-1',
    event: {
        eventId: 'evt-1',
        reference: 'SHP-1',
        shipmentId: '3f2b7c1e-8a44-4d8e-9a55-1c2d3e4f5a6b',
        itemId: 'item-1',
        status: 'IN_TRANSIT',
        occurredAt: '2026-01-01T00:00:00.000Z',
    },
});

// ---- Duplicates: socket notify only when the event was applied ----

test('notifies only when the event was applied', async () => {
    shipmentByReference = shipment;
    syncCalls.length = 0;

    applyResult = { duplicate: false, applied: true, shipment };
    await processShipmentWebhook(message());

    applyResult = { duplicate: true, shipment };
    const duplicate = await processShipmentWebhook(message());

    applyResult = { duplicate: false, applied: false, shipment }; // out of order
    await processShipmentWebhook(message());

    assert.equal(duplicate.duplicate, true);
    assert.deepEqual(syncCalls.map((options) => options.notify), [true, false, false]);
});

// ---- Failure handling ----

test('invalid message and unknown shipment are permanent failures', async () => {
    await assert.rejects(processShipmentWebhook({ version: 99 }), PermanentError);

    shipmentByReference = null;
    await assert.rejects(processShipmentWebhook(message()), PermanentError);
});

async function runWorkerOnce(error) {
    queue.deleted.length = 0;
    queue.retried.length = 0;
    queue.messages.push({ MessageId: 'm1', ReceiptHandle: 'r1', Body: JSON.stringify(message()), Attributes: {} });
    processImpl = async () => { throw error; };

    const worker = startTrackingResultWorker({ concurrency: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await worker.stop();
}

test('worker deletes permanent failures instead of retrying', async () => {
    await runWorkerOnce(new PermanentError('Shipment reference not found'));
    assert.deepEqual(queue.deleted, ['r1']);
    assert.deepEqual(queue.retried, []);
});

test('worker deletes a message whose body is not JSON', async () => {
    queue.deleted.length = 0;
    queue.retried.length = 0;
    queue.messages.push({ MessageId: 'm2', ReceiptHandle: 'r2', Body: 'not json', Attributes: {} });
    processImpl = async () => { throw new Error('should not be called'); };

    const worker = startTrackingResultWorker({ concurrency: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await worker.stop();

    assert.deepEqual(queue.deleted, ['r2']);
    assert.deepEqual(queue.retried, []);
});

test('worker retries temporary failures', async () => {
    await runWorkerOnce(new Error('connection refused'));
    assert.deepEqual(queue.deleted, []);
    assert.deepEqual(queue.retried, ['r1']);
});

// ---- Carrier webhook adapters ----

test('Swift Post webhook normalizes to `reference`', () => {
    const event = normalizeCarrierWebhook('SWIFT_POST', {
        notification_id: 'n-1',
        timestamp: '2026-01-01T00:00:00Z',
        consignment: { consignment_number: 'SP123', reference_id: 'SHP-1', new_state: 'IN_TRANSIT' },
    });
    assert.equal(event.eventId, 'n-1');
    assert.equal(event.reference, 'SHP-1');
    assert.equal(event.trackingNumber, 'SP123');
});

test('Mock Express webhook normalizes to `reference`', () => {
    const event = normalizeCarrierWebhook('MOCK_EXPRESS', {
        event_id: 'e-1',
        occurred_at: '2026-01-01T00:00:00Z',
        data: { tracking_number: 'ME123', reference: 'SHP-1', current_status: 'IN_TRANSIT' },
    });
    assert.equal(event.eventId, 'e-1');
    assert.equal(event.reference, 'SHP-1');
});

test('adapters reject invalid payloads', () => {
    assert.throws(() => normalizeCarrierWebhook('SWIFT_POST', { consignment: {} }));
    assert.throws(() => normalizeCarrierWebhook('MOCK_EXPRESS', { data: {} }));
    assert.throws(() => normalizeCarrierWebhook('UNKNOWN', {}));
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
