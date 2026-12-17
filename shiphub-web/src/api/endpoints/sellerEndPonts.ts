export const SellerEndPoints = {

  dashboardItemSummary: '/dashboard/orders',
  shipments: '/search/shipments',
  orders: '/search/orders'

} as const satisfies Record<string, string>;