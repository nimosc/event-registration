"use client";

import { useEffect, useState } from "react";
import {
  CANCELLATION_DESCRIPTIONS,
  CANCELLATION_LABELS,
  CANCELLATION_TIERS,
  cancellationTierOf,
  type CancellationTier,
} from "@/lib/cancellation";

export interface Registrant {
  id: string;
  name: string;
  role: string;
  artistType: string;
  attendanceStatus: string;
  candidacyStatus?: string;
  hasCandidacyDateConflict?: boolean;
  candidacyDateConflictMessage?: string;
  /** סטטוס קבוצת הוואטסאפ; מוצג רק כשבדיקת הקבוצות פעילה */
  groupStatus?: string;
}

const GROUP_STATUS_STYLE: Record<string, string> = {
  "בקבוצה": "bg-green-50 text-green-700 border-green-200",
  "הוזמן לקבוצה": "bg-orange-50 text-orange-700 border-orange-200",
  "לא ניתן להוסיף": "bg-red-50 text-red-700 border-red-200",
  "לא בקבוצה": "bg-red-50 text-red-700 border-red-200",
  "הוצא מהקבוצה": "bg-gray-100 text-gray-600 border-gray-200",
};

function GroupStatusChip({ status }: { status: string }) {
  const label = status === "נוסף לקבוצת הווצאפ" ? "נוסף לקבוצה (לא נבדק)" : status || "לא נבדק";
  const style = GROUP_STATUS_STYLE[status] ?? "bg-gray-50 text-gray-500 border-gray-200";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border mt-0.5 ${style}`}>
      וואטסאפ: {label}
    </span>
  );
}

type StatusMode = "candidacy" | "arrival";

interface RegistrantsListProps {
  orderId: string;
  registrants: Registrant[];
  statusMode: StatusMode;
  onConfirm: (subitemId: string, action: "confirm" | "reject", force?: boolean) => Promise<void>;
  /** ביטול השתתפות לפי מדיניות הביטולים (רק באישור הגעה) */
  onCancel?: (subitemId: string, tier: CancellationTier) => Promise<void>;
}

function AttendanceBadge({ status }: { status: string }) {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-600 border border-amber-200">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
        ממתין לאישור
      </span>
    );
  }

  const colorMap: Record<string, string> = {
    "מאושר": "bg-emerald-50 text-emerald-700 border-emerald-200",
    "נדחה": "bg-red-50 text-red-600 border-red-200",
    [CANCELLATION_LABELS.paid400]: "bg-violet-50 text-violet-700 border-violet-200",
    [CANCELLATION_LABELS.full]: "bg-violet-50 text-violet-700 border-violet-200",
    [CANCELLATION_LABELS.none]: "bg-gray-100 text-gray-600 border-gray-300",
  };
  const dotMap: Record<string, string> = {
    "מאושר": "bg-emerald-500",
    "נדחה": "bg-red-500",
    [CANCELLATION_LABELS.paid400]: "bg-violet-500",
    [CANCELLATION_LABELS.full]: "bg-violet-500",
    [CANCELLATION_LABELS.none]: "bg-gray-400",
  };

  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${colorMap[status] || "bg-gray-50 text-gray-600 border-gray-200"}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dotMap[status] || "bg-gray-400"}`} />
      {status}
    </span>
  );
}

interface RegistrantRowProps {
  registrant: Registrant;
  onAction: (action: "confirm" | "reject", force?: boolean) => Promise<void>;
  onCancel?: (tier: CancellationTier) => Promise<void>;
  statusMode: StatusMode;
}

