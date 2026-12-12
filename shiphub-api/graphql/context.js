import DataLoader from 'dataloader';
import { batchSellers, createBatchShipmentsByItemIds } from './loader.js';

export function createContext(req) {
    const user = req.raw.user;
    const sellerId = user.sellerId;

    return {
        user,
        loaders: {
            seller: new DataLoader(batchSellers),
            shipmentByItem: new DataLoader(createBatchShipmentsByItemIds(sellerId)),
        },
    };
}