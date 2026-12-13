import type { ManageItem } from "../types/manage.types";

export const MANAGE_ITEMS: ManageItem[] = [
  // Dashboard
  {
    id: "dashboard",
    type: "navlink",
    title: "Dashboard",
    description: "View your workspace overview.",
    roles: ["ADMIN", "SELLER"],
    pages: ["dashboard", "my-orders", "orders"],
    href: "/",
  },

  // Orders
  {
    id: "orders",
    type: "navlink",
    title: "Orders",
    description: "View and manage orders.",
    roles: ["ADMIN" ],
    pages: ["orders", "dashboard"],
    href: "/orders",
  },

  // Seller
  {
    id: "my-orders",
    type: "navlink",
    title: "My Orders",
    description: "Manage My Orders.",
    roles: ["SELLER"],
    pages: ["my-orders", "dashboard",],
    href: "/my-orders",
  },

  // Actions
  {
    id: "logout",
    type: "action",
    title: "Logout",
    description: "Sign out of your ShipHub account.",
    roles: ["ADMIN", "SELLER"],
    pages: ["dashboard", "orders", "my-orders"],
    variant: "danger",
  },
];