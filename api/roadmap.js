import { neon } from "@neondatabase/serverless";

const PREVIEW_ONLY = process.env.VERCEL_ENV === "preview";

function json(res, status, data) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.end(JSON.stringify(data));
}

export default async function handler(req, res) {
  if (!PREVIEW_ONLY) return json(res, 404, { error: "Preview only" });
  if (!process.env.QG_CONTROL_2027_POSTGRES_URL) {
    return json(res, 503, { error: "Database connection is not configured" });
  }

  const sql = neon(process.env.QG_CONTROL_2027_POSTGRES_URL);

  try {
    if (req.method === "GET") {
      const stateRows = await sql`SELECT state_key, payload, updated_at FROM public.qg_roadmap_state ORDER BY state_key`;
      const checkins = await sql`SELECT id, checkin_date, progress, blockers, next_priority, created_at, updated_at FROM public.qg_daily_checkins ORDER BY checkin_date DESC LIMIT 90`;
      return json(res, 200, { state: stateRows, checkins });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { error: "Invalid request body" });
      }

      if (body.type === "state") {
        if (typeof body.state_key !== "string" || !/^[a-z0-9_-]{1,60}$/i.test(body.state_key)) {
          return json(res, 400, { error: "Invalid state_key" });
        }
        const payload = body.payload ?? {};
        if (JSON.stringify(payload).length > 50000) return json(res, 413, { error: "Payload too large" });
        const rows = await sql`
          INSERT INTO public.qg_roadmap_state (state_key, payload, updated_at)
          VALUES (${body.state_key}, ${JSON.stringify(payload)}::jsonb, now())
          ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()
          RETURNING state_key, payload, updated_at
        `;
        return json(res, 200, { saved: rows[0] });
      }

      if (body.type === "checkin") {
        const { date, progress = "", blockers = "", next_priority = "" } = body;
        if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return json(res, 400, { error: "Invalid date" });
        }
        for (const value of [progress, blockers, next_priority]) {
          if (typeof value !== "string" || value.length > 10000) {
            return json(res, 400, { error: "Invalid check-in text" });
          }
        }
        const rows = await sql`
          INSERT INTO public.qg_daily_checkins (checkin_date, progress, blockers, next_priority, updated_at)
          VALUES (${date}::date, ${progress}, ${blockers}, ${next_priority}, now())
          ON CONFLICT (checkin_date) DO UPDATE SET
            progress = EXCLUDED.progress,
            blockers = EXCLUDED.blockers,
            next_priority = EXCLUDED.next_priority,
            updated_at = now()
          RETURNING id, checkin_date, progress, blockers, next_priority, created_at, updated_at
        `;
        return json(res, 200, { saved: rows[0] });
      }

      return json(res, 400, { error: "Unknown request type" });
    }

    res.setHeader("Allow", "GET, POST");
    return json(res, 405, { error: "Method not allowed" });
  } catch (error) {
    console.error("QG roadmap API error", error);
    return json(res, 500, { error: "Roadmap service error" });
  }
}
