import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { DECKS, createPosterReviewHandler, readBody, tokenHash, validateResponse } from './poster-review-core.mjs';

const ownerToken = randomBytes(32).toString('base64url');
const sessionToken = randomBytes(32).toString('base64url');
const otherToken = randomBytes(32).toString('base64url');
const rates = new Map();
const records = new Map();
let failures = false;
const key = (deck, hash) => `${deck}:${hash}`;
const store = {
  async takeRateLimit(k, limit) { const count = (rates.get(k) ?? 0) + 1; rates.set(k, count); return count <= limit; },
  async getResponse(deck, hash) { if (failures) throw new Error('database detail that must not leak'); return records.get(key(deck, hash)) ?? null; },
  async listResponses(deck) { return [...records.values()].filter(row => row.deck === deck); },
  async saveResponse(deck, hash, body) {
    const current = records.get(key(deck, hash));
    if ((current?.revision ?? 0) !== body.revision) return null;
    const row = {...body, deck, id:current?.id ?? randomUUID(), revision:body.revision + 1,
      createdAt:current?.createdAt ?? new Date().toISOString(), updatedAt:new Date().toISOString()};
    records.set(key(deck, hash), row); return row;
  },
};
const server = createServer(createPosterReviewHandler({store, ownerToken, rateSecret:randomBytes(32).toString('base64url'), allowedOrigins:['https://venviewer.com']}));
let base;
before(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;});
after(()=>new Promise(resolve=>server.close(resolve)));
beforeEach(()=>{rates.clear();records.clear();failures=false;});
const valid = (extra={}) => ({reviewerName:'Elaine', favourites:['w08','w02'], top:'w08', comments:{'w04':'The gilt is strong.'}, generalComment:'', revision:0, ...extra});
async function request({method='GET', token=sessionToken, body, origin='https://venviewer.com', path='/api/poster-review?deck=wedding', headers={}}={}) {
  return fetch(base+path, {method, headers:{...(token?{Authorization:`Bearer ${token}`}:{}), ...(origin?{Origin:origin}:{}),
    ...(body!==undefined?{'Content-Type':'application/json'}:{}), ...headers}, body:body===undefined?undefined:JSON.stringify(body)});
}

