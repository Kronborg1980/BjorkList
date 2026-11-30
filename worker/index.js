/* Bjørkliste AI — looks at fridge photos and says which foods it can see.
   The app compares that with the usual basics and suggests what is missing.
   Runs on Workers AI (binding "AI"); no keys or secrets are needed. */
const MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const ALLOWED = /^https:\/\/(kronborg1980|kronborgnielsen|muhre93)\.github\.io$|^http:\/\/localhost(:\d+)?$/i;

const PROMPT = {
  da: "Billedet viser et køleskab, en fryser eller et køkkenskab. List alle madvarer og drikkevarer du tydeligt kan se. " +
      "Svar KUN med et JSON-array af korte danske navne uden mærkenavne, fx [\"mælk\",\"smør\",\"æg\",\"agurk\"]. " +
      "Gæt ikke — udelad det du er i tvivl om.",
  en: "The photo shows a fridge, freezer or kitchen cupboard. List every food and drink you can clearly see. " +
      "Reply ONLY with a JSON array of short generic names, e.g. [\"milk\",\"butter\",\"eggs\"]. Leave out anything you are unsure of."
};

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const ok = ALLOWED.test(origin);
    const cors = {
      "Access-Control-Allow-Origin": ok ? origin : "null",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method === "GET") return json({ ok: true, app: "bjorkliste-ai" }, 200, cors);
    if (req.method !== "POST") return json({ error: "method" }, 405, cors);
    if (!ok) return json({ error: "forbidden" }, 403, cors);

    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400, cors); }
    const images = (Array.isArray(body.images) ? body.images : [])
      .filter((s) => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(s) && s.length < 2_500_000)
      .slice(0, 3);
    if (!images.length) return json({ error: "no image" }, 400, cors);
    const prompt = body.lang === "en" ? PROMPT.en : PROMPT.da;

    const seen = new Set();
    try {
      for (const image of images) {
        const out = await run(env, { messages: [{ role: "user", content: prompt }], image, max_tokens: 400, temperature: 0.1 });
        for (const name of parseList(out && out.response)) seen.add(name);
      }
    } catch (e) {
      return json({ error: "ai", detail: String(e && e.message || e).slice(0, 200) }, 502, cors);
    }
    return json({ seen: [...seen].slice(0, 60) }, 200, cors);
  }
};

/* the first call on a new account has to accept Meta's licence once */
async function run(env, args) {
  try { return await env.AI.run(MODEL, args); }
  catch (e) {
    if (/agree|licen[sc]e/i.test(String(e && e.message))) {
      await env.AI.run(MODEL, { prompt: "agree" });
      return await env.AI.run(MODEL, args);
    }
    throw e;
  }
}

function parseList(text) {
  if (typeof text !== "string") return [];
  let arr = null;
  const m = text.match(/\[[\s\S]*?\]/);
  if (m) { try { arr = JSON.parse(m[0]); } catch {} }
  if (!Array.isArray(arr)) arr = text.split(/[\n,;•\-]+/);
  return arr.map((x) => String(x).replace(/["*\[\]]/g, "").trim().toLowerCase())
            .filter((x) => x.length > 1 && x.length < 40);
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "Content-Type": "application/json" } });
}
