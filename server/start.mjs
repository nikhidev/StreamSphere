import express from 'express';
import next from 'next';
import {connect} from './database.mjs';
import {apiFor} from './api.mjs';
import {startWorker} from './worker.mjs';

const port=Number(process.env.PORT||4468),host=process.env.HOST||'127.0.0.1';
const passwords=JSON.parse(process.env.ACCOUNT_PASSWORDS||'{}');
const playKey=process.env.PLAYBACK_KEY;
const db=await connect({url:process.env.DATABASE_URL,path:process.env.STREAMSPHERE_EPHEMERAL==='1'?undefined:'.data/streamsphere'});
const app=express();
app.disable('x-powered-by');
app.use('/api/v1',apiFor(db,{playKey,passwords,registrationEnabled:!!process.env.DATABASE_URL||(['127.0.0.1','localhost','::1'].includes(host)&&process.env.STREAMSPHERE_EPHEMERAL!=='1'),secure:process.env.COOKIE_SECURE==='1'}));
const ui=next({dev:!process.argv.includes('--production'),hostname:host,port,webpack:true});
await ui.prepare();
const handle=ui.getRequestHandler();
app.use((req,res)=>handle(req,res));
const server=app.listen(port,host,()=>console.log('StreamSphere listening at http://'+host+':'+port));
const worker=process.env.LOCAL_WORKER==='1'&&process.env.PROCESSING_URL?startWorker(db,process.env.PROCESSING_URL,process.env.SERVICE_KEY):async()=>{};
function stop(){
  server.close(async()=>{await worker();await db.close();process.exit(0);});
  setTimeout(()=>process.exit(1),80000).unref();
}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