test('the four collections hold twenty fixed posters each',()=>{
  assert.deepEqual(Object.keys(DECKS), ['wedding', 'corporate', 'wedding-2', 'corporate-2']);
  for (const ids of Object.values(DECKS)) assert.equal(ids.length, 20);
  assert.equal(DECKS.wedding[0], 'w01'); assert.equal(DECKS.corporate[19], 'c20');
  assert.equal(DECKS['wedding-2'][0], 'm01'); assert.equal(DECKS['corporate-2'][19], 'h20');
});
test('the second collections take only their own posters',async()=>{
  const wedding2=await request({method:'POST', path:'/api/poster-review?deck=wedding-2', body:valid({favourites:['m03'], top:'m03', comments:{'m03':'Lovely.'}})});
  assert.equal(wedding2.status, 200);
  assert.equal((await request({method:'POST', path:'/api/poster-review?deck=wedding-2', body:valid({favourites:['w03'], top:null, comments:{}})})).status, 400);
  assert.equal((await request({method:'POST', path:'/api/poster-review?deck=corporate-2', body:valid({favourites:['c20'], top:null, comments:{}})})).status, 400);
  const corporate2=await request({method:'POST', path:'/api/poster-review?deck=corporate-2', body:valid({favourites:['h20'], top:null, comments:{}})});
  assert.equal(corporate2.status, 200);
  assert.deepEqual((await (await request({path:'/api/poster-review?deck=wedding-2'})).json()).response.favourites, ['m03']);
});
test('save, reopen and edit preserve one response, in collection order',async()=>{
  let response=await request({method:'POST', body:valid()}); assert.equal(response.status, 200);
  const saved=(await response.json()).response;
  assert.equal(saved.revision, 1); assert.deepEqual(saved.favourites, ['w02','w08']); assert.equal(saved.top, 'w08');
  assert.ok(!JSON.stringify(saved).includes(sessionToken));
  response=await request(); assert.equal((await response.json()).response.id, saved.id);
  response=await request({method:'POST', body:valid({favourites:['w13'], top:null, revision:1})}); assert.equal(response.status, 200);
  const edited=(await response.json()).response; assert.equal(edited.revision, 2); assert.deepEqual(edited.favourites, ['w13']);
  assert.equal(records.size, 1);
});
test('a person answers each collection separately with one token',async()=>{
  await request({method:'POST', body:valid()});
  const corporate=await request({method:'POST', path:'/api/poster-review?deck=corporate', body:valid({favourites:['c03'], top:'c03', comments:{}})});
  assert.equal(corporate.status, 200); assert.equal(records.size, 2);
  assert.deepEqual((await (await request({path:'/api/poster-review?deck=corporate'})).json()).response.favourites, ['c03']);
});
test('posters from the other collection and unknown collections fail',async()=>{
  assert.equal((await request({method:'POST', body:valid({favourites:['c01'], top:null})})).status, 400);
  assert.equal((await request({path:'/api/poster-review?deck=birthday'})).status, 400);
  assert.equal((await request({path:'/api/poster-review'})).status, 400);
  assert.equal(records.size, 0);
});
test('the top favourite must be one of the liked posters',async()=>{
  assert.equal((await request({method:'POST', body:valid({favourites:['w02'], top:'w08'})})).status, 400);
  assert.equal((await request({method:'POST', body:valid({favourites:['w02','w02'], top:null})})).status, 400);
  assert.equal(records.size, 0);
});
test('another respondent cannot read or overwrite the first',async()=>{
  await request({method:'POST', body:valid()});
  assert.equal((await (await request({token:otherToken})).json()).response, null);
  assert.equal((await request({method:'POST', token:otherToken, body:valid({revision:1})})).status, 409);
  assert.equal(records.get(key('wedding', tokenHash(sessionToken))).top, 'w08');
});
test('owner alone can list a collection, with cache prevention',async()=>{
  await request({method:'POST', body:valid()});
  await request({method:'POST', path:'/api/poster-review?deck=corporate', body:valid({favourites:['c01'], top:null, comments:{}})});
  assert.equal((await request({path:'/api/poster-review?deck=wedding&view=all'})).status, 403);
  assert.equal((await request({token:null, path:'/api/poster-review?deck=wedding&view=all'})).status, 401);
  const response=await request({token:ownerToken, path:'/api/poster-review?deck=wedding&view=all'});
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /no-store/);
  const data=await response.json(); assert.equal(data.responses.length, 1); assert.equal(data.responses[0].deck, 'wedding');
  assert.ok(!JSON.stringify(data).includes('session_hash'));
});
test('owner token cannot accidentally submit a review',async()=>{
  assert.equal((await request({method:'POST', token:ownerToken, body:valid()})).status, 403); assert.equal(records.size, 0);
});
test('stale revision fails without replacing saved choices',async()=>{
  await request({method:'POST', body:valid()});
  const response=await request({method:'POST', body:valid({favourites:['w05'], top:'w05'})});
  assert.equal(response.status, 409); assert.equal((await response.json()).code, 'STALE_RESPONSE');
  assert.equal(records.get(key('wedding', tokenHash(sessionToken))).top, 'w08');
});
test('unknown posters, fields and excessive text fail',async()=>{
  for (const body of [valid({favourites:['w99'], top:null}), valid({comments:{'w21':'x'}}), valid({reviewerName:'x'.repeat(101)}),
    valid({comments:{'w08':'x'.repeat(2001)}}), valid({generalComment:'x'.repeat(2001)}), valid({revision:-1}), valid({owner:true}),
    valid({favourites:'w08'}), valid({top:8})]) {
    assert.equal((await request({method:'POST', body})).status, 400);
  }
  assert.equal(records.size, 0);
});
// PostgreSQL holds neither of these: the NUL character, and half an emoji, which is left when a text is cut in the middle of one.
for (const [name, character] of [['a NUL character', '\u0000'], ['half an emoji', '\ud83d'], ['the other half of an emoji', '\udc4f']]) {
  for (const [label, put] of [['Your name', text=>({reviewerName:text})], ['Comment on w04', text=>({comments:{'w02':'Good.','w04':text}})], ['Overall comment', text=>({generalComment:text})]]) {
    test(`${name} in "${label}" is refused with the name of the field, and nothing is saved`,async()=>{
      const response=await request({method:'POST', body:valid(put(`Lovely ${character}gold`))});
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {error:`${label} contains a character that cannot be saved. Delete it and type it again.`, code:'VALIDATION_ERROR'});
      assert.equal(records.size, 0);
    });
  }
}
test('a NUL character is refused at the very start of a text as well',async()=>{
  assert.equal((await request({method:'POST', body:valid({generalComment:'\u0000Lovely'})})).status, 400);
  assert.equal(records.size, 0);
});
test('whole emoji, accents, line breaks and tabs are saved exactly as they were sent',async()=>{
  const text='Très élégant, tre\u0300s 👏🏽\r\nThe family 👨\u200d👩\u200d👧 will like it:\n\tkeep the gold.';
  const sent=valid({reviewerName:'Zoë 🌹 Müller', comments:{'w04':text}, generalComment:text});
  assert.equal((await request({method:'POST', body:sent})).status, 200);
  const {reviewerName, comments, generalComment}=records.get(key('wedding', tokenHash(sessionToken)));
  assert.deepEqual({reviewerName, comments, generalComment}, {reviewerName:'Zoë 🌹 Müller', comments:{'w04':text}, generalComment:text});
});
test('comments-only response is accepted while an empty response is rejected',async()=>{
  assert.equal((await request({method:'POST', body:valid({favourites:[], top:null, comments:{}, generalComment:'Warmer gold, please.'})})).status, 200);
  assert.equal((await request({method:'POST', token:otherToken, body:valid({favourites:[], top:null, comments:{}, generalComment:'  '})})).status, 400);
});
test('cross-origin and originless mutations are rejected',async()=>{
  for (const origin of ['https://evil.example', null]) assert.equal((await request({method:'POST', body:valid(), origin})).status, 403);
  assert.equal((await request({headers:{'sec-fetch-site':'cross-site'}})).status, 403);
});
test('missing and malformed session credentials fail',async()=>{
  assert.equal((await request({token:null})).status, 401);
  assert.equal((await request({token:'short'})).status, 401);
});
test('body byte limit rejects large submissions before storage',async()=>{
  const response=await request({method:'POST', body:valid({generalComment:'x'.repeat(70_000)})});
  assert.equal(response.status, 413); assert.equal(records.size, 0);
});
test('content type and unsupported methods are rejected',async()=>{
  assert.equal((await request({method:'POST', body:valid(), headers:{'Content-Type':'text/plain'}})).status, 415);
  const response=await request({method:'DELETE'}); assert.equal(response.status, 405); assert.equal(response.headers.get('allow'), 'GET, POST');
});
test('durable rate store rejects excess attempts without retaining raw address',async()=>{
  for (let i=0; i<60; i++) await request({method:'POST', body:valid({revision:-1})});
  const response=await request({method:'POST', body:valid()}); assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '3600'); assert.ok([...rates.keys()].every(k=>/^[a-f0-9]{64}$/.test(k)));
});
test('storage failures expose a useful error without internals',async()=>{
  failures=true; const response=await request(); assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes('database detail'));
});
test('validation trims the name, drops blank comments and orders likes',()=>{
  const body=validateResponse(valid({reviewerName:' Elaine ', favourites:['w20','w01'], top:'w20', comments:{'w08':'  ','w04':' Good '}}), 'wedding');
  assert.equal(body.reviewerName, 'Elaine'); assert.deepEqual(body.comments, {'w04':'Good'}); assert.deepEqual(body.favourites, ['w01','w20']);
});
test('Vercel parsed-body helper preserves valid data and rejects oversized bodies',async()=>{
  const headers={'content-type':'application/json'};
  assert.deepEqual(await readBody({headers, body:valid()}), valid());
  await assert.rejects(readBody({headers, body:{text:'x'.repeat(70_000)}}), error=>error.status===413);
});
test('Vercel lazy malformed-JSON helper becomes a useful validation error',async()=>{
  const req={headers:{'content-type':'application/json'}, get body(){throw new SyntaxError('malformed');}};
  await assert.rejects(readBody(req), error=>error.status===400&&error.code==='VALIDATION_ERROR');
});
