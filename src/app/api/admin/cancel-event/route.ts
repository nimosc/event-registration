import { NextRequest, NextResponse } from "next/server";
import { getSession, isAdmin } from "@/lib/auth";
import {
  getOrderAdminSnapshotById,
  updateAttendanceConfirmation,
  updateOrderStatus,
} from "@/lib/monday";
import { CANCELLATION_LABELS, isCancellationTier } from "@/lib/cancellation";

export const maxDuration = 60;

/** תווית "בוטל" בעמודת סטטוס ההזמנה בלוח ההזמנות */
const ORDER_CANCELLED_LABEL = "אירוע בוטל";

/**
 * ביטול אירוע שלם לפי מדיניות הביטולים: כל מי שהמועמדות שלו אושרה (אומנים ו-ODT)
 * מסומן בבת אחת בסוג הביטול שנבחר, וההזמנה עוברת ל"אירוע בוטל".
 * מועמדויות שלא אושרו לא נוגעות — הן לא זכאיות לפיצוי.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
    if (!isAdmin(session.role)) return NextResponse.json({ error: "גישה נדחתה" }, { status: 403 });

    const body = (await req.json().catch(() => ({}))) as { orderId?: string; tier?: string };
    const orderId = String(body.orderId ?? "").trim();
    if (!orderId) return NextResponse.json({ error: "חסר מזהה הזמנה" }, { status: 400 });
    if (!isCancellationTier(body.tier)) {
      return NextResponse.json({ error: "יש לבחור סוג ביטול" }, { status: 400 });
    }
    const label = CANCELLATION_LABELS[body.tier];

    const order = await getOrderAdminSnapshotById(orderId);
    if (!order) return NextResponse.json({ error: "הזמנה לא נמצאה" }, { status: 404 });

    const approved = order.subitems.filter((s) => s.candidacyStatus === "מאושר");
    const failed: string[] = [];
    for (const sub of approved) {
      try {
        await updateAttendanceConfirmation(sub.id, label);
      } catch (err) {
        console.error(`[cancel-event] attendance write failed for ${sub.id}:`, err);
        failed.push(sub.name);
      }
    }

    // ההזמנה מסומנת כמבוטלת רק אחרי שכל המאושרים סומנו — אחרת המנהל רואה
    // "בוטל" ומניח שהפיצוי נרשם לכולם.
    if (failed.length > 0) {
      return NextResponse.json(
        {
          error: `לא הצלחנו לסמן ${failed.length} מתוך ${approved.length} (${failed.join(", ")}). ההזמנה לא סומנה כמבוטלת — נסו שוב.`,
          updated: approved.length - failed.length,
        },
        { status: 502 }
      );
    }
    await updateOrderStatus(orderId, ORDER_CANCELLED_LABEL);

    console.log(
      `[cancel-event] ${session.name} cancelled order ${orderId} (${order.name}) as "${label}" — ${approved.length} approved registrations marked`
    );
    return NextResponse.json({
      success: true,
      orderStatus: ORDER_CANCELLED_LABEL,
      label,
      updated: approved.length,
    });
  } catch (error) {
    console.error("Cancel event error:", error);
    return NextResponse.json({ error: "שגיאה בביטול האירוע" }, { status: 500 });
  }
}
