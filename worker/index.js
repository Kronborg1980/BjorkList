/* Bjørkliste AI — looks at fridge photos and says which foods it can see.
   The app compares that with the usual basics and suggests what is missing.
   Runs on Workers AI (binding "AI"); no keys or secrets are needed. */
/* tried in order: the first that answers wins */
const MODELS = [
  { id: "@cf/meta/llama-4-scout-17b-16e-instruct", style: "parts" },
  { id: "@cf/meta/llama-3.2-11b-vision-instruct", style: "prompt" },
  { id: "@cf/llava-hf/llava-1.5-7b-hf", style: "bytes" }
];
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

    const seen = new Set(), errors = [];
    let used = "";
    for (const image of images) {
      let done = false;
      for (const m of MODELS) {
        try {
          const out = await ask(env, m, prompt, image);
          const list = parseList(out);
          list.forEach((n) => seen.add(n));
          used = m.id; done = true; break;
        } catch (e) { errors.push(m.id.split("/").pop() + ": " + String(e && e.message || e).slice(0, 160)); }
      }
      if (!done) return json({ error: "ai", detail: errors.join(" | ").slice(0, 600) }, 502, cors);
    }
    return json({ seen: [...seen].slice(0, 60), model: used }, 200, cors);
  }
};

async function ask(env, m, prompt, image) {
  let args;
  if (m.style === "parts") args = { messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: image } }] }], max_tokens: 400, temperature: 0.1 };
  else if (m.style === "prompt") args = { prompt, image, max_tokens: 400, temperature: 0.1 };
  else args = { prompt, image: [...b64bytes(image)], max_tokens: 400 };
  const out = await run(env, m.id, args);
  let r = out && typeof out === "object" && "response" in out ? out.response
        : out && out.description !== undefined ? out.description
        : out && out.choices ? out.choices[0]?.message?.content : out;
  /* Workers AI hands back JSON answers already parsed */
  if (Array.isArray(r)) r = JSON.stringify(r);
  else if (r && typeof r === "object") r = JSON.stringify(Object.values(r).flat());
  if (typeof r !== "string" || !r.trim()) throw new Error("empty answer " + JSON.stringify(out).slice(0, 120));
  return r;
}

function b64bytes(dataUrl) {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

/* the first call on a new account has to accept Meta's licence once */
async function run(env, model, args) {
  try { return await env.AI.run(model, args); }
  catch (e) {
    if (/agree|licen[sc]e/i.test(String(e && e.message))) {
      await env.AI.run(model, { prompt: "agree" });
      return await env.AI.run(model, args);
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
