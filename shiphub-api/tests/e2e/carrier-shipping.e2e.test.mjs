
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
    loginSeller,
    graphql,
    getApiUrl,
} from './helpers/api-client.mjs';

const BASE_URL = getApiUrl();

const ITEM_ID = process.env.E2E_ITEM_ID;

const FORBIDEN_ITEM_ID = process.env.E2E_FORBIDDEN_ITEM_ID;

const CARRIER_CODE = process.env.E2E_CARRIER_CODE ?? 'MOCK_EXPRESS';

// Same GraphQL query used by your frontend.
const SHIPPING_RATES = `
    mutation GetShippingRates($input: ShippingRateInput!) {
        getShippingRates(input: $input) {
            itemId
            totalQuotes
            successfulCarriers
            failedCarriers
            completedAt
            results {
                carrier
                status
                responseTimeMs
                rates {
                    quoteId
                    carrier
                    carrierName
                    service
                    serviceName
                    pricePaise
                    currency
                    minDays
                    maxDays
                    expiresAt
                }
            }
        }
    }
`;

// Same GraphQL mutation used by your frontend.
const PURCHASE_LABEL = `
    mutation PurchaseShippingLabel($input: PurchaseShippingLabelInput!) {
        purchaseShippingLabel(input: $input) {
            id
            shipmentId
            itemId
            carrierName
            trackingNumber
            labelUrl
            service
            pricePaise
            currency
            status
        }
    }
`;

    before(async () => {
        assert.ok(ITEM_ID, 'E2E_ITEM_ID is required');

        assert.ok(
            process.env.E2E_SELLER_EMAIL,
            'E2E_SELLER_EMAIL is required'
        );

        assert.ok(
            process.env.E2E_SELLER_PASSWORD,
            'E2E_SELLER_PASSWORD is required'
        );

        // Liveness only: the stack is up. Readiness (/health) also needs real
        // SQS, which the CI stack does not have.
        const health = await fetch(`${BASE_URL}/health/live`);

        assert.equal(health.status, 200, 'ShipHub API is not running');

        await loginSeller();
    });

    test('seller can search shipping rates and purchase a label', async () => {
        // 1. Search carrier rates.
        const rateData = await graphql(SHIPPING_RATES, {
            input: {
                itemId: ITEM_ID,
            },
        });

        const rateSearch = rateData.getShippingRates;

        // Print actual response when debugging.
        console.dir(rateSearch, { depth: null });

        assert.ok(rateSearch, 'Shipping rate search returned null');

        assert.equal(rateSearch.itemId, ITEM_ID);

        assert.ok(
            Array.isArray(rateSearch.results),
            'Carrier results must be an array'
        );

        // 2. Collect rates from successful carriers.
        const allRates = rateSearch.results.flatMap(
            (result) => result.rates ?? []
        );

        assert.ok(
            rateSearch.totalQuotes > 0,
            `No quotes returned. Carrier results: ${JSON.stringify(
                rateSearch.results,
                null,
                2
            )}`
        );

        assert.ok(
            allRates.length > 0,
            'No individual carrier rates were returned'
        );

        // 3. Select the requested carrier.
        const carrierResult = rateSearch.results.find(
            (result) => result.carrier === CARRIER_CODE
        );

        assert.ok(
            carrierResult,
            `Carrier ${CARRIER_CODE} was not returned`
        );

        assert.equal(
            carrierResult.status,
            'SUCCESS',
            `Carrier failed: ${JSON.stringify(carrierResult)}`
        );

        assert.ok(
            carrierResult.rates.length > 0,
            `No rates available from ${CARRIER_CODE}`
        );

        const selectedRate = carrierResult.rates[0];

        assert.ok(selectedRate.quoteId);
        assert.ok(selectedRate.carrier);
        assert.ok(selectedRate.carrierName);

        console.log('Selected rate:', selectedRate);

        // 4. Purchase shipping label.
        const idempotencyKey = `e2e-${randomUUID()}`;

        const purchaseData = await graphql(PURCHASE_LABEL, {
            input: {
                quoteId: selectedRate.quoteId,
                idempotencyKey,
            },
        });

        const label = purchaseData.purchaseShippingLabel;

        // 5. Verify returned label.
        assert.ok(label, 'Shipping label response is null');

        assert.ok(label.id, 'Missing shipment database ID');
        assert.ok(label.shipmentId, 'Missing shipment reference');
        assert.ok(label.trackingNumber, 'Missing tracking number');

        assert.equal(label.itemId, ITEM_ID);

        assert.equal(
            label.carrierName,
            selectedRate.carrierName
        );

        assert.equal(
            label.service,
            selectedRate.service
        );

        assert.equal(
            label.pricePaise,
            selectedRate.pricePaise
        );

        assert.ok(label.status, 'Missing shipment status');

        console.log('\nShipping label purchased successfully:');

        console.table({
            shipmentId: label.shipmentId,
            trackingNumber: label.trackingNumber,
            carrier: label.carrierName,
            service: label.service,
            pricePaise: label.pricePaise,
            status: label.status,
        });
    });

    

test('seller cannot access another seller item when requesting shipping rates', async () => {
    assert.ok(
        FORBIDEN_ITEM_ID,
        'E2E_FORBIDDEN_ITEM_ID is required'
    );

    const { accessToken } = await loginSeller();

    const response = await fetch(`${BASE_URL}/graphql`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
            query: SHIPPING_RATES,
            variables: {
                input: {
                    itemId: FORBIDEN_ITEM_ID,
                },
            },
        }),
    });

    const body = await response.json();

    // Log actual response for debugging.
    console.log('\n--- Forbidden Item Response ---');
    console.log('HTTP Status:', response.status);
    console.dir(body, { depth: null, colors: true });
    console.log('--------------------------------\n');

    // GraphQL may return HTTP 200 even when the operation fails.
    assert.equal(
        response.status,
        200,
        `Unexpected HTTP status: ${response.status}`
    );

    // Verify that GraphQL returned an error.
    assert.ok(
        Array.isArray(body.errors) && body.errors.length > 0,
        `Expected GraphQL errors, got: ${JSON.stringify(body)}`
    );

    // Verify the exact authorization error message.
    assert.equal(
        body.errors[0].message,
        'Item not found or does not belong to this seller',
        'Expected unauthorized item access to be rejected'
    );

    // Verify no data was returned.
    assert.equal(
        body.data,
        null,
        'Expected null data for unauthorized item access'
    );
});



