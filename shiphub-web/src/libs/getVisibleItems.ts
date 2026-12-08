import type { ManageItem, ManagePage, Role } from "../types/manage.types";

export function getVisibleItems(
  items: ManageItem[],
  role: Role | undefined,
  page: ManagePage,
): ManageItem[] {
  if (!role) return [];
  
  return items.filter(
    (item) =>
      item.roles.includes(role) &&
      item.pages.includes(page),
  );
}