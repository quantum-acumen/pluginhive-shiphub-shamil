// Helper to merge multiple resolver maps without overwriting Query / Mutation
export function mergeResolvers(...resolverMaps) {
    const merged = {};
    for (const map of resolverMaps) {
        for (const [typeName, fields] of Object.entries(map)) {
        merged[typeName] = {
            ...merged[typeName],
            ...fields,
        };
        }
    }
    return merged;
}
