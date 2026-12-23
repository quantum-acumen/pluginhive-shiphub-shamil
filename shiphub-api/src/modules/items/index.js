// Public API of the items (catalog) module. Other code imports items only from here.
import { readFileSync } from 'node:fs';
export { ItemResolvers } from './item.resolver.js';
export { getAllItems } from './item.service.js';
export { findItemsWithPickupAddress } from './item.repository.js';

// GraphQL schema: this module's types and its Query/Mutation fields
export const itemTypeDefs = readFileSync(new URL('./item.graphql', import.meta.url), 'utf8');
