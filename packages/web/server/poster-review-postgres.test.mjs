import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { createPosterReviewStore } from './poster-review-store.mjs';

// Real persistence checks against the isolated review test database only (the same rule as the card review).
const connectionString=process.env.CARD_REVIEW_TEST_DATABASE_URL;
if(!connectionString || new URL(connectionString).pathname !== '/trades_hall_card_review_test_20261002') throw new Error('Explicit isolated CARD_REVIEW_TEST_DATABASE_URL is required. Production is never a test target.');
const sql=neon(connectionString);
const query=(text,values=[])=>sql(text,values);
const store=createPosterReviewStore(query);
const hash=()=>randomBytes(32).toString('hex');
const hashes=[];
const key=()=>{const value=hash();hashes.push(value);return value;};
const data=(extra={})=>({reviewerName:'Integration fixture',favourites:['w02','w08'],top:'w08',comments:{'w04':'Poster comment'},generalComment:'Private test only',revision:0,...extra});
before(async()=>{const rows=await query('SELECT current_database() AS name');assert.equal(rows[0].name,'trades_hall_card_review_test_20261002');});
after(async()=>{await query('DELETE FROM poster_review.responses WHERE session_hash = ANY($1::text[])',[hashes]);await query('DELETE FROM poster_review.rate_limits WHERE key = ANY($1::text[])',[hashes]);});
test('real database persists and reopens likes, top pick and comments',async()=>{
  const session=key();const saved=await store.saveResponse('wedding',session,data());
  assert.equal(saved.revision,1);assert.deepEqual(saved.favourites,['w02','w08']);assert.equal(saved.top,'w08');
  const again=await store.getResponse('wedding',session);
  assert.deepEqual(again.comments,{'w04':'Poster comment'});assert.deepEqual(again.favourites,['w02','w08']);
  assert.equal(await store.getResponse('corporate',session),null);assert.equal(await store.getResponse('wedding',key()),null);
});
test('one session answers each collection separately',async()=>{
  const session=key();
  await store.saveResponse('wedding',session,data());
  const corporate=await store.saveResponse('corporate',session,data({favourites:['c01'],top:'c01',comments:{}}));
  assert.deepEqual(corporate.favourites,['c01']);
  assert.equal((await store.listResponses('corporate')).filter(r=>r.id===corporate.id).length,1);
  assert.equal((await store.listResponses('wedding')).some(r=>r.id===corporate.id),false);
});
test('concurrent first submissions create exactly one response',async()=>{
  const session=key();const results=await Promise.all(Array.from({length:8},()=>store.saveResponse('wedding',session,data())));
  assert.equal(results.filter(Boolean).length,1);
  const rows=await query('SELECT count(*)::int AS count FROM poster_review.responses WHERE session_hash=$1',[session]);assert.equal(rows[0].count,1);
});
test('concurrent edits admit one expected revision and reject stale writes',async()=>{
  const session=key();await store.saveResponse('wedding',session,data());
  const results=await Promise.all(['w03','w05','w11'].map(id=>store.saveResponse('wedding',session,data({favourites:[id],top:id,revision:1}))));
  assert.equal(results.filter(Boolean).length,1);assert.equal((await store.getResponse('wedding',session)).revision,2);
  assert.equal(await store.saveResponse('wedding',session,data({revision:1})),null);
  assert.equal(await store.saveResponse('wedding',key(),data({revision:1})),null);
});
test('concurrent durable rate counting admits exactly the configured limit',async()=>{
  const rateKey=key();const results=await Promise.all(Array.from({length:12},()=>store.takeRateLimit(rateKey,5)));
  assert.equal(results.filter(Boolean).length,5);
  const rows=await query('SELECT count FROM poster_review.rate_limits WHERE key=$1',[rateKey]);assert.equal(rows[0].count,12);
});
test('the second collections keep their own posters, apart from the first',async()=>{
  const session=key();
  const wedding2=await store.saveResponse('wedding-2',session,data({favourites:['m03','m11'],top:'m11',comments:{'m03':'Poster comment'}}));
  assert.deepEqual(wedding2.favourites,['m03','m11']);
  const corporate2=await store.saveResponse('corporate-2',session,data({favourites:['h20'],top:'h20',comments:{}}));
  assert.deepEqual(corporate2.favourites,['h20']);
  assert.equal((await store.listResponses('wedding')).some(r=>r.id===wedding2.id),false);
  assert.equal((await store.listResponses('corporate')).some(r=>r.id===corporate2.id),false);
  await assert.rejects(store.saveResponse('wedding-2',key(),data({favourites:['w01'],top:null,comments:{}})));
  await assert.rejects(store.saveResponse('corporate-2',key(),data({favourites:['c01'],top:null,comments:{}})));
  await assert.rejects(store.saveResponse('wedding',key(),data({favourites:['m01'],top:null,comments:{}})));
});
test('database rejects posters of the other collection, a stray top pick and malformed hashes',async()=>{
  await assert.rejects(store.saveResponse('wedding',key(),data({favourites:['c01'],top:null})));
  await assert.rejects(store.saveResponse('wedding',key(),data({favourites:['w21'],top:null})));
  await assert.rejects(store.saveResponse('wedding',key(),data({favourites:['w02'],top:'w08'})));
  await assert.rejects(store.saveResponse('birthday',key(),data()));
  await assert.rejects(store.saveResponse('wedding','invalid-hash',data()));
});
