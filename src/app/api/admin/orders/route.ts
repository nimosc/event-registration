import { NextRequest, NextResponse } from "next/server";
import { getAdminOrderWithArtistTypes, getAllOrdersWithCandidacyDateConflicts } from "@/lib/monday";
import { getSession, isAdmin } from "@/lib/auth";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
    }

    if (!isAdmin(session.role)) {
      return NextResponse.json({ error: "גישה נדחתה" }, { status: 403 });
    }

    // ?orderId=… — רענון של הזמנה אחת בלבד (אחרי שיבוץ/ביטול), בלי לטעון את כל הלוח
    const orderId = req.nextUrl.searchParams.get("orderId");
    if (orderId) {
      if (!/^d+$/.test(orderId)) {
        return NextResponse.json({ error: "מזהה הזמנה לא תקין" }, { status: 400 });
      }
      const order = await getAdminOrderWithArtistTypes(orderId);
      if (!order) return NextResponse.json({ error: "הזמנה לא נמצאה" }, { status: 404 });
      return NextResponse.json({ order });
    }

    const orders = await getAllOrdersWithCandidacyDateConflicts();

    return NextResponse.json({ orders });
  } catch (error) {
    console.error("Admin orders fetch error:", error);
    return NextResponse.json(
      { error: "שגיאה בטעינת הזמנות" },
      { status: 500 }
    );
  }
}
