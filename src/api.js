// Escrow, offers, ratings and balances now come straight from the Solana program (see src/solana/).
// This file only holds the study tool, which is not on-chain.
const BASE = import.meta.env.VITE_API_URL || "";
const MOCK = !BASE;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function generateFlashcards(notes) {         // TODO path: POST /studyforge/flashcards
  if (!MOCK) {
    const res = await fetch(BASE + "/studyforge/flashcards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes }),
    });
    if (!res.ok) throw new Error(`Request failed (${res.status}). Try again.`);
    return res.json();
  }
  await wait(600);
  const sentences = notes.split(/(?<=[.!?])\s+/).filter((s) => s.split(" ").length > 4).slice(0, 8);
  return sentences.map((s) => {
    const key = s.replace(/[.,!?]/g, "").split(" ").reduce((a, b) => (b.length > a.length ? b : a));
    return { q: s.replace(key, "_____"), a: key };
  });
}
