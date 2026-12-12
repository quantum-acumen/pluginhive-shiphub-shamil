import { findSellersByIds } from "../repositories/seller.repositories.js";
import { findShipmentsByItemIds } from "../repositories/shipment.repository.js";

export async function batchSellers(ids) {
    const sellers = await findSellersByIds(ids);
    const sellerMap = new Map(sellers.map((seller) => [Number(seller.id), seller]));
    console.log(sellerMap, "aso")
    return ids.map((id) => sellerMap.get(Number(id)) || null);
}

export async function batchShipmentsByItemIds(itemIds) {
    console.log(itemIds,"asas")
    const shipmentMap = await findShipmentsByItemIds(itemIds);
    console.log(shipmentMap,"sas")
    return itemIds.map((id) => shipmentMap.get(String(id)) ?? null);;
}

export function createBatchShipmentsByItemIds(sellerId) {
    return async function (itemIds) { 
        console.log(itemIds,"asas")
        const shipmentMap = await findShipmentsByItemIds(itemIds, sellerId);
        console.log(shipmentMap,"sas")
        return itemIds.map((id) => shipmentMap.get(String(id)) ?? null);;
    }
}