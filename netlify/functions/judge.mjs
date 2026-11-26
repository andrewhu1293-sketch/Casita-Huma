// Casita Huma: Claude judges the open Love Language answers (is the guess right, close, or off?) and writes a clue.
// The Anthropic key lives only in Netlify's environment variables (ANTHROPIC_API_KEY); it is never in the app or the repo.
import Anthropic from "@anthropic-ai/sdk";
import { getStore } from "@netlify/blobs";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const DAILY_CAP = 400;   // keeps a stray loop from spending money
const clip = (s, n) => String(s || "").slice(0, n);

const SCHEMA = {
  type: "object",
  properties: { verdict: { type: "string", enum: ["yes", "close", "no"] }, hint: { type: "string" } },
  required: ["verdict", "hint"],
  additionalProperties: false,
};

export default async (req) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (req.method === "GET") return json({ ready: !!key });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!key) return json({ error: "no key" }, 503);
  let b; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const question = clip(b.question, 400), answer = clip(b.answer, 300), guess = clip(b.guess, 300);
  if (!question || !answer || !guess) return json({ error: "missing" }, 400);
  const past = (Array.isArray(b.past) ? b.past : []).slice(0, 6).map(x => ({ g: clip(x && x.g, 300), h: clip(x && x.h, 120) }));
  const lang = b.lang === "en" ? "English" : "Spanish";

  const store = getStore("casita-judge"), day = new Date().toISOString().slice(0, 10);
  const used = Number(await store.get("count-" + day)) || 0;
  if (used >= DAILY_CAP) return json({ error: "daily cap" }, 429);
  await store.set("count-" + day, String(used + 1));

  const prompt = `You judge a sweet couples game. One partner wrote a situation about themself and what they really need in it. The other partner typed a guess.
Situation or question: ${question}
Real answer: ${answer}
Guess: ${guess}
${past.length ? `Earlier wrong guesses: ${past.map(x => x.g).join(" | ")}\nClues already given: ${past.map(x => x.h).filter(Boolean).join(" | ") || "none"}\n` : ""}Decide:
- "yes" if the guess matches the meaning of the real answer (synonyms, different words, or a partial list that hits the main idea are fine; be generous).
- "close" if it is on the right track but misses the main idea.
- "no" otherwise.
If the verdict is "close" or "no", write a short, playful clue in ${lang} (at most 8 words). The clue must be SUBTLE: hint only at the general feeling, moment or category, never at the specific thing or action. Never use any word from the real answer, a synonym of it, or anything that gives it away on its own; the player should still have to think. A "close" clue only says whether they are warm and which way to lean, not what the answer is. Later clues may be a little less vague, never obvious. Make it different from the clues already given. If the verdict is "yes", the clue is an empty string.`;

  try {
    const client = new Anthropic({ apiKey: key });
    const r = await client.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: prompt }],
    });
    if (r.stop_reason === "refusal") return json({ verdict: "no", hint: "" });
    const text = r.content.filter(x => x.type === "text").map(x => x.text).join("");
    const o = JSON.parse(text);
    return json({ verdict: ["yes", "close", "no"].includes(o.verdict) ? o.verdict : "no", hint: clip(o.hint, 140) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "bad key" }, 503);
    if (e instanceof Anthropic.RateLimitError) return json({ error: "busy" }, 429);
    return json({ error: "judge failed" }, 502);
  }
};

export const config = { path: "/api/judge" };
