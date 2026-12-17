import type { ManageItem, ManagePage } from "../types/manage.types";



export const PAGE_ROUTES: { path: string; page: ManagePage }[] = [
    { path: "/orders",    page: "orders" },
    { path: "/my-orders", page: "my-orders" },
    { path: "/shipments", page: "shipments" },
    { path: "/dashboard", page: "dashboard" },
];


export const MANAGE_ITEMS: ManageItem[] = [
  // Dashboard
  {
    id: "admin_dashboard",
    type: "navlink",
    title: "Dashboard",
    description: "View your workspace overview.",
    roles: ["ADMIN"],
    pages: ["orders"],
    href: "/",
  },
  {
    id: "dashboard",
    type: "navlink",
    title: "Dashboard",
    description: "View your workspace overview.",
    roles: ["SELLER"],
    pages: ["my-orders", "shipments", "orders", ""],
    href: "/dashboard",
  },

  // Orders
  {
    id: "orders",
    type: "navlink",
    title: "Orders",
    description: "View and manage orders.",
    roles: ["ADMIN" ],
    pages: ["dashboard", ""],
    href: "/orders",
  },

  // Seller
  {
    id: "my-orders",
    type: "navlink",
    title: "My Orders",
    description: "Manage My Orders.",
    roles: ["SELLER"],
    pages: ["dashboard", "shipments", ""],
    href: "/my-orders",
  },
  {
    id: "shipments",
    type: "navlink",
    title: "Shipments",
    description: "Track my shipments.",
    roles: ["SELLER"],
    pages: ["dashboard", "my-orders", ""],
    href: "/shipments",
  },

  // Actions
  {
    id: "logout",
    type: "action",
    title: "Logout",
    description: "Sign out of your ShipHub account.",
    roles: ["ADMIN", "SELLER"],
    pages: ["dashboard", "orders", "my-orders", "shipments", ""],
    variant: "danger",
  },
];