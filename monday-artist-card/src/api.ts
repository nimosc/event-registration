import type { CardData } from "../shared/types";
import { getSessionToken } from "./mondayClient";

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getSessionToken();
  const res = await fetch(path, { ...init, headers: { ...(init.headers ?? {}), Authorization: token } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `שגיאה (${res.status})`);
  return body;
}

export function loadCard(itemId: string): Promise<CardData> {
  return call<CardData>(`/api/artist-card?itemId=${encodeURIComponent(itemId)}`);
}

export interface Extracted {
  receiptNumber: string | null;
  amount: number | null;
  documentType: "receipt" | "payment_request" | "other" | null;
}

export function extractDocument(file: File): Promise<{ extracted: Extracted | null; token: string }> {
  const form = new FormData();
  form.append("file", file);
  return call(`/api/extract-document`, { method: "POST", body: form });
}

export function uploadDocument(params: {
  file: File;
  artistId: string;
  invoiceId: string;
  invoiceNumber: string;
  extractionToken: string;
}): Promise<{ success: true; documentLabel: string; flagged: string | null }> {
  const form = new FormData();
  form.append("file", params.file);
  form.append("artistId", params.artistId);
  form.append("invoiceId", params.invoiceId);
  form.append("invoiceNumber", params.invoiceNumber);
  form.append("extractionToken", params.extractionToken);
  return call(`/api/upload-document`, { method: "POST", body: form });
}
