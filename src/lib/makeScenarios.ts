/**
 * הדלקה וכיבוי של תרחישי Make שהאפליקציה מחליפה כשקבוצות הוואטסאפ פעילות:
 * "מאושר או נדחה לאירוע" (5244361) ו"עדכן מספר משתתפים בקבוצת ווצאפ" (5381642).
 */

const MAKE_API_TOKEN = process.env.MAKE_API_TOKEN?.trim() ?? "";
const MAKE_ZONE = process.env.MAKE_ZONE?.trim() || "eu1";
export const GROUP_SCENARIO_IDS = (process.env.MAKE_GROUP_SCENARIO_IDS ?? "5244361,5381642")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function isMakeConfigured(): boolean {
  return Boolean(MAKE_API_TOKEN);
}

async function makeCall<T>(path: string, method = "GET"): Promise<T> {
  if (!MAKE_API_TOKEN) throw new Error("MAKE_API_TOKEN לא מוגדר");
  const res = await fetch(`https://${MAKE_ZONE}.make.com/api/v2${path}`, {
    method,
    headers: { Authorization: `Token ${MAKE_API_TOKEN}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Make ${method} ${path} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export interface ScenarioState {
  id: string;
  name: string;
  isActive: boolean;
}

export async function getGroupScenarios(): Promise<ScenarioState[]> {
  return Promise.all(
    GROUP_SCENARIO_IDS.map(async (id) => {
      const r = await makeCall<{ scenario: { id: number; name: string; isActive: boolean } }>(`/scenarios/${id}`);
      return { id, name: r.scenario.name, isActive: r.scenario.isActive };
    })
  );
}

/** מדליק או מכבה את כל תרחישי הקבוצות. זורק אם אחד נכשל (אחרי שניסה את כולם). */
export async function setGroupScenariosActive(active: boolean): Promise<ScenarioState[]> {
  const errors: string[] = [];
  for (const id of GROUP_SCENARIO_IDS) {
    try {
      await makeCall(`/scenarios/${id}/${active ? "start" : "stop"}`, "POST");
    } catch (err) {
      // "already running/stopped" אינו כשל אמיתי — נבדוק מול המצב בסוף
      errors.push(`${id}: ${String(err)}`);
    }
  }
  const states = await getGroupScenarios();
  const wrong = states.filter((s) => s.isActive !== active);
  if (wrong.length > 0) {
    throw new Error(
      `לא הצלחתי ${active ? "להדליק" : "לכבות"} ב-Make: ${wrong.map((s) => s.name).join(", ")}${errors.length ? ` (${errors.join("; ")})` : ""}`
    );
  }
  return states;
}
