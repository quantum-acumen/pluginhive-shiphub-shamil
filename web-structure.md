# ShipHub Web (`shiphub-web`)

Frontend web application for ShipHub, built with React and TypeScript to manage authentication, customer orders, seller order items, and shipments.

---

## 1. Frontend Structure

The codebase follows a **feature-based architecture** inside `shiphub-web/src`:

```text
shiphub-web/
├── public/                  # Static public assets
├── src/
│   ├── api/                 # API service functions (auth-api, orders, sellerOrderItems, sellers, shipments, catlogItems)
│   ├── app/                 # Application entry setup (AppProviders.tsx, router.tsx)
│   ├── assets/              # Static images and SVGs (e.g., gear.svg)
│   ├── components/          # Shared cross-feature components
│   │   ├── layout/          # Page shells, headers, and navigation layouts
│   │   ├── modals/          # Reusable modal dialogs
│   │   └── ui/              # UI primitives (Button, DataTable, FieldShell, TextField, TextAreaField, SelectField, Pagination)
│   ├── config/              # App & environment configuration (env.ts, manage-items.ts)
│   ├── features/            # Domain-specific modules (components, context, guards)
│   │   ├── Auth/            # Login components, AuthContext, and route guards
│   │   ├── OrderDetails/    # OrderDetails and OrderItems views & styles
│   │   ├── Orders/          # Customer order listing and toolbars
│   │   ├── SellerOrders/    # Seller order fulfillment and filtering
│   │   └── Shipment/        # Shipment creation and tracking components
│   ├── graphql/             # GraphQL queries, mutations, and fragments
│   ├── hooks/               # Custom hooks (useAsync, useAuth, useDebouncedValue)
│   ├── http/                # HTTP / GraphQL client wrappers and interceptors
│   ├── libs/                # Third-party library configurations and utilities
│   ├── pages/               # Top-level route page components
│   ├── types/               # Shared TypeScript interfaces and types
│   ├── App.tsx              # Root application component
│   └── main.tsx             # Vite/React DOM entry point
├── .env                     # Local environment variables (gitignored)
├── .env.example             # Template of required environment variables
├── config.js                # Build/runtime configuration
└── eslint.config.js         # ESLint rules and configuration
