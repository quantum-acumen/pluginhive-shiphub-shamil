import { GraphQLError } from "graphql";

/**
 * 1. Requires any authenticated user (seller or admin).
 * Throws UNAUTHENTICATED if ctx.user is missing.
 */
export function requireAuth(ctx) {
  if (!ctx?.user) {
    throw new GraphQLError("Authentication required", {
        extensions: { code: "UNAUTHENTICATED" },
    });
  }
  return ctx.user;
}

/**
 * 2. Requires the user to have one of the allowed roles (e.g. ['admin'] or ['seller', 'admin']).
 * Throws FORBIDDEN if the user's role is not permitted.
 */
export function requireRole(ctx, allowedRoles) {
    const user = requireAuth(ctx);

    if (!allowedRoles.includes(user.role)) {
        throw new GraphQLError("You do not have permission to perform this action", {
        extensions: { code: "FORBIDDEN" },
        });
    }

    return user;
}

/**
 * 3. Shortcut for admin-only queries and mutations (where role === 'admin' and sub === 'admin').
 */
export function requireAdmin(ctx) {
    const user = requireRole(ctx, ["ADMIN"]);
    
    if (user.sub !== "ADMIN") {
        throw new GraphQLError("Invalid admin subject scope", {
        extensions: { code: "FORBIDDEN" },
        });
    }

    return user;
}

/**
 * 4. Enforces multi-tenant seller isolation using JWT `sub`:
 * - If role === 'seller': verifies `user.sub` matches `targetSellerId` (if provided) and returns Number(user.sub).
 * - If role === 'admin': allows access to any `targetSellerId` (or returns null for global queries).
 */
export function requireSellerScope(ctx, targetSellerId = null) {
    const user = requireRole(ctx, ["seller", "admin"]);

    if (user.role === "seller") {
        const ownSellerId = Number(user.sub);
        if (!Number.isSafeInteger(ownSellerId) || ownSellerId < 1) {
        throw new GraphQLError("Invalid seller subject scope", {
            extensions: { code: "FORBIDDEN" },
        });
        }

        if (targetSellerId !== null && Number(targetSellerId) !== ownSellerId) {
        throw new GraphQLError("Forbidden: cannot access another seller's resources", {
            extensions: { code: "FORBIDDEN" },
        });
        }

        return ownSellerId;
    }

    // Admin has global access: return requested sellerId if filtering, or null for all sellers
    return targetSellerId !== null ? Number(targetSellerId) : null;
}
