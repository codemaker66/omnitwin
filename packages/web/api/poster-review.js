import { neon } from '@neondatabase/serverless';
import { createPosterReviewHandler } from '../server/poster-review-core.mjs';
import { createPosterReviewStore } from '../server/poster-review-store.mjs';

// The poster selection review shares the card review's dedicated database, restricted runtime role, owner
// capability and rate secret; its responses live in their own poster_review schema (README-poster-review.md).
let handler;
export default async function posterReview(req, res) {
  if (!handler) {
    const databaseUrl = process.env.CARD_REVIEW_DATABASE_URL;
    if (!databaseUrl) {
      res.statusCode = 503;
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'The review service is temporarily unavailable.', code: 'SERVICE_UNAVAILABLE' }));
      return;
    }
    const sql = neon(databaseUrl);
    const origins = ['https://venviewer.com', 'https://www.venviewer.com'];
    if (process.env.VERCEL_URL) origins.push(`https://${process.env.VERCEL_URL}`);
    handler = createPosterReviewHandler({
      store: createPosterReviewStore((text, values) => sql(text, values)),
      ownerToken: process.env.CARD_REVIEW_OWNER_TOKEN,
      rateSecret: process.env.CARD_REVIEW_RATE_SECRET,
      allowedOrigins: origins,
      // Do not log request contents, credentials, connection strings or reviewer names.
      onError: () => console.error('Poster review storage operation failed.'),
    });
  }
  await handler(req, res);
}
