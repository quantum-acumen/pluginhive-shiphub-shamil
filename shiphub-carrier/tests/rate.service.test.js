
import test from "node:test";
import assert from "node:assert/strict";

import {
    calculateCarrierRates,
    RateError
} from "../src/core/rates/rate.service.js";


test("Mock Express returns STANDARD and EXPRESS rates", () => {
    const rates = calculateCarrierRates({
        carrierCode: "MOCK_EXPRESS",
        fromPincode: "682001",
        toPincode: "673001",
        weightGrams: 1000
    });

    assert.equal(rates.length, 2);

    assert.deepEqual(
        rates.map((rate) => rate.serviceCode),
        ["STANDARD", "EXPRESS"]
    );
});


test("Swift Post returns ECONOMY and PRIORITY rates", () => {
    const rates = calculateCarrierRates({
        carrierCode: "SWIFT_POST",
        fromPincode: "682001",
        toPincode: "560001",
        weightGrams: 1000
    });

    assert.deepEqual(
        rates.map((rate) => rate.serviceCode),
        ["ECONOMY", "PRIORITY"]
    );
});


test("invalid pincode is rejected", () => {
    assert.throws(
        () => calculateCarrierRates({
            carrierCode: "MOCK_EXPRESS",
            fromPincode: "000000",
            toPincode: "673001",
            weightGrams: 1000
        }),
        RateError
    );
});


test("weight above 30 kg is rejected", () => {
    assert.throws(
        () => calculateCarrierRates({
            carrierCode: "MOCK_EXPRESS",
            fromPincode: "682001",
            toPincode: "673001",
            weightGrams: 31000
        }),
        (error) => {
            assert.equal(
                error.code,
                "WEIGHT_LIMIT_EXCEEDED"
            );

            return true;
        }
    );
});


test("invalid weight is rejected", () => {
    assert.throws(
        () => calculateCarrierRates({
            carrierCode: "MOCK_EXPRESS",
            fromPincode: "682001",
            toPincode: "673001",
            weightGrams: 0
        }),
        RateError
    );
});


test("express costs more than standard for same route", () => {
    const rates = calculateCarrierRates({
        carrierCode: "MOCK_EXPRESS",
        fromPincode: "682001",
        toPincode: "673001",
        weightGrams: 1000
    });

    assert.ok(
        rates[1].amount > rates[0].amount
    );
});
