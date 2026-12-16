export const SellerEndPoints = {

  dashboardItemSummary: '/dashboard/orders',
  shipments: '/search/shipments'

} as const satisfies Record<string, string>;