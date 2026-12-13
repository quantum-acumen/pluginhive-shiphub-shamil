import { apiRequest, HttpRequestError } from './http-client';
import { getAuthHandlers } from './auth-session';

interface GraphQLErrorItem {
    message: string;
    path?: (string | number)[];
    extensions?: Record<string, unknown>;
}

interface GraphQLResponse<TData> {
    data?: TData | null;
    errors?: GraphQLErrorItem[];
}

export class GraphQLRequestError extends Error {
    errors: GraphQLErrorItem[];
    constructor(errors: GraphQLErrorItem[]) {
        super(errors.map((e) => e.message).join('; '));
        this.name = 'GraphQLRequestError';
        this.errors = errors;
    }
}

/**
 * GraphQL is just a POST with { query, variables } to one endpoint.
 * Both queries and mutations go through this function.
 */
export async function graphqlRequest<TData, TVars = Record<string, unknown>>(
    query: string,
    variables: TVars,
    accessToken: string,
    options: { headers?: Record<string, string> } = {}
    ): Promise<TData> {

    const send = async (token: string) =>
        (await apiRequest('/graphql', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                ...options.headers
            },
            body: JSON.stringify({ query, variables }),
        })) as GraphQLResponse<TData>;

    let res: GraphQLResponse<TData>;

    try {
        res = await send(accessToken);
    } catch (error) {
        const auth = getAuthHandlers();

        // Expired access token: get a new one once, then repeat the same request.
        if (!(error instanceof HttpRequestError) || error.status !== 401 || !auth) {
            throw error;
        }

        let freshToken: string;
        try {
            freshToken = await auth.refresh();
        } catch {
            // Refresh cookie is gone or expired: the session is over.
            auth.onSessionExpired();
            throw error;
        }

        res = await send(freshToken);
    }

    // GraphQL usually answers HTTP 200 even when it failed, so check `errors` yourself.
    if (res.errors?.length) throw new GraphQLRequestError(res.errors);
    if (!res.data) throw new Error('Empty response from server');

    return res.data;
}

export function fieldErrorsFrom(error: Error | null): Record<string, string> {
    if (error instanceof GraphQLRequestError) {
        for (const item of error.errors) {
        const fields = item.extensions?.fields;
        if (fields && typeof fields === 'object') return fields as Record<string, string>;
        }
    }
    return {};
}
