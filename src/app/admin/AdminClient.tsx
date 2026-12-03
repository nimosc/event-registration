"use client";

import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import * as XLSX from "xlsx";
import NavBar from "@/components/NavBar";
import RegistrantsList, { Registrant } from "@/components/RegistrantsList";
import { SessionUser } from "@/lib/auth";
import {
  CANCELLATION_DESCRIPTIONS,
  CANCELLATION_LABELS,
  CANCELLATION_TIERS,
  isCancelledAttendance,
  suggestCancellationTier,
  type CancellationTier,
} from "@/lib/cancellation";

const HEBREW_MONTHS: Record<number, string> = {
  1: "ינואר", 2: "פברואר", 3: "מרץ", 4: "אפריל",
  5: "מאי", 6: "יוני", 7: "יולי", 8: "אוגוסט",
  9: "ספטמבר", 10: "אוקטובר", 11: "נובמבר", 12: "דצמבר",
};

function formatDate(dateStr: string): string {
  if (!dateStr) return "";
  const match = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return dateStr;
  const [, year, month, day] = match;
  return `${parseInt(day)} ב${HEBREW_MONTHS[parseInt(month)]} ${year}`;
}

function formatDateDDMMYYYY(dateStr: string): string {
  if (!dateStr) return "";
  const match = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return dateStr;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

interface AdminOrder {
  id: string;
  name: string;
  date: string;
  location: string;
  activityHours?: string;
  status: string;
  requiredCount: number;
  requiredOdtCount: number;
  /** אומנים שנרשמו (מ-subitems) */
  assignedCount: number;
  /** ODT שנרשמו (מ-subitems) */
  odtRegisteredCount: number;
  spotsRemaining: number;
  subitems: {
    id: string;
    name: string;
    linkedArtistIds: number[];
    role: string;
    artistType: string;
    attendanceStatus: string;
    candidacyStatus?: string;
    hasCandidacyDateConflict?: boolean;
    candidacyDateConflictMessage?: string;
    groupStatus?: string;
  }[];
  groupMemberCount?: number | null;
  hasWhatsappGroup?: boolean;
}

interface AdminClientProps {
  user: SessionUser;
  /** WHATSAPP_GROUPS_MODE=on: תגית קבוצה ליד כל אומן וכפתור "בדוק עכשיו" */
  whatsappGroupsEnabled?: boolean;
}

function isOdtType(artistType: string | undefined): boolean {
  return (artistType || "").trim() === "ODT";
}

function subitemMatchesRole(
  sub: AdminOrder["subitems"][number],
  role: "אומן" | "ODT"
): boolean {
  return isOdtType(sub.artistType) === (role === "ODT");
}

function countRegisteredByRole(
  subitems: AdminOrder["subitems"],
  role: "אומן" | "ODT"
): number {
  return subitems.filter((s) => subitemMatchesRole(s, role)).length;
}

function countApprovedByRole(
  subitems: AdminOrder["subitems"],
  role: "אומן" | "ODT",
  mode: "candidacy" | "arrival"
): number {
  return subitems.filter((s) => {
    if (!subitemMatchesRole(s, role)) return false;
    if (mode === "arrival") return s.attendanceStatus === "מאושר";
    return (s.candidacyStatus ?? "") === "מאושר";
  }).length;
}

function countPendingByRole(
  subitems: AdminOrder["subitems"],
  role: "אומן" | "ODT" | null,
  mode: "candidacy" | "arrival"
): number {
  return subitems.filter((s) => {
    if (role && !subitemMatchesRole(s, role)) return false;
    if (mode === "arrival") {
      return (
        isCandidacyApproved(s.candidacyStatus) &&
        s.attendanceStatus !== "מאושר" &&
        s.attendanceStatus !== "נדחה" &&
        !isCancelledAttendance(s.attendanceStatus)
      );
    }
    return (
      (s.candidacyStatus ?? "") !== "מאושר" &&
      (s.candidacyStatus ?? "") !== "נדחה" &&
      !s.hasCandidacyDateConflict
    );
  }).length;
}

function countBlockedByRole(
  subitems: AdminOrder["subitems"],
  role: "אומן" | "ODT" | null,
  mode: "candidacy" | "arrival"
): number {
  if (mode !== "candidacy") return 0;
  return subitems.filter((s) => {
    if (role && !subitemMatchesRole(s, role)) return false;
    return (s.candidacyStatus ?? "") !== "מאושר" && Boolean(s.hasCandidacyDateConflict);
  }).length;
}

type CategoryView = "all" | "artist" | "odt";

function CategoryViewTabs({
  value,
  onChange,
}: {
  value: CategoryView;
  onChange: (value: CategoryView) => void;
}) {
  const options: { value: CategoryView; label: string }[] = [
    { value: "all", label: "הכל" },
    { value: "artist", label: "אומנים" },
    { value: "odt", label: "ODT" },
  ];

  return (
    <div
      className="inline-flex p-0.5 bg-gray-100 rounded-lg gap-0.5"
      onClick={(e) => e.stopPropagation()}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange(option.value);
          }}
          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
            value === option.value
              ? "bg-white text-gray-900 shadow-sm"
              : "text-gray-500 hover:text-gray-700"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function StatChip({
  label,
  value,
  emphasize,
}: {
  label: string;
  value: number;
  emphasize?: "approved" | "default";
}) {
  return (
    <span className="inline-flex items-center gap-1 text-gray-600">
      <span>{label}</span>
      <span
        className={`font-semibold tabular-nums ${
          emphasize === "approved" ? "text-emerald-700" : "text-gray-900"
        }`}
      >
        {value}
      </span>
    </span>
  );
}

function AdminRoleProgress({
  roleLabel,
  required,
  applied,
  approved,
  variant,
}: {
  roleLabel: string;
  required: number;
  applied: number;
  approved: number;
  variant: "artist" | "odt";
}) {
  if (required <= 0) return null;
  const percent = Math.min(100, (approved / required) * 100);
  const surplus = Math.max(0, approved - required);
  const barColor =
    variant === "odt"
      ? approved >= required
        ? "bg-green-400"
        : "bg-violet-400"
      : approved >= required
        ? "bg-green-400"
        : "bg-blue-400";

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className={`font-semibold ${variant === "odt" ? "text-purple-700" : "text-blue-700"}`}>
          {roleLabel}
        </span>
        <span className="text-gray-300">·</span>
        <StatChip label="נדרש" value={required} />
        <span className="text-gray-300">·</span>
        <StatChip label="הגישו מועמדות" value={applied} />
        <span className="text-gray-300">·</span>
        <StatChip label="אושרו" value={approved} emphasize="approved" />
        {surplus > 0 && (
          <span className="text-[10px] font-medium text-green-700 px-1.5 py-0.5 bg-green-50 rounded-full border border-green-200">
            +{surplus} מעבר לנדרש
          </span>
        )}
      </div>
      <div className="w-full bg-gray-100 rounded-full h-1.5">
        <div
          className={`h-1.5 rounded-full transition-all ${barColor}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function CategoryCompareSummary({
  artist,
  odt,
}: {
  artist: { required: number; applied: number; approved: number };
  odt: { required: number; applied: number; approved: number };
}) {
  const parts: string[] = [];

  if (artist.required > 0) {
    const pct = Math.round((artist.approved / artist.required) * 100);
    parts.push(`אומנים: ${pct}% אישור (${artist.approved}/${artist.required})`);
  }
  if (odt.required > 0) {
    const pct = Math.round((odt.approved / odt.required) * 100);
    parts.push(`ODT: ${pct}% אישור (${odt.approved}/${odt.required})`);
  }

  if (parts.length === 0) return null;

  const artistGap =
    artist.required > 0 ? Math.max(0, artist.required - artist.approved) : 0;
  const odtGap = odt.required > 0 ? Math.max(0, odt.required - odt.approved) : 0;
  const artistRatio = artist.required > 0 ? artist.approved / artist.required : 1;
  const odtRatio = odt.required > 0 ? odt.approved / odt.required : 1;

  let behindLabel = "";
  if (artist.required > 0 && odt.required > 0) {
    if (artistRatio < odtRatio) {
      behindLabel = `אומנים מאחור ב-${artistGap} מאושרים`;
    } else if (odtRatio < artistRatio) {
      behindLabel = `ODT מאחור ב-${odtGap} מאושרים`;
    } else if (artistGap > odtGap) {
      behindLabel = `אומנים מאחור ב-${artistGap} מאושרים`;
    } else if (odtGap > artistGap) {
      behindLabel = `ODT מאחור ב-${odtGap} מאושרים`;
    }
  }

  return (
    <p className="text-[11px] text-gray-500 leading-snug">
      {parts.join(" · ")}
      {behindLabel ? ` · ${behindLabel}` : ""}
    </p>
  );
}

function StatusBadge({ status }: { status: string }) {
  const colorMap: Record<string, string> = {
    "בתהליך שיבוץ": "bg-blue-100 text-blue-700 border-blue-200",
    "סגירת קבלת מועמדויות": "bg-orange-100 text-orange-700 border-orange-200",
    "הסתיים השיבוץ": "bg-green-100 text-green-700 border-green-200",
    "בוטל": "bg-red-100 text-red-700 border-red-200",
  };

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${
        colorMap[status] || "bg-gray-100 text-gray-600 border-gray-200"
      }`}
    >
      {status || "לא ידוע"}
    </span>
  );
}

