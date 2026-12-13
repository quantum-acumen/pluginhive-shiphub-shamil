import { findSellersByIds } from "../repositories/seller.repositories.js";
import { findShipmentsByItemIds } from "../repositories/shipment.repository.js";

export async function batchSellers(ids) {
    const sellers = await findSellersByIds(ids);
    const sellerMap = new Map(sellers.map((seller) => [Number(seller.id), seller]));
    return ids.map((id) => sellerMap.get(Number(id)) || null);
}

export async function batchShipmentsByItemIds(itemIds) {
    const shipmentMap = await findShipmentsByItemIds(itemIds);
    return itemIds.map((id) => shipmentMap.get(String(id)) ?? null);;
}

export function createBatchShipmentsByItemIds(sellerId) {
    return async function (itemIds) { 
        const shipmentMap = await findShipmentsByItemIds(itemIds, sellerId);
        return itemIds.map((id) => shipmentMap.get(String(id)) ?? null);;
    }
}