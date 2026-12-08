import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSchema } from 'graphql';
import { orderResolvers } from './resolvers/order-resolver.js';
import { ItemResolvers } from './resolvers/item-resolver.js';
import { SellerResolver } from './resolvers/seller-resolver.js';
import { carrierResolvers } from './resolvers/carrier-resolver.js';
import { mergeResolvers } from '../utils/merge-resolvers.js';

const schemaPath = new URL('./schema/schema.graphql', import.meta.url);
const schemaText = readFileSync(fileURLToPath(schemaPath), 'utf8');
const schema = buildSchema(schemaText);

const resolvers = mergeResolvers(
  orderResolvers,
  ItemResolvers,
  SellerResolver,
  carrierResolvers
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