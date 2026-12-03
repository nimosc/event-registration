import { NextRequest, NextResponse, after } from "next/server";
import {
  updateAttendanceConfirmation,
  updateCandidacyConfirmation,
  getOrderAdminSnapshotById,
  getArtistByIdBasic,
  getCandidacyDateConflictForSubitem,
} from "@/lib/monday";
import { getSession, isAdmin } from "@/lib/auth";
import { postJsonWebhookOrLog } from "@/lib/webhook";
import { CANCELLATION_LABELS, isCancellationTier } from "@/lib/cancellation";
import {
  handleCandidacyApproved,
  handleCandidacyRejected,
  handleRegistrationCancelled,
  isGroupsActiveForOrder,
} from "@/lib/whatsappGroups";

export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
    }

    if (!isAdmin(session.role)) {
      return NextResponse.json({ error: "גישה נדחתה" }, { status: 403 });
    }

    const body = await request.json();
    const { orderId, subitemId, action, mode, force, tier } = body as {
      orderId: string;
      subitemId: string;
      /** cancel = ביטול השתתפות לפי מדיניות הביטולים (רק באישור הגעה) */
      action: "confirm" | "reject" | "cancel";
      tier?: string;
      mode: "candidacy" | "arrival";
      /** מנהל אישר במפורש למרות התנגשות תאריך (אחרי אזהרה) */
      force?: boolean;
    };

    if (!orderId || !subitemId || !action || !mode) {
      return NextResponse.json(
        { error: "מזהה הזמנה, תת-פריט או פעולה חסרה" },
        { status: 400 }
      );
    }

    if (action === "cancel") {
      if (mode !== "arrival" || !isCancellationTier(tier)) {
        return NextResponse.json({ error: "ביטול אפשרי רק באישור הגעה, עם סוג ביטול תקין" }, { status: 400 });
      }
      const label = CANCELLATION_LABELS[tier];
      await updateAttendanceConfirmation(subitemId, label);
      console.log(`[admin/confirm] cancellation by ${session.name}: order ${orderId}, subitem ${subitemId} → ${label}`);
      // ביטול רישום על ידי מנהל → הוצאה מקבוצת הוואטסאפ (אחרי התשובה, לא מעכב את המסך)
      if (await isGroupsActiveForOrder(orderId)) after(() => handleRegistrationCancelled(orderId, subitemId));
      return NextResponse.json({ success: true, mode, label });
    }

    if (action !== "confirm" && action !== "reject") {
      return NextResponse.json(
        { error: "פעולה לא חוקית" },
        { status: 400 }
      );
    }

    const internalLabel = action === "confirm" ? "מאושר" : "נדחה";

    if (mode === "candidacy") {
      if (action === "confirm") {
        const conflict = await getCandidacyDateConflictForSubitem(orderId, subitemId);
        if (conflict.hasConflict) {
          if (!force) {
            return NextResponse.json(
              {
                error: conflict.message || "לא ניתן לאשר - האומן כבר מאושר באירוע אחר באותו תאריך",
                dateConflict: true,
              },
              { status: 409 }
            );
          }
          console.log(
            `[admin/confirm] date-conflict override by ${session.name} (${session.id}): order ${orderId}, subitem ${subitemId} — ${conflict.message}`
          );
        }
      }

      await updateCandidacyConfirmation(subitemId, internalLabel);

      // מצב קבוצות פעיל: האפליקציה מטפלת בוואטסאפ בעצמה ולא שולחת ל-Make (אחרת שתי מערכות מוסיפות)
      if (await isGroupsActiveForOrder(orderId)) {
        after(() =>
          action === "confirm"
            ? handleCandidacyApproved(orderId, subitemId)
            : handleCandidacyRejected(orderId, subitemId)
        );
        return NextResponse.json({ success: true, mode, label: internalLabel });
      }

      const orderDto = await getOrderAdminSnapshotById(orderId);
      if (orderDto) {
        const webhookUrl = process.env.ADMIN_CANDIDACY_APPROVED_WEBHOOK_URL?.trim();
        if (webhookUrl) {
          const registration = orderDto.subitems.find((s) => s.id === subitemId);
          if (registration) {
            const firstArtistId = registration.linkedArtistIds[0];
            const artist =
              firstArtistId != null
                ? await getArtistByIdBasic(String(firstArtistId))
                : null;

            await postJsonWebhookOrLog(webhookUrl, {
              event: action === "confirm" ? "candidacy_approved" : "candidacy_rejected",
              decidedAt: new Date().toISOString(),
              admin: { id: session.id, name: session.name },
              order: orderDto,
              registration,
              artist,
            });
          } else {
            console.error(
              "[Webhook] candidacy decision: subitem not in snapshot",
              subitemId
            );
          }
        }
      }
    } else {
      // mode === "arrival"
      await updateAttendanceConfirmation(subitemId, internalLabel);
      // No order status changes on arrival.
    }

    return NextResponse.json({ success: true, mode, label: internalLabel });
  } catch (error) {
    console.error("Confirm/reject error:", error);
    return NextResponse.json(
      { error: "שגיאה בעדכון סטטוס" },
      { status: 500 }
    );
  }
}