function RegistrantRow({ registrant, onAction, onCancel, statusMode }: RegistrantRowProps) {
  const [loading, setLoading] = useState<"confirm" | "reject" | "cancel" | null>(null);
  const [cancelMenuOpen, setCancelMenuOpen] = useState(false);
  const getCurrentValue = () =>
    statusMode === "candidacy" ? registrant.candidacyStatus ?? "" : registrant.attendanceStatus;
  const [currentStatus, setCurrentStatus] = useState(getCurrentValue);

  // If manager switches tabs, update badge to match the new meaning.
  // (Keep optimistic updates when action is in progress.)
  useEffect(() => {
    if (loading) return;
    setCurrentStatus(getCurrentValue());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusMode, registrant.attendanceStatus, registrant.candidacyStatus]);

  async function handleCancel(tier: CancellationTier) {
    if (!onCancel) return;
    setCancelMenuOpen(false);
    setLoading("cancel");
    try {
      await onCancel(tier);
      setCurrentStatus(CANCELLATION_LABELS[tier]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "שגיאה בביטול");
    } finally {
      setLoading(null);
    }
  }

  async function handleAction(action: "confirm" | "reject", force?: boolean) {
    setLoading(action);
    try {
      await onAction(action, force);
      setCurrentStatus(action === "confirm" ? "מאושר" : "נדחה");
    } finally {
      setLoading(null);
    }
  }

  const confirmBlockedByDateConflict =
    statusMode === "candidacy" && Boolean(registrant.hasCandidacyDateConflict);
  const shouldShowStatusBadge =
    !confirmBlockedByDateConflict || currentStatus === "מאושר";

  return (
    <div className="flex items-center justify-between py-3 border-b border-gray-50 last:border-0 gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
          <span className="text-blue-600 text-xs font-semibold">
            {registrant.name.charAt(0)}
          </span>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900 truncate">
            {registrant.name}
          </p>
          {registrant.artistType && (
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium mt-0.5 ${
              registrant.artistType === "ODT"
                ? "bg-purple-100 text-purple-700"
                : "bg-blue-100 text-blue-700"
            }`}>
              {registrant.artistType}
            </span>
          )}
          {registrant.groupStatus !== undefined && (
            <span className="ms-1"><GroupStatusChip status={registrant.groupStatus} /></span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 flex-shrink-0">
        {shouldShowStatusBadge && <AttendanceBadge status={currentStatus} />}
        {confirmBlockedByDateConflict && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-orange-50 text-orange-700 border border-orange-200">
            <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
            {registrant.candidacyDateConflictMessage || "אושר לאירוע באותו תאריך"}
          </span>
        )}

        <div className="flex gap-1">
          <button
            onClick={() => {
              // התנגשות תאריך: מותר למנהל לאשר בכל זאת, אחרי אזהרה מפורשת
              if (confirmBlockedByDateConflict) {
                const warning =
                  `⚠️ ${registrant.name} כבר ${registrant.candidacyDateConflictMessage || "מאושר לאירוע אחר באותו תאריך"}.\n\n` +
                  "לאשר אותו גם לאירוע הזה?";
                if (!window.confirm(warning)) return;
                handleAction("confirm", true);
                return;
              }
              handleAction("confirm");
            }}
            disabled={!!loading || currentStatus === "מאושר"}
            title={confirmBlockedByDateConflict ? `${registrant.candidacyDateConflictMessage || "מאושר לאירוע אחר באותו תאריך"} — ניתן לאשר בכל זאת` : "אשר"}
            className={`p-1.5 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              confirmBlockedByDateConflict ? "text-orange-600 hover:bg-orange-50" : "text-green-600 hover:bg-green-50"
            }`}
          >
            {loading === "confirm" ? (
              <svg
                className="animate-spin w-4 h-4"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            )}
          </button>

          {statusMode === "arrival" && onCancel && (
            <div className="relative">
              <button
                onClick={() => setCancelMenuOpen((v) => !v)}
                disabled={!!loading}
                title="ביטול לפי מדיניות הביטולים"
                className="p-1.5 rounded-lg text-violet-600 hover:bg-violet-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {loading === "cancel" ? (
                  <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <circle cx="12" cy="12" r="9" strokeWidth={2} />
                    <path strokeLinecap="round" strokeWidth={2} d="M5.6 5.6l12.8 12.8" />
                  </svg>
                )}
              </button>
              {cancelMenuOpen && (
                <div className="absolute left-0 top-full mt-1 z-20 w-64 rounded-xl border border-gray-200 bg-white shadow-lg p-1.5">
                  <p className="px-2 pt-1 pb-1.5 text-[11px] font-medium text-gray-500">ביטול השתתפות — לפי מדיניות הביטולים</p>
                  {CANCELLATION_TIERS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => handleCancel(tier)}
                      disabled={cancellationTierOf(currentStatus) === tier}
                      className="w-full text-right rounded-lg px-2 py-1.5 hover:bg-violet-50 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <span className="block text-xs font-semibold text-gray-900">{CANCELLATION_LABELS[tier]}</span>
                      <span className="block text-[11px] text-gray-500">{CANCELLATION_DESCRIPTIONS[tier]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            onClick={() => handleAction("reject")}
            disabled={!!loading || currentStatus === "נדחה"}
            title="דחה"
            className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {loading === "reject" ? (
              <svg
                className="animate-spin w-4 h-4"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function RegistrantsList({
  registrants,
  statusMode,
  onConfirm,
  onCancel,
}: RegistrantsListProps) {
  if (registrants.length === 0) {
    return (
      <div className="text-center py-6 text-gray-400 text-sm">
        {statusMode === "arrival" ? "אין מועמדויות מאושרות לאישור הגעה" : "אין נרשמים עדיין"}
      </div>
    );
  }

  return (
    <div className="divide-y divide-gray-50">
      {registrants.map((registrant) => (
        <RegistrantRow
          key={registrant.id}
          registrant={registrant}
          onAction={(action, force) => onConfirm(registrant.id, action, force)}
          onCancel={onCancel ? (tier) => onCancel(registrant.id, tier) : undefined}
          statusMode={statusMode}
        />
      ))}
    </div>
  );
}
