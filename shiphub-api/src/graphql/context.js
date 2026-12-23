import DataLoader from 'dataloader';
import { batchSellers, createBatchShipmentsByItemIds } from './loader.js';

export function createContext(req) {
    // No token: user is null and each resolver's guard (requireAuth, requireRole,
    // requireAdmin) answers UNAUTHENTICATED, instead of this throwing a 500.
    const user = req.raw.user ?? null;
    const sellerId = user?.sellerId ?? null;

    return {
        user,
        loaders: {
            seller: new DataLoader(batchSellers),
            shipmentByItem: new DataLoader(createBatchShipmentsByItemIds(sellerId)),
        },
    };
}