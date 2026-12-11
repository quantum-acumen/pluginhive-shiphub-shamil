import { checkLimit } from '../validators/graphql-limit-validatoin.js';
import { getAllItems } from '../../services/item.service.js';
import { requireAuth } from '../../authorization/guards.js';
import { validateReqBody } from '../../validators/req-body.validator.js';

export const ItemResolvers = {
    Query: {     
        catalogItems: async (_, {search, limit = 30}, ctx) => {
            requireAuth(ctx);
            validateReqBody({ search }, {
                schema: {
                    search: "string",
                },
            });
            checkLimit(limit);
            
            return await getAllItems({filters:{search}, limit})
        }
    }
}