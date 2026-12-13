export const MAX_THREADS_PER_USER = 100;
export const MAX_TURNS_PER_THREAD = 60;
export const MAX_THREAD_JSON_CHARS = 280000;
export const THREAD_TRASH_RETENTION_DAYS = 14;
const THREAD_TRASH_RETENTION_MS = THREAD_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export async function purgeExpiredThreads(db, now = Date.now()) {
  const cutoff = new Date(now - THREAD_TRASH_RETENTION_MS).toISOString();
  await db.prepare("DELETE FROM ai_threads WHERE deleted_at IS NOT NULL AND deleted_at <= ?").bind(cutoff).run();
}

export function sanitizeThreadInput(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
  if (!title || !Array.isArray(raw.turns) || raw.turns.length > MAX_TURNS_PER_THREAD) return null;
  const turns = raw.turns.map(sanitizeTurn);
  if (turns.some((turn) => !turn)) return null;
  const serialized = JSON.stringify(turns);
  if (serialized.length > MAX_THREAD_JSON_CHARS) return null;
  return { title, pinned: Boolean(raw.pinned), turns };
}

export function sanitizeTurn(raw) {
  if (!raw || typeof raw !== "object") return null;
  const question = typeof raw.question === "string" ? raw.question.trim().slice(0, 1000) : "";
  const answer = typeof raw.answer === "string" ? raw.answer.slice(0, 16000) : "";
  const quote = typeof raw.quote === "string" ? raw.quote.trim().slice(0, 360) : "";
  if (!question) return null;
  const sources = Array.isArray(raw.sources)
    ? raw.sources.slice(0, 6).map(sanitizeSource).filter(Boolean)
    : [];
  const followups = Array.isArray(raw.followups)
    ? raw.followups.filter((value) => typeof value === "string").slice(0, 3).map((value) => value.slice(0, 110))
    : [];
  const origins = new Set(["overview_8b", "reused_web", "reused_context", "brave_live", "pure_ai"]);
  return {
    question,
    ...(quote ? { quote } : {}),
    answer,
    sources,
    followups,
    sourceOrigin: origins.has(raw.sourceOrigin) ? raw.sourceOrigin : "pure_ai",
    usedBraveQuota: Boolean(raw.usedBraveQuota),
    webSearchPerformed: Boolean(raw.webSearchPerformed),
    elapsed: typeof raw.elapsed === "string" ? raw.elapsed.slice(0, 12) : ""
  };
}

function sanitizeSource(raw) {
  if (!raw || typeof raw !== "object") return null;
  try {
    const url = new URL(typeof raw.url === "string" ? raw.url : "");
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    let favicon = "";
    if (typeof raw.favicon === "string" && raw.favicon) {
      try {
        const parsedFavicon = new URL(raw.favicon);
        if (["https:", "http:"].includes(parsedFavicon.protocol)) favicon = parsedFavicon.toString();
      } catch {
        favicon = "";
      }
    }
    return {
      title: typeof raw.title === "string" ? raw.title.slice(0, 180) : "",
      url: url.toString(),
      description: typeof raw.description === "string" ? raw.description.slice(0, 420) : "",
      siteName: typeof raw.siteName === "string" ? raw.siteName.slice(0, 80) : "",
      favicon
    };
  } catch {
    return null;
  }
}

export function parseTurns(raw) {
  try {
    const turns = JSON.parse(raw);
    return Array.isArray(turns) ? turns.map(sanitizeTurn).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function threadSummary(row) {
  const turns = parseTurns(row.turns_json);
  return {
    id: row.id,
    title: row.title,
    pinned: Boolean(row.pinned),
    turnCount: turns.length,
    preview: turns.at(-1)?.question || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at || null
  };
}