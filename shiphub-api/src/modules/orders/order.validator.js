
import { fail, ok } from "../../core/http/validation.js";

const ALLOWED_ORDER_FIELDS = new Set(['customer', 'priority', 'items']);
const ALLOWED_PRIORITIES = new Set(['low', 'normal', 'high']);
const MAX_ITEMS_PER_ORDER = 50;
const MAX_CUSTOMER_LENGTH = 100;

/**
 * Business-rule validation. GraphQL already checks types; this checks content
 * (and protects any non-GraphQL caller). Same return shape as the old validator.
 * Status is never accepted from the client: new orders always start as Pending.
 */
export function validateNewOrder(input) {
    const errors = {};

    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return fail({ body: 'Request body must be an object' });
    }

    // Reject unknown fields.
    for (const field of Object.keys(input)) {
        if (!ALLOWED_ORDER_FIELDS.has(field)) {
            errors[field] = `${field} is not allowed`;
        }
    }

    // Customer.
    const customer = typeof input.customer === 'string'
        ? input.customer.trim()
        : '';

    if (!customer) {
        errors.customer = 'customer is required';
    } else if (customer.length > MAX_CUSTOMER_LENGTH) {
        errors.customer = `customer must be at most ${MAX_CUSTOMER_LENGTH} characters`;
    }

    // Priority.
    if (input.priority !== undefined && !ALLOWED_PRIORITIES.has(input.priority)) {
        errors.priority = 'Priority must be low, normal, or high';
    }

    // Items: [{ item_id }]
    let itemIds = [];

    if (!Array.isArray(input.items) || input.items.length === 0) {
        errors.items = 'items must contain at least one item';
    } else if (input.items.length > MAX_ITEMS_PER_ORDER) {
        errors.items = `an order can have at most ${MAX_ITEMS_PER_ORDER} items`;
    } else {
        itemIds = input.items.map((item) => item?.item_id);

        const ITEM_ID_REGEX = /^ITEM-\d+$/i;

        if (!itemIds.every(
            (id) => typeof id === 'string' && ITEM_ID_REGEX.test(id.trim())
        )) {
            errors.items = 'every item needs a valid item_id (e.g. ITEM-001)';
        } else {
            const normalizedIds = itemIds.map(
                (id) => id.trim().toLowerCase()
            );

            if (new Set(normalizedIds).size !== normalizedIds.length) {
                errors.items = 'the same item cannot be added twice';
            }
        }
    }

    if (Object.keys(errors).length > 0) {
        return fail(errors);
    }

    return ok({
        customer,
        priority: input.priority ?? 'normal',
        itemIds,
    });
}
