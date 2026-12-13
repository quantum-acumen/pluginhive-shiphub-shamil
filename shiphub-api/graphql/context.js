import DataLoader from 'dataloader';
import { batchSellers, batchShipmentsByItemIds } from './loader.js';

export function createContext(req) {
    const user = req.raw.user;

    return {
        user,
        loaders: {
            seller: new DataLoader(batchSellers),
            shipmentByItem: new DataLoader(batchShipmentsByItemIds),
        },
    };
}