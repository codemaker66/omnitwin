// Searches made from the venue's own texts, by chance but the same for the same seed: pieces of 2 to 14 letters, two words, letters lost, doubled or changed about, other cases, blanks, digits of numbers.
export async function made(db, many, seed) {
  if (many === 0) return []; let at = seed; const chance = () => { at = (at * 1103515245 + 12345) % 2147483648; return at / 2147483648; }; const upTo = (n) => Math.floor(chance() * n);
  const texts = (await db.query(`SELECT t FROM (SELECT name t FROM contacts UNION ALL SELECT email FROM contacts UNION ALL SELECT phone FROM contacts UNION ALL SELECT coalesce(display_name, name) FROM users UNION ALL SELECT organization_name FROM users
    UNION ALL SELECT email FROM guest_leads UNION ALL SELECT name FROM guest_leads UNION ALL SELECT phone FROM guest_leads UNION ALL SELECT name FROM configurations UNION ALL SELECT name FROM client_accounts UNION ALL SELECT title FROM opportunities UNION ALL SELECT title FROM proposals) x
    WHERE t IS NOT NULL AND length(btrim(t)) > 1 GROUP BY t ORDER BY t COLLATE "C"`)).rows.map((r) => r.t); const one = () => [...texts[upTo(texts.length)]];
  const piece = (l) => { const n = Math.min(l.length, 2 + upTo(13)), from = upTo(l.length - n + 1); return l.slice(from, from + n); };
  const ways = [piece, piece, (l) => l, (l) => l.slice(0, 2 + upTo(5)), (l) => l.filter((_, i) => i !== 1 + upTo(l.length - 1)), (l) => { const i = upTo(l.length - 1); return [...l.slice(0, i), l[i + 1], l[i], ...l.slice(i + 2)]; }, (l) => { const i = upTo(l.length); return [...l.slice(0, i), l[i], ...l.slice(i)]; },
    (l) => [...l.join("").toUpperCase()], (l) => [...piece(l), " ", ...piece(one())], (l) => [...l.join("").split(" ").reverse().join(" ")], (l) => [...l.join("").replaceAll(" ", "  ")], (l) => [...piece(l), ["%", "_", "\\", "'", "-"][upTo(5)]]];
  const out = new Set(); for (let tries = 0; out.size < many && tries < many * 20; tries += 1) { const q = ways[upTo(ways.length)](one()).join("").trim(); if (q.length >= 2 && q.length <= 100) out.add(q); } return [...out];
}
