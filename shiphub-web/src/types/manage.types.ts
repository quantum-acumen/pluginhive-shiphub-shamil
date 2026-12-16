export type ManageItemType = "navlink" | "action";
export type Role = "ADMIN" | "SELLER";

export type ManagePage =
  | ""
  | "dashboard"
  | "orders"
  | "my-orders"
  | "shipments";

export interface ManageItem {
  id: string;
  type: ManageItemType;

  title: string;
  description: string;

  roles: Role[];
  pages: ManagePage[];

  href?: string;
  onClick?: () => void;

  variant?: "primary" | "secondary" | "danger";
}