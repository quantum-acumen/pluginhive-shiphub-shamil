// Day 43: a seller asks for rates on the same item again and again while
// choosing a carrier, and each ask paid one round trip to MongoDB Atlas
// (~150 ms from ap-southeast-2, more than half of every rates request in the
// load test). The fields rates needs from that lookup never change once the
// order exists: which order the item is in, which seller owns it, and the
// pickup-address snapshot written when the order was created. So they are
// kept here for a while. The item's status is deliberately not cached.
// "Not found" is never cached, so a new order is seen at once.
const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 10_000;

const entries = new Map();

const keyOf = (itemId, sellerId) => `${sellerId}:${itemId}`;

export function createOrderItemLookup(find, { ttlMs = TTL_MS, maxEntries = MAX_ENTRIES, now = Date.now } = {}) {
    return async function findCachedOrderItem({ itemId, sellerId }) {
        const key = keyOf(itemId, sellerId);
        const hit = entries.get(key);
        if (hit && hit.expiresAt > now()) return hit.value;
        entries.delete(key);

        const found = await find({ itemId, sellerId });
        if (!found?.item) return found;

        const value = {
            orderId: found.orderId,
            item: {
                itemId: found.item.itemId,
                sellerId: found.item.sellerId,
                pickupAddress: found.item.pickupAddress,
            },
        };
        if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
        entries.set(key, { value, expiresAt: now() + ttlMs });
        return value;
    };
}

export function clearOrderItemCache() {
    entries.clear();
}
