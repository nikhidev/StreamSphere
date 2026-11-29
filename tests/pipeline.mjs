import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {connect} from '../server/database.mjs';
import {apiFor} from '../server/api.mjs';
import {startWorker} from '../server/worker.mjs';
import request from 'supertest';

const url=process.env.PROCESSING_URL;
if(!url||!process.env.SERVICE_KEY)throw new Error('Configure the running FastAPI service.');
const db=await connect();
const pass='pipeline-fixture-password';
const api=apiFor(db,{playKey:'synthetic-pipeline-signing-key-only',passwords:{editor:pass,viewer:pass}});
const worker=startWorker(db,url,process.env.SERVICE_KEY);
try{
  const editor=request.agent(api),viewer=request.agent(api);
  await editor.post('/auth/login').send({account:'editor',password:pass}).expect(200);
  await viewer.post('/auth/login').send({account:'viewer',password:pass}).expect(200);
  await editor.post('/admin/titles').send({id:'pipeline-preview',name:'Pipeline preview',genre:'Other',summary:'Synthetic pipeline verification.',year:2026,tier:'plus'}).expect(201);
  const bytes=await readFile('media-seed/above.mp4');
  const up=await editor.put('/admin/titles/pipeline-preview/asset').set('Content-Type','video/mp4').send(bytes).expect(201);
  const asset=up.body.data.id;
  await editor.put('/admin/titles/pipeline-preview/asset').set('Content-Type','video/mp4').send(bytes).expect(200)
    .expect(result=>assert.equal(result.body.data.id,asset));
  let row;
  for(let attempt=0;attempt<45;attempt++){
    row=(await db.query('SELECT * FROM jobs WHERE asset=$1',[asset])).rows[0];
    if(row.state==='ready'||row.state==='failed')break;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.equal(row?.state,'ready',row?.error);
  assert.equal(row.attempts,1);
  const rendition=(await db.query('SELECT * FROM renditions WHERE asset=$1',[asset])).rows[0];
  assert.equal(rendition.width,960);
  assert.ok((await stat('.data/media/'+rendition.thumbnail_key)).size>0);
  await editor.put('/admin/titles/pipeline-preview/publish').send({asset}).expect(200);
  const clip=(await viewer.post('/playback').send({title:'pipeline-preview',device:randomUUID()}).expect(201)).body.data;
  await viewer.get(clip.url.replace('/api/v1','')).set('Range','bytes=0-63').expect(206);
  console.log('Upload, duplicate detection, FFmpeg rendition, thumbnail, publication and authenticated range playback passed.');
} finally {await worker();await db.close();}
