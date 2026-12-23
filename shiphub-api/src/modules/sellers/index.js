// Public API of the sellers module. Other code imports sellers only from here.
// Sellers owns the seller profile tables and the seller dashboard and search
// views, which it builds from the orders and shipments public APIs.
import { readFileSync } from 'node:fs';

// GraphQL and HTTP
export { SellerResolver as sellerResolvers } from './seller.resolver.js';
export { sellerDashboardRouter, sellerSearchRouter } from './seller.routes.js';

// GraphQL seller DataLoader
export { findSellersByIds } from './seller.repository.js';

// GraphQL schema: this module's types and its Query/Mutation fields
export const sellerTypeDefs = readFileSync(new URL('./seller.graphql', import.meta.url), 'utf8');
