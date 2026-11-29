import {randomUUID} from 'node:crypto';
import {connect} from './database.mjs';

export function startWorker(db,base,key){
  let current=null;
  async function processOne(){
    const id=randomUUID();
    const output='outputs/'+id;
    const work=await db.transaction(async tx=>{
      await tx.query(`UPDATE jobs SET state='failed',error='Worker lease exhausted.',updated_at=now()
        WHERE state='processing' AND lease_until<now() AND attempts>=3`);
      const {rows}=await tx.query(`SELECT j.asset,j.attempts,a.source_key FROM jobs j JOIN assets a ON a.id=j.asset
        WHERE j.state='queued' OR (j.state='processing' AND lease_until<now() AND attempts<3)
        ORDER BY j.updated_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED`);
      if(!rows.length)return null;
      const job=rows[0];
      await tx.query("UPDATE jobs SET state='processing',attempts=attempts+1,worker=$2,lease_until=now()+interval '90 seconds',updated_at=now() WHERE asset=$1",[job.asset,id]);
      return job;
    });
    if(!work)return;
    try{
      const response=await fetch(new URL('/transcode',base),{method:'POST',headers:{'Content-Type':'application/json','X-Service-Key':key},
        body:JSON.stringify({source:work.source_key,output}),signal:AbortSignal.timeout(75000)});
      if(!response.ok)throw new Error(response.status===422?'The asset could not be decoded.':'The processing service was unavailable.');
      const result=await response.json();
      if(result.media_key!==output+'.mp4'||result.thumbnail_key!==output+'.jpg'||!(result.seconds>0)||!Number.isInteger(result.width)||!Number.isInteger(result.height))throw new Error('Invalid media metadata response.');
      await db.transaction(async tx=>{
        const {rows}=await tx.query("UPDATE jobs SET state='ready',lease_until=NULL,error=NULL,updated_at=now() WHERE asset=$1 AND worker=$2 AND state='processing' RETURNING asset",[work.asset,id]);
        if(rows.length)await tx.query('INSERT INTO renditions VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
          [work.asset,result.media_key,result.thumbnail_key,result.seconds,result.width,result.height]);
      });
    }catch(error){
      await db.query("UPDATE jobs SET state='failed',error=$3,lease_until=NULL,updated_at=now() WHERE asset=$1 AND worker=$2",[work.asset,id,error.message]);
    }
  }
  const tick=()=>{
    if(current)return;
    current=processOne().catch(error=>console.error(JSON.stringify({jobError:error.code||error.name}))).finally(()=>{current=null;});
  };
  const timer=setInterval(tick,1700);
  tick();
  return async()=>{clearInterval(timer);await current;};
}
if(process.argv[1]?.endsWith('worker.mjs')){
  if(!process.env.PROCESSING_URL||!process.env.DATABASE_URL||!process.env.SERVICE_KEY)throw new Error('Worker configuration is missing.');
  const db=await connect({url:process.env.DATABASE_URL});
  const stop=startWorker(db,process.env.PROCESSING_URL,process.env.SERVICE_KEY);
  const shutdown=async()=>{await stop();await db.close();};
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
}
