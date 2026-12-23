import { readFileSync } from 'node:fs';
import { buildSchema } from 'graphql';
import { orderResolvers, orderTypeDefs } from '../modules/orders/index.js';
import { ItemResolvers, itemTypeDefs } from '../modules/items/index.js';
import { sellerResolvers, sellerTypeDefs } from '../modules/sellers/index.js';
import { carrierResolvers, carrierTypeDefs } from '../modules/carriers/index.js';
import { shipmentResolvers, shipmentTypeDefs } from '../modules/shipments/index.js';
import { mergeResolvers } from './merge-resolvers.js';

// base.graphql holds the shared types and the empty Query and Mutation roots;
// each module extends them with its own fields.
const baseTypeDefs = readFileSync(new URL('./schema/base.graphql', import.meta.url), 'utf8');

const schema = buildSchema([
  baseTypeDefs,
  orderTypeDefs,
  itemTypeDefs,
  sellerTypeDefs,
  carrierTypeDefs,
  shipmentTypeDefs,
].join('\n'));

const resolvers = mergeResolvers(
  orderResolvers,
  ItemResolvers,
  sellerResolvers,
  carrierResolvers,
  shipmentResolvers
);

for (const [typeName, fields] of Object.entries(resolvers)) {
    const graphqlType = schema.getType(typeName);

    if (!graphqlType) {
        throw new Error(`GraphQL type not found: ${typeName}`);
    }

    for (const [fieldName, resolve] of Object.entries(fields)) {
        const field = graphqlType.getFields()[fieldName];

        if (!field) {
            throw new Error(`GraphQL field not found: ${typeName}.${fieldName}`);
        }

        field.resolve = resolve;
    }
}


export { schema as buildedSchema };