type AssignableArtist = { id: string; name: string; phone: string; registrationRoles: Array<"אומן" | "ODT"> };

function normalizePhone(phone: string): string {
  let p = (phone || "").replace(/[\s\-\(\)\.]/g, "");
  p = p.replace(/^\+972/, "0").replace(/^972/, "0");
  return p;
}

function AssignArtistControls({
  orderId,
  onRefresh,
}: {
  orderId: string;
  onRefresh: () => Promise<void>;
}) {
  const [artists, setArtists] = useState<AssignableArtist[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [selectedArtistId, setSelectedArtistId] = useState<string>("");
  const [assignRole, setAssignRole] = useState<"אומן" | "ODT" | "">("");
  const [orderNeeds, setOrderNeeds] = useState<{ artist: boolean; odt: boolean }>({ artist: true, odt: false });
  const [assigning, setAssigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (!modalOpen) {
      setSearchQuery("");
      return;
    }

    let cancelled = false;
    async function load() {
      setOptionsLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/admin/assignable-artists?orderId=${encodeURIComponent(orderId)}`);
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "שגיאה בטעינת האומנים");
          return;
        }
        const raw: AssignableArtist[] = Array.isArray(data.artists)
          ? data.artists.map((a: any) => ({
              id: String(a.id),
              name: String(a.name),
              phone: String(a.phone || ""),
              registrationRoles: Array.isArray(a.registrationRoles) ? a.registrationRoles : ["אומן"],
            }))
          : [];
        if (data.orderNeeds) setOrderNeeds({ artist: !!data.orderNeeds.artist, odt: !!data.orderNeeds.odt });

        // Deduplicate by normalized phone
        const seen = new Set<string>();
        const deduped = raw.filter((a) => {
          const normalized = normalizePhone(a.phone);
          if (!normalized || normalized.length < 7) return true;
          if (seen.has(normalized)) return false;
          seen.add(normalized);
          return true;
        });

        if (cancelled) return;
        setArtists(deduped);
        setSelectedArtistId((prev) =>
          prev && deduped.some((a) => a.id === prev) ? prev : deduped[0]?.id ?? ""
        );
      } catch {
        if (!cancelled) setError("שגיאת רשת בטעינת האומנים");
      } finally {
        if (!cancelled) setOptionsLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [modalOpen, orderId]);

  const filteredArtists = searchQuery.trim()
    ? artists.filter((a) => {
        const q = searchQuery.trim();
        if (a.name.includes(q)) return true;
        const normalizedQ = normalizePhone(q);
        return normalizedQ.length >= 3 && normalizePhone(a.phone).includes(normalizedQ);
      })
    : artists;

  async function handleAssign() {
    if (!selectedArtistId) return;
    setAssigning(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, artistId: selectedArtistId, role: assignRole || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "שגיאה בשיבוץ");
        return;
      }
      setModalOpen(false);
      // השיבוץ הצליח; כשל ברענון לא צריך להיראות כמו כשל בשיבוץ
      await onRefresh().catch((err) => console.error("refresh after assign failed", err));
    } catch {
      setError("שגיאת רשת בשיבוץ");
    } finally {
      setAssigning(false);
    }
  }

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h4 className="text-sm font-semibold text-gray-700">שיבוץ אומן</h4>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setModalOpen(true);
          }}
          disabled={assigning}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          שיבוץ ידני
        </button>
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-gray-200 flex flex-col"
            style={{ maxHeight: "80vh" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4 border-b border-gray-100 flex-shrink-0">
              <div>
                <h4 className="text-lg font-semibold text-gray-900">שיבוץ ידני</h4>
                <p className="text-sm text-gray-500 mt-0.5">בחר אומן פעיל לשיבוץ להזמנה</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                aria-label="סגור"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-4 flex flex-col gap-3 overflow-hidden flex-1 min-h-0">
              {error && (
                <p className="text-sm text-red-600 bg-red-50 border border-red-100 px-3 py-2 rounded-lg">{error}</p>
              )}

              {optionsLoading ? (
                <div className="flex flex-col items-center justify-center py-14 gap-3">
                  <svg className="w-8 h-8 text-blue-400 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  <p className="text-sm text-gray-400">טוען רשימת אומנים...</p>
                </div>
              ) : artists.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-10">אין אומנים פעילים זמינים לשיבוץ להזמנה הזו.</p>
              ) : (
                <>
                  {/* Search */}
                  <div className="relative flex-shrink-0">
                    <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
                      <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                      </svg>
                    </div>
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="חיפוש לפי שם או טלפון..."
                      className="w-full border border-gray-200 rounded-xl pr-9 pl-4 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      autoFocus
                    />
                  </div>

                  {/* Artist list */}
                  <div className="overflow-y-auto flex-1 -mx-1 px-1">
                    {filteredArtists.length === 0 ? (
                      <p className="text-sm text-gray-400 text-center py-8">לא נמצאו תוצאות</p>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredArtists.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => setSelectedArtistId(a.id)}
                            className={`w-full text-right px-3 py-2.5 rounded-xl flex items-center gap-3 transition-colors ${
                              selectedArtistId === a.id
                                ? "bg-blue-50 border border-blue-200"
                                : "hover:bg-gray-50 border border-transparent"
                            }`}
                          >
                            <div
                              className={`w-2.5 h-2.5 rounded-full flex-shrink-0 border-2 transition-colors ${
                                selectedArtistId === a.id
                                  ? "bg-blue-500 border-blue-500"
                                  : "bg-white border-gray-300"
                              }`}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium text-gray-800 truncate">{a.name}</div>
                              {a.phone && (
                                <div className="text-xs text-gray-400 truncate mt-0.5">{a.phone}</div>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-gray-400 text-center flex-shrink-0">
                    {filteredArtists.length !== artists.length
                      ? `${filteredArtists.length} מתוך ${artists.length} אומנים`
                      : `${artists.length} אומנים`}
                  </p>
                </>
              )}
            </div>

            {/* בחירת תפקיד — רק כשהאומן הוא אומן+ODT וההזמנה צריכה את שניהם */}
            {(() => {
              const selected = artists.find((a) => a.id === selectedArtistId);
              const needsChoice =
                !!selected && selected.registrationRoles.length > 1 && orderNeeds.artist && orderNeeds.odt;
              if (!needsChoice) return null;
              return (
                <div className="px-6 pb-3 flex-shrink-0">
                  <p className="text-xs text-gray-500 mb-1.5">לשבץ כ:</p>
                  <div className="grid grid-cols-2 gap-2">
                    {(["אומן", "ODT"] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setAssignRole(r)}
                        className={`py-2 rounded-xl text-sm font-medium border transition-colors ${
                          assignRole === r
                            ? r === "ODT"
                              ? "bg-violet-50 border-violet-300 text-violet-800"
                              : "bg-blue-50 border-blue-300 text-blue-800"
                            : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50"
                        }`}
                      >
                        {r === "ODT" ? "ODT" : "אומן"}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Footer */}
            <div className="flex gap-2 justify-end px-6 py-4 border-t border-gray-100 flex-shrink-0">
              <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">
                ביטול
              </button>
              <button
                type="button"
                onClick={handleAssign}
                disabled={
                  !selectedArtistId || assigning || optionsLoading || filteredArtists.length === 0 ||
                  (() => {
                    const s = artists.find((a) => a.id === selectedArtistId);
                    return !!s && s.registrationRoles.length > 1 && orderNeeds.artist && orderNeeds.odt && !assignRole;
                  })()
                }
                className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {assigning ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    משבץ...
                  </>
                ) : (
                  "שיבוץ"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OrderAccordion({
  order,
  onConfirm,
  onCancelRegistration,
  onRegistrationToggle,
  statusMode,
  onRefresh,
  whatsappGroupsEnabled,
}: {
  order: AdminOrder;
  whatsappGroupsEnabled: boolean;
  onCancelRegistration: (orderId: string, subitemId: string, tier: CancellationTier) => Promise<void>;
  statusMode: "candidacy" | "arrival";
  onRefresh: () => Promise<void>;
  onRegistrationToggle: (orderId: string, open: boolean) => Promise<void>;
  onConfirm: (
    orderId: string,
    subitemId: string,
    action: "confirm" | "reject",
    mode: "candidacy" | "arrival",
    force?: boolean
  ) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [checkingGroup, setCheckingGroup] = useState(false);
  const [groupCheckError, setGroupCheckError] = useState<string | null>(null);

  async function handleCheckGroup() {
    if (checkingGroup) return;
    setCheckingGroup(true);
    setGroupCheckError(null);
    try {
      const res = await fetch("/api/admin/whatsapp-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `שגיאת שרת (${res.status})`);
      await onRefresh();
    } catch (err) {
      setGroupCheckError(err instanceof Error ? err.message : "שגיאה בבדיקת הקבוצה");
    } finally {
      setCheckingGroup(false);
    }
  }
  const [togglingRegistration, setTogglingRegistration] = useState(false);
  const [confirmRegistrationToggle, setConfirmRegistrationToggle] = useState(false);
  const [cancelEventOpen, setCancelEventOpen] = useState(false);
  const [cancelEventTier, setCancelEventTier] = useState<CancellationTier>("none");
  const [cancellingEvent, setCancellingEvent] = useState(false);
  const [categoryView, setCategoryView] = useState<CategoryView>("all");
  const titleParts = [order.location, formatDateDDMMYYYY(order.date)].filter(Boolean);
  const orderTitle = titleParts.length > 0 ? titleParts.join(" | ") : order.name;
  const isRegistrationClosed = order.status === "הסתיים השיבוץ";
  const isCancelled = order.status.includes("בוטל");

  async function handleDownloadExcel(e: React.MouseEvent) {
    e.stopPropagation();
    if (downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(`/api/admin/orders/export?orderId=${order.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה");

      const wb = XLSX.utils.book_new();
      const ws_data: (string | number)[][] = [];

      // Event info rows
      ws_data.push(["שם אירוע", order.name]);
      ws_data.push(["תאריך", formatDate(order.date)]);
      if (order.location) ws_data.push(["מיקום", order.location]);
      if (order.activityHours) ws_data.push(["שעות פעילות", order.activityHours]);
      ws_data.push(["סטטוס", order.status]);
      ws_data.push(["אומנים נדרשים", order.requiredCount]);
      ws_data.push(["אומנים הגישו מועמדות", order.assignedCount]);
      ws_data.push([
        "אומנים אושרו",
        countApprovedByRole(order.subitems, "אומן", statusMode),
      ]);
      ws_data.push(["ODT נדרשים", order.requiredOdtCount]);
      ws_data.push(["ODT הגישו מועמדות", order.odtRegisteredCount]);
      ws_data.push([
        "ODT אושרו",
        countApprovedByRole(order.subitems, "ODT", statusMode),
      ]);
      ws_data.push([]);
      // Header row
      ws_data.push(["שם", "טלפון", "תפקיד", "סטטוס מועמדות", "סטטוס הגעה"]);
      // Registrant rows
      for (const r of data.registrants ?? []) {
        ws_data.push([r.name, r.phone, r.role, r.candidacyStatus, r.attendanceStatus]);
      }

      const ws = XLSX.utils.aoa_to_sheet(ws_data);
      ws["!cols"] = [{ wch: 20 }, { wch: 16 }, { wch: 14 }, { wch: 16 }, { wch: 14 }];
      XLSX.utils.book_append_sheet(wb, ws, "נרשמים");

      const safeTitle = orderTitle.replace(/[\/\\:*?"<>|]/g, "_");
      XLSX.writeFile(wb, `${safeTitle}.xlsx`);
    } catch (err) {
      alert("שגיאה בהורדת האקסל: " + (err instanceof Error ? err.message : "שגיאה לא ידועה"));
    } finally {
      setDownloading(false);
    }
  }

  const approvedForCancel = order.subitems.filter((s) => isCandidacyApproved(s.candidacyStatus)).length;
  // ביטול אירוע: לאירועים עתידיים, ועד שבוע אחרי — כדי לתעד גם ביטול של הרגע האחרון בדיעבד
  const canCancelEvent = (() => {
    if (isCancelled) return false;
    const d = parseDateOnly(order.date);
    if (!d) return true;
    const weekAgo = new Date();
    weekAgo.setHours(0, 0, 0, 0);
    weekAgo.setDate(weekAgo.getDate() - 7);
    return d >= weekAgo;
  })();
  const cancelSuggestion = suggestCancellationTier(order.date, order.activityHours);

  function openCancelEvent(e: React.MouseEvent) {
    e.stopPropagation();
    if (cancellingEvent || isCancelled) return;
    setCancelEventTier(cancelSuggestion?.tier ?? "none");
    setCancelEventOpen(true);
  }

  async function confirmCancelEvent() {
    if (cancellingEvent) return;
    setCancellingEvent(true);
    try {
      const res = await fetch("/api/admin/cancel-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, tier: cancelEventTier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `שגיאת שרת (${res.status})`);
      setCancelEventOpen(false);
      await onRefresh().catch((err) => console.error("refresh after cancel-event failed", err));
    } catch (err) {
      alert(err instanceof Error ? err.message : "שגיאה בביטול האירוע");
    } finally {
      setCancellingEvent(false);
    }
  }

  function handleRegistrationToggleClick(e: React.MouseEvent) {
    e.stopPropagation();
    if (togglingRegistration || isCancelled) return;
    setConfirmRegistrationToggle(true);
  }

  async function handleRegistrationToggleConfirm() {
    if (togglingRegistration || isCancelled) return;
    setTogglingRegistration(true);
    try {
      await onRegistrationToggle(order.id, isRegistrationClosed);
      setConfirmRegistrationToggle(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : "שגיאה בעדכון סטטוס ההרשמה");
    } finally {
      setTogglingRegistration(false);
    }
  }

  const registrants: Registrant[] = order.subitems
    .filter((sub) => statusMode !== "arrival" || isCandidacyApproved(sub.candidacyStatus))
    .map((sub) => ({
      id: sub.id,
      name: sub.name,
      role: sub.role,
      artistType: sub.artistType,
      attendanceStatus: sub.attendanceStatus,
      candidacyStatus: sub.candidacyStatus,
      hasCandidacyDateConflict: sub.hasCandidacyDateConflict,
      candidacyDateConflictMessage: sub.candidacyDateConflictMessage,
      groupStatus: whatsappGroupsEnabled ? sub.groupStatus ?? "" : undefined,
    }));
  const approvedForGroup = order.subitems.filter((s) => isCandidacyApproved(s.candidacyStatus)).length;

  const artistApplied = countRegisteredByRole(order.subitems, "אומן");
  const odtApplied = countRegisteredByRole(order.subitems, "ODT");
  const artistApproved = countApprovedByRole(order.subitems, "אומן", statusMode);
  const odtApproved = countApprovedByRole(order.subitems, "ODT", statusMode);

  const badgeRole: "אומן" | "ODT" | null =
    categoryView === "artist" ? "אומן" : categoryView === "odt" ? "ODT" : null;

  const pendingCount = countPendingByRole(order.subitems, badgeRole, statusMode);
  const blockedByDateConflictCount = countBlockedByRole(
    order.subitems,
    badgeRole,
    statusMode
  );

  const showArtistRow =
    order.requiredCount > 0 && (categoryView === "all" || categoryView === "artist");
  const showOdtRow =
    order.requiredOdtCount > 0 && (categoryView === "all" || categoryView === "odt");

  return (
    <div className={`bg-white rounded-xl overflow-hidden transition-colors ${
      pendingCount > 0
        ? "border border-orange-200 hover:border-orange-300"
        : "border border-gray-200 hover:border-gray-300"
    }`}>
      {/* Order header - clickable */}
      <div
        className="w-full text-right p-5 hover:bg-gray-50 transition-colors cursor-pointer"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <h3 className="font-semibold text-gray-900 text-base">
                {orderTitle}
              </h3>
              <StatusBadge status={order.status} />
              {pendingCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-700 border border-orange-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                  {pendingCount} ממתינים לאישור
                </span>
              )}
              {blockedByDateConflictCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800 border border-yellow-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-yellow-500" />
                  {blockedByDateConflictCount} חסומים בגלל תאריך
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500 mb-3">
              {order.date && (
                <span className="flex items-center gap-1">
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                    />
                  </svg>
                  {formatDate(order.date)}
                </span>
              )}
              {order.location && (
                <span className="flex items-center gap-1">
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                    />
                  </svg>
                  {order.location}
                </span>
              )}
              {order.activityHours && (
                <span className="flex items-center gap-1">
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  {order.activityHours}
                </span>
              )}
            </div>

            {/* Progress */}
            {(order.requiredCount > 0 || order.requiredOdtCount > 0) && (
              <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
                <CategoryViewTabs value={categoryView} onChange={setCategoryView} />
                <div className="space-y-3">
                  {showArtistRow && (
                    <AdminRoleProgress
                      roleLabel="אומנים"
                      required={order.requiredCount}
                      applied={artistApplied}
                      approved={artistApproved}
                      variant="artist"
                    />
                  )}
                  {showOdtRow && (
                    <AdminRoleProgress
                      roleLabel="ODT"
                      required={order.requiredOdtCount}
                      applied={odtApplied}
                      approved={odtApproved}
                      variant="odt"
                    />
                  )}
                </div>
                {categoryView === "all" && (
                  <CategoryCompareSummary
                    artist={{
                      required: order.requiredCount,
                      applied: artistApplied,
                      approved: artistApproved,
                    }}
                    odt={{
                      required: order.requiredOdtCount,
                      applied: odtApplied,
                      approved: odtApproved,
                    }}
                  />
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-2 flex-shrink-0">
            {!isCancelled && (
              <button
                onClick={handleRegistrationToggleClick}
                disabled={togglingRegistration}
                title={isRegistrationClosed ? "פתח הרשמה" : "סגור הרשמה"}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
                  isRegistrationClosed
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {togglingRegistration ? (
                  <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                ) : isRegistrationClosed ? (
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                ) : (
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                )}
                {isRegistrationClosed ? "פתח הרשמה" : "סגור הרשמה"}
              </button>
            )}
            {canCancelEvent && (
              <button
                onClick={openCancelEvent}
                disabled={cancellingEvent}
                title="ביטול האירוע לפי מדיניות הביטולים"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100 transition-colors disabled:opacity-50"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <circle cx="12" cy="12" r="9" strokeWidth={2} />
                  <path strokeLinecap="round" strokeWidth={2} d="M5.6 5.6l12.8 12.8" />
                </svg>
                ביטול אירוע
              </button>
            )}
            <button
              onClick={handleDownloadExcel}
              disabled={downloading}
              title="הורדת אקסל"
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-green-50 text-green-700 border border-green-200 hover:bg-green-100 transition-colors disabled:opacity-50"
            >
              {downloading ? (
                <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              ) : (
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
              )}
              אקסל
            </button>
            <svg
              className={`w-5 h-5 text-gray-400 transition-transform duration-200 ${
                expanded ? "rotate-180" : ""
              }`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 9l-7 7-7-7"
              />
            </svg>
          </div>
        </div>
      </div>

      {/* Registrants list */}
      {expanded && (
        <div className="border-t border-gray-100 px-5 py-3">
          {whatsappGroupsEnabled && order.hasWhatsappGroup && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-3 py-2 rounded-xl bg-green-50 border border-green-100 text-sm">
              <span className="text-green-800 font-medium">
                קבוצת וואטסאפ: {order.groupMemberCount ?? "?"} מתוך {approvedForGroup} מאושרים בקבוצה
              </span>
              <button
                type="button"
                onClick={handleCheckGroup}
                disabled={checkingGroup}
                className="text-green-700 font-semibold hover:underline disabled:opacity-50"
              >
                {checkingGroup ? "בודק..." : "בדוק עכשיו"}
              </button>
              {groupCheckError && <span className="w-full text-xs text-red-600">{groupCheckError}</span>}
            </div>
          )}
          {statusMode === "candidacy" && (
            <AssignArtistControls
              orderId={order.id}
              onRefresh={onRefresh}
            />
          )}
          <RegistrantsList
            orderId={order.id}
            registrants={registrants}
            statusMode={statusMode}
            onConfirm={(subitemId, action, force) => onConfirm(order.id, subitemId, action, statusMode, force)}
            onCancel={(subitemId, tier) => onCancelRegistration(order.id, subitemId, tier)}
          />
        </div>
      )}

      {cancelEventOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={() => !cancellingEvent && setCancelEventOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-gray-200 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-base font-semibold text-gray-900 mb-1">ביטול האירוע</h4>
            <p className="text-sm text-gray-600 mb-4">
              {orderTitle}
              {cancelSuggestion && (
                <span className="block text-xs text-gray-500 mt-1">
                  {cancelSuggestion.hoursUntilStart > 0
                    ? `נותרו כ-${Math.round(cancelSuggestion.hoursUntilStart)} שעות עד תחילת האירוע — הסוג סומן בהתאם, ניתן לשנות.`
                    : "מועד תחילת האירוע כבר עבר — הסוג סומן בהתאם, ניתן לשנות."}
                </span>
              )}
            </p>
            <div className="space-y-2 mb-4">
              {CANCELLATION_TIERS.map((tier) => (
                <label
                  key={tier}
                  className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                    cancelEventTier === tier ? "border-violet-300 bg-violet-50" : "border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <input
                    type="radio"
                    name={`cancel-tier-${order.id}`}
                    className="mt-1"
                    checked={cancelEventTier === tier}
                    onChange={() => setCancelEventTier(tier)}
                  />
                  <span>
                    <span className="block text-sm font-semibold text-gray-900">{CANCELLATION_LABELS[tier]}</span>
                    <span className="block text-xs text-gray-500">{CANCELLATION_DESCRIPTIONS[tier]}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 mb-5">
              {approvedForCancel > 0
                ? `${approvedForCancel} מאושרים (אומנים ו-ODT) יסומנו "${CANCELLATION_LABELS[cancelEventTier]}", וההזמנה תעבור ל"אירוע בוטל".`
                : 'אין מאושרים באירוע. ההזמנה תעבור ל"אירוע בוטל".'}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setCancelEventOpen(false)}
                disabled={cancellingEvent}
                className="btn-secondary text-sm disabled:opacity-50"
              >
                חזרה
              </button>
              <button
                type="button"
                onClick={confirmCancelEvent}
                disabled={cancellingEvent}
                className="text-sm disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2 rounded-xl font-medium text-white bg-violet-600 hover:bg-violet-700 transition-colors"
              >
                {cancellingEvent ? "מבטל..." : "בטל את האירוע"}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRegistrationToggle && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={() => !togglingRegistration && setConfirmRegistrationToggle(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-sm border border-gray-200 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-base font-semibold text-gray-900 mb-2">
              {isRegistrationClosed ? "פתיחת הרשמה" : "סגירת הרשמה"}
            </h4>
            <p className="text-sm text-gray-600 leading-relaxed mb-6">
              {isRegistrationClosed
                ? "האם אתה בטוח שברצונך לפתוח את ההרשמה לאירוע זה?"
                : "האם אתה בטוח שברצונך לסגור את ההרשמה לאירוע זה?"}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setConfirmRegistrationToggle(false)}
                disabled={togglingRegistration}
                className="btn-secondary text-sm disabled:opacity-50"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={handleRegistrationToggleConfirm}
                disabled={togglingRegistration}
                className={`text-sm disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2 rounded-xl font-medium text-white transition-colors ${
                  isRegistrationClosed
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-slate-700 hover:bg-slate-800"
                }`}
              >
                {togglingRegistration ? "מעדכן..." : isRegistrationClosed ? "פתח הרשמה" : "סגור הרשמה"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 5 }).map((_, i) => (
        <div
          key={i}
          className="bg-white rounded-xl border border-gray-200 p-5 animate-pulse"
        >
          <div className="flex justify-between mb-3">
            <div className="space-y-2 flex-1">
              <div className="h-5 bg-gray-200 rounded w-1/2" />
              <div className="h-4 bg-gray-100 rounded w-1/3" />
            </div>
            <div className="h-5 bg-gray-200 rounded w-16" />
          </div>
          <div className="h-1.5 bg-gray-100 rounded" />
        </div>
      ))}
    </div>
  );
}

type FilterMode = "relevant" | "needs_confirmation" | "all";
type TimeFilterMode = "future" | "past" | "all";
type StatusMode = "candidacy" | "arrival";

function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; badge?: number }[];
}) {
  return (
    <div className="inline-flex p-1 bg-gray-100 rounded-xl gap-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
            value === option.value
              ? "bg-white text-gray-900 shadow-sm"
              : "text-gray-500 hover:text-gray-700"
          }`}
        >
          {option.label}
          {option.badge != null && option.badge > 0 && (
            <span
              className={`mr-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                value === option.value ? "bg-gray-100 text-gray-700" : "bg-gray-200/80 text-gray-600"
              }`}
            >
              {option.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function parseDateOnly(dateStr: string): Date | null {
  if (!dateStr) return null;
  const match = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return new Date(`${match[1]}-${match[2]}-${match[3]}`);
}

function isUpcoming(dateStr: string, days = 14): boolean {
  const eventDate = parseDateOnly(dateStr);
  if (!eventDate) return false;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() + days);
  return eventDate >= now && eventDate <= cutoff;
}

function matchesTimeFilter(dateStr: string, mode: TimeFilterMode): boolean {
  if (mode === "all") return true;
  const eventDate = parseDateOnly(dateStr);
  if (!eventDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return mode === "past" ? eventDate < today : eventDate >= today;
}

function isCandidacyApproved(candidacyStatus?: string): boolean {
  return (candidacyStatus ?? "") === "מאושר";
}

function hasPendingConfirmation(
  order: AdminOrder,
  mode: "candidacy" | "arrival"
): boolean {
  return order.subitems.some((s) => {
    if (mode === "arrival") {
      if (!isCandidacyApproved(s.candidacyStatus)) return false;
      const cur = s.attendanceStatus;
      return cur !== "מאושר" && cur !== "נדחה" && !isCancelledAttendance(cur);
    }
    const cur = s.candidacyStatus ?? "";
    if (s.hasCandidacyDateConflict) return false;
    return cur !== "מאושר" && cur !== "נדחה";
  });
}

function normalizeArtistNameKey(name: string): string {
  return (name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function getSubitemArtistConflictKey(sub: AdminOrder["subitems"][number]): string {
  const artistId = sub.linkedArtistIds[0];
  if (artistId) return `id:${artistId}`;
  const nameKey = normalizeArtistNameKey(sub.name);
  if (!nameKey) return "";
  return `name:${nameKey}`;
}

function toDateOnlyKey(dateStr: string): string {
  const match = (dateStr || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function recomputeCandidacyDateConflicts(orders: AdminOrder[]): AdminOrder[] {
  const approvedIndex = new Map<string, { orderId: string }[]>();

  for (const order of orders) {
    const dateKey = toDateOnlyKey(order.date);
    if (!dateKey) continue;
    for (const sub of order.subitems) {
      if ((sub.candidacyStatus ?? "") !== "מאושר") continue;
      const artistKey = getSubitemArtistConflictKey(sub);
      if (!artistKey) continue;
      const key = `${artistKey}::${dateKey}`;
      const list = approvedIndex.get(key) ?? [];
      list.push({ orderId: order.id });
      approvedIndex.set(key, list);
    }
  }

  return orders.map((order) => {
    const dateKey = toDateOnlyKey(order.date);
    if (!dateKey) return order;
    return {
      ...order,
      subitems: order.subitems.map((sub) => {
        const artistKey = getSubitemArtistConflictKey(sub);
        if (!artistKey) {
          return {
            ...sub,
            hasCandidacyDateConflict: false,
            candidacyDateConflictMessage: "",
          };
        }
        const key = `${artistKey}::${dateKey}`;
        const conflict = (approvedIndex.get(key) ?? []).some((entry) => entry.orderId !== order.id);
        return {
          ...sub,
          hasCandidacyDateConflict: conflict,
          candidacyDateConflictMessage: conflict ? "אושר לאירוע באותו תאריך" : "",
        };
      }),
    };
  });
}

export default function AdminClient({ user, whatsappGroupsEnabled = false }: AdminClientProps) {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>("relevant");
  const [timeFilterMode, setTimeFilterMode] = useState<TimeFilterMode>("future");
  const [searchQuery, setSearchQuery] = useState("");
  const searchParams = useSearchParams();
  const statusMode: StatusMode = searchParams.get("mode") === "arrival" ? "arrival" : "candidacy";

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/orders");
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "שגיאה בטעינת הזמנות");
        return;
      }

      setOrders(data.orders);
    } catch {
      setError("שגיאת רשת. בדוק את החיבור לאינטרנט.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // רענון שקט של הזמנה אחת: מחליף רק אותה ברשימה, בלי שלד טעינה ובלי לסגור כרטיסים פתוחים
  const refreshOrder = useCallback(async (orderId: string) => {
    const res = await fetch(`/api/admin/orders?orderId=${encodeURIComponent(orderId)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.order) {
      throw new Error(data.error || "שגיאה ברענון ההזמנה");
    }
    setOrders((prev) =>
      recomputeCandidacyDateConflicts(prev.map((o) => (o.id === orderId ? data.order : o)))
    );
  }, []);

  // שלד הטעינה רק בטעינה הראשונה; רענון ידני משאיר את הרשימה במקומה
  const initialLoading = loading && orders.length === 0;

  async function handleCancelRegistration(orderId: string, subitemId: string, tier: CancellationTier) {
    const res = await fetch("/api/admin/confirm", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, subitemId, action: "cancel", mode: "arrival", tier }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `שגיאת שרת (${res.status})`);
    const label = CANCELLATION_LABELS[tier];
    setOrders((prev) =>
      prev.map((order) =>
        order.id !== orderId
          ? order
          : { ...order, subitems: order.subitems.map((s) => (s.id === subitemId ? { ...s, attendanceStatus: label } : s)) }
      )
    );
  }

  async function handleConfirm(
    orderId: string,
    subitemId: string,
    action: "confirm" | "reject",
    mode: "candidacy" | "arrival",
    force?: boolean
  ) {
    const res = await fetch("/api/admin/confirm", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, subitemId, action, mode, force: force || undefined }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "שגיאה בעדכון הסטטוס");
    }

    setOrders((prev) => {
      const updated = prev.map((order) => {
        if (order.id !== orderId) return order;

        const updatedSubitems = order.subitems.map((sub) =>
          sub.id === subitemId
            ? {
                ...sub,
                attendanceStatus:
                  mode === "arrival" ? (action === "confirm" ? "מאושר" : "נדחה") : sub.attendanceStatus,
                candidacyStatus:
                  mode === "candidacy" ? (action === "confirm" ? "מאושר" : "נדחה") : sub.candidacyStatus,
              }
            : sub
        );

        return { ...order, subitems: updatedSubitems };
      });

      return recomputeCandidacyDateConflicts(updated);
    });
  }

  async function handleRegistrationToggle(orderId: string, open: boolean) {
    const res = await fetch("/api/admin/registration", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, open }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "שגיאה בעדכון סטטוס ההרשמה");
    }

    setOrders((prev) =>
      prev.map((order) =>
        order.id === orderId ? { ...order, status: data.status } : order
      )
    );
  }

  // Filter and search
  const filteredOrders = orders
    .filter((order) => {
      if (!matchesTimeFilter(order.date, timeFilterMode)) return false;

      const matchesSearch =
        !searchQuery ||
        order.name.includes(searchQuery) ||
        order.location.includes(searchQuery) ||
        (order.activityHours ?? "").includes(searchQuery);
      if (!matchesSearch) return false;

      if (filterMode === "relevant") {
        if (order.status.includes("בוטל")) return false;
        return hasPendingConfirmation(order, statusMode) || isUpcoming(order.date);
      }
      if (filterMode === "needs_confirmation") {
        if (order.status.includes("בוטל")) return false;
        return hasPendingConfirmation(order, statusMode);
      }
      return true; // "all"
    })
    .sort((a, b) => {
      const aDate = parseDateOnly(a.date);
      const bDate = parseDateOnly(b.date);
      if (aDate && bDate) return aDate.getTime() - bDate.getTime();
      if (aDate) return -1;
      if (bDate) return 1;
      return a.name.localeCompare(b.name, "he");
    });

  const pendingCount = orders.filter(
    (o) =>
      !o.status.includes("בוטל") &&
      matchesTimeFilter(o.date, timeFilterMode) &&
      hasPendingConfirmation(o, statusMode)
  ).length;
  const relevantCount = orders.filter(
    (o) =>
      !o.status.includes("בוטל") &&
      matchesTimeFilter(o.date, timeFilterMode) &&
      (hasPendingConfirmation(o, statusMode) || isUpcoming(o.date))
  ).length;
  const pageTitle = statusMode === "arrival" ? "אישור הגעה" : "אישור מועמדות";
  const pageSubtitle =
    statusMode === "arrival"
      ? "אישור נוכחות למועמדויות שאושרו"
      : "סקירה ואישור מועמדויות חדשות";

  return (
    <div className="min-h-screen bg-gray-50">
      <NavBar userName={user.name} userRole={user.role} userId={user.id} adminMode={statusMode} />

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        {/* Header */}
        <div className="mb-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{pageTitle}</h1>
              <p className="text-sm text-gray-500 mt-1">{pageSubtitle}</p>
              {!initialLoading && pendingCount > 0 && (
                <p className="text-xs text-orange-600 mt-2 font-medium">
                  {pendingCount} הזמנות ממתינות לטיפול
                </p>
              )}
            </div>
            <button
              onClick={fetchOrders}
              disabled={loading}
              title="רענן"
              className="mt-1 p-2 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-white border border-transparent hover:border-gray-200 transition-all disabled:opacity-40"
            >
              <svg
                className={`w-5 h-5 ${loading ? "animate-spin" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
            </button>
          </div>

        </div>

        {/* Filters */}
        {!initialLoading && orders.length > 0 && (
          <div className="mb-5 bg-white border border-gray-200 rounded-2xl p-4 space-y-3 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <SegmentedControl
                value={timeFilterMode}
                onChange={setTimeFilterMode}
                options={[
                  { value: "future", label: "עתידי" },
                  { value: "past", label: "עבר" },
                  { value: "all", label: "הכל" },
                ]}
              />
              <SegmentedControl
                value={filterMode}
                onChange={setFilterMode}
                options={[
                  { value: "relevant", label: "רלוונטי", badge: relevantCount },
                  { value: "needs_confirmation", label: "ממתין", badge: pendingCount },
                  { value: "all", label: "הכל" },
                ]}
              />
            </div>
            <div className="relative">
              <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
                <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש לפי שם או מיקום..."
                className="w-full border border-gray-100 rounded-xl pr-10 pl-4 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-gray-50"
              />
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-2xl text-red-600 flex items-center gap-3">
            <svg
              className="w-5 h-5 flex-shrink-0 mt-0.5"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            <p>{error}</p>
          </div>
        )}

        {/* Orders list */}
        {initialLoading ? (
          <LoadingSkeleton />
        ) : filteredOrders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="w-20 h-20 bg-gray-100 rounded-3xl flex items-center justify-center mb-5">
              <svg className="w-10 h-10 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-gray-600 mb-1">
              {filterMode === "relevant"
                ? timeFilterMode === "future"
                  ? "אין הזמנות עתידיות דחופות כרגע"
                  : "אין הזמנות עבר דחופות כרגע"
                : filterMode === "needs_confirmation"
                  ? "אין הזמנות הממתינות לאישור"
                  : searchQuery
                    ? "לא נמצאו הזמנות"
                    : timeFilterMode === "future"
                      ? "אין הזמנות עתידיות במערכת"
                      : "אין הזמנות עבר במערכת"}
            </h3>
            <p className="text-sm text-gray-400 max-w-xs">
              {filterMode === "relevant"
                ? timeFilterMode === "future"
                  ? "כל ההזמנות העתידיות המטופלות מוצגות"
                  : "לא נמצאו הזמנות עבר שעונות למסנן"
                : filterMode === "needs_confirmation"
                  ? "כל המועמדויות אושרו או נדחו"
                  : searchQuery
                    ? "נסה לשנות את מסנן החיפוש"
                    : timeFilterMode === "future"
                      ? "כרגע אין הזמנות מהיום והלאה"
                      : "כרגע אין הזמנות שחלף זמנן"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredOrders.map((order) => (
              <OrderAccordion
                key={order.id}
                order={order}
                onConfirm={handleConfirm}
                onRegistrationToggle={handleRegistrationToggle}
                onCancelRegistration={handleCancelRegistration}
                statusMode={statusMode}
                onRefresh={() => refreshOrder(order.id)}
                whatsappGroupsEnabled={whatsappGroupsEnabled}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
