// RASF Plus: offers and discounts for employees. Staff add them; employees browse them (no account).
import { Body, Env, bump, fail, json, now, optId, optStr, optTime, str } from "./lib";
import { requireStaff } from "./auth";

const mediaUrl = (id: number | null) => (id ? `/api/media/${id}` : null);

interface OfferRow {
  id: number; title: string; partner: string; category: string | null; discount: string | null; description: string | null;
  code: string | null; link: string | null; media_id: number | null; start_at: number | null; end_at: number | null; hidden: number; created_at: number;
}

const view = (o: OfferRow) => ({
  id: o.id, title: o.title, partner: o.partner, category: o.category, discount: o.discount, description: o.description,
  code: o.code, link: o.link, mediaId: o.media_id, imageUrl: mediaUrl(o.media_id), start: o.start_at, end: o.end_at,
});

/** Offers visible to employees right now, newest first. */
export async function publicOffers(env: Env): Promise<Response> {
  const t = now();
  const { results } = await env.DB.prepare(
    `SELECT * FROM offers WHERE hidden = 0 AND (start_at IS NULL OR start_at <= ?) AND (end_at IS NULL OR end_at > ?)
     ORDER BY created_at DESC LIMIT 200`,
  ).bind(t, t).all<OfferRow>();
  return json({ offers: results.map(view) }, 200, { "Cache-Control": "no-store" });
}

/** All offers for the admin page. */
export async function adminList(env: Env) {
  const { results } = await env.DB.prepare("SELECT * FROM offers ORDER BY created_at DESC").all<OfferRow>();
  return results.map((o) => ({ ...view(o), hidden: o.hidden, createdAt: o.created_at }));
}

function offerBody(b: Body) {
  const title = str(b, "title", 1, 100, "عنوان العرض");
  const partner = str(b, "partner", 1, 80, "اسم الجهة");
  const category = optStr(b, "category", 40, "التصنيف");
  const discount = optStr(b, "discount", 40, "الخصم");
  const description = optStr(b, "description", 600, "التفاصيل");
  const code = optStr(b, "code", 60, "كود الخصم");
  const link = optStr(b, "link", 500, "الرابط");
  if (link) {
    let u: URL | null = null;
    try { u = new URL(link); } catch { /* invalid */ }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) fail(400, "invalid", "الرابط يجب أن يبدأ بـ https://");
  }
  const mediaId = optId(b, "mediaId");
  const start = optTime(b, "start"), end = optTime(b, "end");
  if (start && end && end <= start) fail(400, "invalid", "النهاية يجب أن تكون بعد البداية.");
  return { title, partner, category, discount, description, code, link, mediaId, start, end };
}

async function imageExists(env: Env, id: number | null) {
  if (id === null) return;
  if (!(await env.DB.prepare("SELECT 1 FROM media WHERE id = ? AND kind = 'image'").bind(id).first())) fail(400, "invalid", "الصورة غير موجودة.");
}

export async function adminRoute(req: Request, env: Env, idRaw: string | undefined, action: string | undefined, b: Body): Promise<Response> {
  await requireStaff(req, env);
  const m = req.method, DB = env.DB;
  const id = idRaw !== undefined ? Number(idRaw) : null;
  if (idRaw !== undefined && (!/^\d{1,15}$/.test(idRaw) || !id)) fail(404, "not_found", "غير موجود.");
  const exists = async () => { if (!(await DB.prepare("SELECT 1 FROM offers WHERE id = ?").bind(id).first())) fail(404, "not_found", "العرض غير موجود."); };

  if (m === "POST" && id === null) {
    const o = offerBody(b);
    await imageExists(env, o.mediaId);
    const r = await DB.prepare(
      `INSERT INTO offers (title, partner, category, discount, description, code, link, media_id, start_at, end_at, hidden, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).bind(o.title, o.partner, o.category, o.discount, o.description, o.code, o.link, o.mediaId, o.start, o.end, now()).run();
    await bump(DB).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  if (id === null) fail(404, "not_found", "المسار غير موجود.");
  if (m === "PUT" && !action) {
    await exists();
    const o = offerBody(b);
    await imageExists(env, o.mediaId);
    await DB.prepare(
      `UPDATE offers SET title = ?, partner = ?, category = ?, discount = ?, description = ?, code = ?, link = ?, media_id = ?, start_at = ?, end_at = ? WHERE id = ?`,
    ).bind(o.title, o.partner, o.category, o.discount, o.description, o.code, o.link, o.mediaId, o.start, o.end, id).run();
    await bump(DB).run();
    return json({ ok: true });
  }
  if (m === "POST" && (action === "hide" || action === "show")) {
    await exists();
    await DB.batch([DB.prepare("UPDATE offers SET hidden = ? WHERE id = ?").bind(action === "hide" ? 1 : 0, id), bump(DB)]);
    return json({ ok: true });
  }
  if (m === "DELETE" && !action) {
    await DB.batch([DB.prepare("DELETE FROM offers WHERE id = ?").bind(id), bump(DB)]);
    return json({ ok: true });
  }
  fail(404, "not_found", "المسار غير موجود.");
}
