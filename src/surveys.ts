// Satisfaction surveys: employees rate an event (or a quarter) with one of 4 faces, anonymously.
// One response per device per survey (random token in an HttpOnly cookie, stored hashed).
import { Body, Env, bump, clientIp, cookie, fail, int, json, limit, now, optId, optTime, randomToken, setCookie, sha256, str } from "./lib";
import { requireStaff } from "./auth";

const VOTER_COOKIE = "rasf_v";
const VOTER_MAX_AGE = 400 * 24 * 60 * 60;
export const RATINGS = [4, 3, 2, 1] as const; // 4 very happy, 3 happy, 2 satisfied, 1 not satisfied

interface SurveyRow { id: number; title: string; event_id: number | null; start_at: number | null; end_at: number | null; closed: number; created_at: number }

function windowOf(s: SurveyRow, t = now()): "open" | "before" | "after" | "closed" {
  if (s.closed) return "closed";
  if (s.start_at && t < s.start_at) return "before";
  if (s.end_at && t > s.end_at) return "after";
  return "open";
}

async function voterHash(req: Request): Promise<string | null> {
  const tok = cookie(req, VOTER_COOKIE);
  if (!tok || !/^[A-Za-z0-9_-]{20,100}$/.test(tok)) return null;
  return sha256(tok);
}

async function getSurvey(env: Env, id: number): Promise<SurveyRow> {
  const s = await env.DB.prepare("SELECT * FROM surveys WHERE id = ?").bind(id).first<SurveyRow>();
  if (!s) fail(404, "not_found", "التقييم غير موجود.");
  return s;
}

/** Surveys the employee page may show (client picks the one whose window is open now). */
export async function publicSurveys(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, start_at AS start, end_at AS end FROM surveys
     WHERE closed = 0 AND (end_at IS NULL OR end_at > ?) ORDER BY created_at DESC LIMIT 5`,
  ).bind(now()).all<{ id: number; title: string; start: number | null; end: number | null }>();
  return results;
}

/** Whether this device already rated the survey. */
export async function mine(req: Request, env: Env, id: number): Promise<Response> {
  const h = await voterHash(req);
  const r = h ? await env.DB.prepare("SELECT rating FROM survey_responses WHERE survey_id = ? AND voter_hash = ?").bind(id, h).first<{ rating: number }>() : null;
  return json({ voted: !!r, rating: r ? r.rating : null });
}

export async function respond(req: Request, env: Env, id: number, b: Body): Promise<Response> {
  const s = await getSurvey(env, id);
  const w = windowOf(s);
  if (w !== "open") fail(409, "closed", w === "before" ? "التقييم لم يبدأ بعد." : "التقييم مغلق الآن.");
  const rating = int(b, "rating", 1, 4, "التقييم");
  const raw = typeof b.comment === "string" ? b.comment.trim() : "";
  const comment = raw ? str(b, "comment", 1, 300, "الملاحظة") : null;
  await limit(env.DB, "survey:" + clientIp(req), 400, 60 * 60_000, "طلبات كثيرة من هذه الشبكة، حاول بعد قليل.");
  let tok = cookie(req, VOTER_COOKIE);
  let setTok = false;
  if (!tok || !/^[A-Za-z0-9_-]{20,100}$/.test(tok)) { tok = randomToken(32); setTok = true; }
  const r = await env.DB.prepare(
    "INSERT OR IGNORE INTO survey_responses (survey_id, voter_hash, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)",
  ).bind(id, await sha256(tok), rating, comment, now()).run();
  if (!r.meta.changes) fail(409, "already_voted", "قيّمت هذا من قبل، شكرًا لك.");
  return json({ ok: true, voted: true, rating }, 200, setTok ? { "Set-Cookie": setCookie(VOTER_COOKIE, tok, VOTER_MAX_AGE) } : {});
}

// ---------------- admin (owner + manager) ----------------
/** List with totals per face, for the admin page. */
export async function adminList(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.title, s.event_id AS eventId, s.start_at AS start, s.end_at AS end, s.closed, s.created_at AS createdAt,
       COUNT(r.voter_hash) AS total,
       COALESCE(SUM(r.rating = 4), 0) AS r4, COALESCE(SUM(r.rating = 3), 0) AS r3,
       COALESCE(SUM(r.rating = 2), 0) AS r2, COALESCE(SUM(r.rating = 1), 0) AS r1
     FROM surveys s LEFT JOIN survey_responses r ON r.survey_id = s.id
     GROUP BY s.id ORDER BY s.created_at DESC`,
  ).all();
  return results;
}

