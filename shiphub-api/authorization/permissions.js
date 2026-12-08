// export type UserCategory =
//   | "customer"
//   | "seller"
//   | "support_admin"      // Can view users & claims, cannot approve sellers or change billing
//   | "operations_admin"   // Can manage sellers, dispatch, and recalls
//   | "super_admin";       // Full access across users, sellers, and system config

// export type Permission =
//   | "users:read"
//   | "users:manage"
//   | "sellers:read"
//   | "sellers:approve"
//   | "sellers:manage_own"
//   | "finance:settle";

const CATEGORY_PERMISSIONS = {
  customer: [],
  seller: ["sellers:manage_own"],
  support_admin: ["users:read", "sellers:read"],
  operations_admin: ["users:read", "sellers:read", "sellers:approve"],
  super_admin: [
    "users:read",
    "users:manage",
    "sellers:read",
    "sellers:approve",
    "sellers:manage_own",
    "finance:settle",
  ],
};

export function hasPermission(category, permission) {
  return CATEGORY_PERMISSIONS[category]?.includes(permission) ?? false;
}
