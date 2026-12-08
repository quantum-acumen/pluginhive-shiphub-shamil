import { findAllItems } from "../repositories/item.repository.js";

export async function getAllItems({filters = {}, limit}) {

    
    const items = await findAllItems({filters, limit});

    return items;
}