function surveyBody(b: Body) {
  const title = str(b, "title", 1, 80, "عنوان التقييم");
  const eventId = optId(b, "eventId");
  const start = optTime(b, "start"), end = optTime(b, "end");
  if (start && end && end <= start) fail(400, "invalid", "النهاية يجب أن تكون بعد البداية.");
  return { title, eventId, start, end };
}

async function eventExists(env: Env, id: number | null) {
  if (id === null) return;
  if (!(await env.DB.prepare("SELECT 1 FROM events WHERE id = ?").bind(id).first())) fail(400, "invalid", "الفعالية غير موجودة.");
}

export async function adminRoute(req: Request, env: Env, idRaw: string | undefined, action: string | undefined, b: Body): Promise<Response> {
  await requireStaff(req, env);
  const m = req.method;
  const DB = env.DB;
  const id = idRaw !== undefined ? Number(idRaw) : null;
  if (idRaw !== undefined && (!/^\d{1,15}$/.test(idRaw) || !id)) fail(404, "not_found", "غير موجود.");
  const ok = (extra: Record<string, unknown> = {}) => json({ ok: true, ...extra });

  if (m === "POST" && id === null) {
    const s = surveyBody(b);
    await eventExists(env, s.eventId);
    const r = await DB.prepare("INSERT INTO surveys (title, event_id, start_at, end_at, closed, created_at) VALUES (?, ?, ?, ?, 0, ?)")
      .bind(s.title, s.eventId, s.start, s.end, now()).run();
    await bump(DB).run();
    return ok({ id: r.meta.last_row_id });
  }
  if (id === null) fail(404, "not_found", "المسار غير موجود.");
  if (m === "GET" && !action) {
    const s = await getSurvey(env, id);
    const [counts, comments] = await DB.batch([
      DB.prepare("SELECT rating, COUNT(*) AS n FROM survey_responses WHERE survey_id = ? GROUP BY rating").bind(id),
      DB.prepare("SELECT rating, comment, created_at AS at FROM survey_responses WHERE survey_id = ? AND comment IS NOT NULL ORDER BY created_at DESC").bind(id),
    ]);
    const c: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const row of counts.results as Array<{ rating: number; n: number }>) c[row.rating] = row.n;
    return json({
      survey: { id: s.id, title: s.title, eventId: s.event_id, start: s.start_at, end: s.end_at, closed: s.closed, createdAt: s.created_at },
      counts: c,
      total: c[1] + c[2] + c[3] + c[4],
      comments: comments.results,
    });
  }
  if (m === "PUT" && !action) {
    await getSurvey(env, id);
    const s = surveyBody(b);
    await eventExists(env, s.eventId);
    await DB.prepare("UPDATE surveys SET title = ?, event_id = ?, start_at = ?, end_at = ? WHERE id = ?").bind(s.title, s.eventId, s.start, s.end, id).run();
    await bump(DB).run();
    return ok();
  }
  if (m === "POST" && action === "close") {
    await getSurvey(env, id);
    await DB.batch([DB.prepare("UPDATE surveys SET closed = 1 WHERE id = ?").bind(id), bump(DB)]);
    return ok();
  }
  if (m === "POST" && action === "open") {
    const s = await getSurvey(env, id);
    const t = now();
    // Opening now clears a past end time and a future start time, so it is open immediately.
    await DB.batch([
      DB.prepare("UPDATE surveys SET closed = 0, start_at = ?, end_at = ? WHERE id = ?")
        .bind(s.start_at && s.start_at > t ? null : s.start_at, s.end_at && s.end_at <= t ? null : s.end_at, id),
      bump(DB),
    ]);
    return ok();
  }
  if (m === "DELETE" && !action) {
    await DB.batch([
      DB.prepare("DELETE FROM survey_responses WHERE survey_id = ?").bind(id),
      DB.prepare("DELETE FROM surveys WHERE id = ?").bind(id),
      bump(DB),
    ]);
    return ok();
  }
  fail(404, "not_found", "المسار غير موجود.");
}
