import DataLoader from 'dataloader';
import { findSellersByIds } from '../repositories/seller.repositories.js';

export function createContext(req) {
    const batchSellers = async (ids) => {
        const sellers = await findSellersByIds(ids);
        // Index sellers by ID (cast to Number so types always match)
        const sellerMap = new Map(sellers.map((seller) => [Number(seller.id), seller]));

        // Return an Array in the EXACT same order and length as `ids`
        return ids.map((id) => sellerMap.get(Number(id)) || null);
    };

    return {
        user: req.raw.user,
        loaders: {
            seller: new DataLoader(batchSellers)
        }
    };
}