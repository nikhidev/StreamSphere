import {after,before,test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import request from 'supertest';
import {connect} from '../server/database.mjs';
import {apiFor} from '../server/api.mjs';

let db,api,viewer,guest,editor,operations;
const password='local-api-test-password';
const signKey='local-test-only-signing-key-do-not-use';
const open=(agent,title,device=randomUUID())=>agent.post('/playback').send({title,device});
before(async()=>{
  db=await connect({url:process.env.TEST_DATABASE_URL});
  api=apiFor(db,{playKey:signKey,passwords:Object.fromEntries(['viewer','guest','editor','operations'].map(id=>[id,password]))});
  [viewer,guest,editor,operations]=['viewer','guest','editor','operations'].map(()=>request.agent(api));
  for(const [agent,account] of [[viewer,'viewer'],[guest,'guest'],[editor,'editor'],[operations,'operations']])await agent.post('/auth/login').send({account,password}).expect(200);
});
after(async()=>db?.close());
test('catalog, protected role and password boundaries',async()=>{
  await request(api).get('/catalog').query({genre:'Nature'}).expect(200).expect(r=>assert.equal(r.body.data.items.length,2));
  await request(api).post('/auth/login').send({account:'viewer'}).expect(401);
  await request(api).post('/auth/login').send({account:'viewer',password,role:'editor'}).expect(401);
  await viewer.get('/admin/jobs').expect(403);
  await editor.post('/playback').send({title:'above',device:randomUUID()}).expect(403);
  await open(guest,'blue').expect(403);
});
test('a protected URL rechecks scope, signature, current subscription and byte range',async()=>{
  const clip=(await open(viewer,'blue').expect(201)).body.data;
  await viewer.get(clip.url.replace('/api/v1','')).set('Range','bytes=0-63').expect(206).expect('Content-Range',/^bytes 0-63\//);
  await guest.get(clip.url.replace('/api/v1','')).expect(403);
  await request(api).get(clip.url.replace('/api/v1','')).expect(401);
  await viewer.get(clip.url.replace('/api/v1','').slice(0,-1)+(clip.url.replace('/api/v1','').endsWith('a')?'b':'a')).expect(403);
  await viewer.get(clip.url.replace('/api/v1','')).set('Range','bytes=999999999-').expect(416);
  await db.query("UPDATE subscriptions SET until_at=now()-interval '1 second' WHERE account='viewer'");
  await viewer.get(clip.url.replace('/api/v1','')).set('Range','bytes=0-63').expect(403);
  await viewer.put('/playback/'+clip.id+'/progress').send({seconds:3}).expect(403);
  const payload={reference:randomUUID(),plan:'activate'};
  await viewer.post('/subscription/sandbox').send(payload).expect(200);
  await viewer.post('/subscription/sandbox').send(payload).expect(200);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM sandbox_events')).rows[0].n,1);
  await viewer.delete('/playback/'+clip.id).expect(200);
});
test('concurrent device limit, progress replay and session revocation',async()=>{
  const launches=await Promise.all([open(viewer,'blue'),open(viewer,'blue'),open(viewer,'blue')]);
  assert.deepEqual(launches.map(r=>r.status).sort(),[201,201,409]);
  const [first,second]=launches.filter(r=>r.status===201).map(r=>r.body.data);
  await viewer.put('/playback/'+first.id+'/progress').send({seconds:99}).expect(422);
  await viewer.put('/playback/'+first.id+'/progress').send({seconds:3.5}).expect(200);
  await viewer.put('/playlist/blue').send({saved:true}).expect(200);
  await viewer.get('/library').expect(200).expect(r=>{
    assert.equal(r.body.data.history[0].seconds,3.5);
    assert.equal(r.body.data.saved[0].id,'blue');
  });
  await db.query("UPDATE play_sessions SET expires=now()-interval '1 second' WHERE id=$1",[first.id]);
  await viewer.get(first.url.replace('/api/v1','')).expect(403);
  const reference=randomUUID();
  await viewer.post('/subscription/sandbox').send({reference,plan:'cancel'}).expect(200);
  await viewer.get(second.url.replace('/api/v1','')).expect(403);
  await viewer.post('/auth/logout').expect(200);
  await viewer.get('/library').expect(401);
});
test('invalid uploads fail, duplicate assets share a job and only processed assets publish',async()=>{
  await editor.post('/admin/titles').send({id:'sample',name:'Sample entry',genre:'Other',summary:'A fictional upload used for the pipeline.',year:2026,tier:'free'}).expect(201);
  await editor.put('/admin/titles/sample/asset').set('Content-Type','video/mp4').send(Buffer.alloc(40)).expect(422);
  const file=await readFile('media-seed/above.mp4');
  const upload=await editor.put('/admin/titles/sample/asset').set('Content-Type','video/mp4').send(file).expect(201);
  const id=upload.body.data.id;
  await editor.put('/admin/titles/sample/asset').set('Content-Type','video/mp4').send(file).expect(200).expect(r=>assert.equal(r.body.data.id,id));
  await editor.put('/admin/titles/sample/publish').send({asset:id}).expect(409);
  await request(api).get('/catalog/sample').expect(404);
  await db.query("UPDATE jobs SET state='failed' WHERE asset=$1",[id]);
  await editor.post('/admin/jobs/'+id+'/retry').expect(403);
  await operations.post('/admin/jobs/'+id+'/retry').expect(200);
  await operations.post('/admin/jobs/'+id+'/retry').expect(409);
});
