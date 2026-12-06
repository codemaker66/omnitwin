const columns = `id, deck, reviewer_name AS "reviewerName", favourites, top_pick AS "top", comments,
  general_comment AS "generalComment", revision, created_at AS "createdAt", updated_at AS "updatedAt"`;

// Liked posters travel as a JSON array and are expanded in SQL, so the array never depends on a driver's own
// array encoding.
const likedArray = `ARRAY(SELECT jsonb_array_elements_text($4::jsonb))`;

export function createPosterReviewStore(query) {
  return {
    async takeRateLimit(key, limit) {
      const rows = await query(`
        WITH expired AS (DELETE FROM poster_review.rate_limits WHERE expires_at < now())
        INSERT INTO poster_review.rate_limits (key, window_start, count, expires_at)
        VALUES ($1, date_trunc('hour', now()), 1, date_trunc('hour', now()) + interval '2 hours')
        ON CONFLICT (key, window_start) DO UPDATE SET count = poster_review.rate_limits.count + 1
        RETURNING count`, [key]);
      return rows[0].count <= limit;
    },
    async getResponse(deck, sessionHash) {
      return (await query(`SELECT ${columns} FROM poster_review.responses WHERE deck = $1 AND session_hash = $2`,
        [deck, sessionHash]))[0] ?? null;
    },
    async listResponses(deck) {
      return query(`SELECT ${columns} FROM poster_review.responses WHERE deck = $1 ORDER BY updated_at DESC, id`, [deck]);
    },
    async saveResponse(deck, sessionHash, body) {
      // Unique insertion and compare-and-swap editing also protect simultaneous requests from two tabs.
      // A random session owns only its own row in each collection.
      const values = [deck, sessionHash, body.reviewerName, JSON.stringify(body.favourites), body.top,
        JSON.stringify(body.comments), body.generalComment];
      if (body.revision === 0) {
        return (await query(`INSERT INTO poster_review.responses
          (deck, session_hash, reviewer_name, favourites, top_pick, comments, general_comment, revision)
          VALUES ($1,$2,$3,${likedArray},$5,$6::jsonb,$7,1) ON CONFLICT (deck, session_hash) DO NOTHING
          RETURNING ${columns}`, values))[0] ?? null;
      }
      return (await query(`UPDATE poster_review.responses SET reviewer_name=$3, favourites=${likedArray},
          top_pick=$5, comments=$6::jsonb, general_comment=$7, revision=revision+1, updated_at=now()
          WHERE deck=$1 AND session_hash=$2 AND revision=$8 RETURNING ${columns}`,
        [...values, body.revision]))[0] ?? null;
    },
  };
}
