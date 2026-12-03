import { isAdmin, type Role } from "@/lib/roles";

/**
 * מי רשאי לפתוח את דף מתג קבוצות הוואטסאפ (/admin/whatsapp) ולשנות אותו.
 * מזהי פריט בלוח האומנים. צריך גם תפקיד מנהל.
 * 2795636820 = "נועם טסט" (0549065206).
 */
export const GROUPS_SWITCH_USER_IDS = ["2795636820"];

export function canManageGroupsSwitch(user: { id?: string; role: Role } | null | undefined): boolean {
  return Boolean(user && isAdmin(user.role) && user.id && GROUPS_SWITCH_USER_IDS.includes(String(user.id)));
}
