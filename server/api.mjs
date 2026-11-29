import express from 'express';
import {randomUUID} from 'node:crypto';
import {stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {z,ZodError} from 'zod';
import {installAuth,permit,Problem,uuid} from './security.mjs';
import {grant,stream,checkGrant,materializeUpload,root} from './media.mjs';

const slug=z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/);
const editors=['editor','admin'],ops=['operations','admin'],staff=['editor','operations','admin'];
const reply=(res,data,status=200)=>res.status(status).json({data});
const projection='id,name,genre,summary,year,poster,tier,visibility';
export function apiFor(db,{playKey,...authOptions}){
  if(typeof playKey!=='string'||playKey.length<32)throw new Error('PLAYBACK_KEY must contain at least 32 characters.');
  const api=express();
  api.disable('x-powered-by');
  let requests=0,failures=0;
  api.use((req,res,next)=>{
    req.requestId=randomUUID();requests++;
    res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Request-Id':req.requestId,'Referrer-Policy':'no-referrer'});
    res.on('finish',()=>{
      if(res.statusCode>=500)failures++;
      if(process.env.REQUEST_LOGS==='1')console.log(JSON.stringify({id:req.requestId,method:req.method,route:req.route?.path,status:res.statusCode}));
    });
    if(!['GET','HEAD'].includes(req.method)&&req.headers.origin){
      try{if(new URL(req.headers.origin).host!==req.headers.host)throw new Error();}
      catch{return next(new Problem(403,'Cross-origin request rejected.'));}
    }
    next();
  });
  api.use(express.json({limit:'24kb'}));
  api.get('/health',(req,res)=>reply(res,{status:'ok'}));
  api.get('/ready',async(req,res)=>{await db.query('SELECT 1');reply(res,{status:'ready'});});
  api.get('/metrics',(req,res)=>res.type('text/plain').send('streamsphere_http_requests_total '+requests+'\nstreamsphere_http_failures_total '+failures+'\n'));
  api.get('/catalog',async(req,res)=>{
    const {q,genre,page}=z.object({q:z.string().trim().max(80).default(''),genre:z.string().max(40).default(''),page:z.coerce.number().int().min(1).max(100).default(1)}).parse(req.query);
    const {rows}=await db.query(`SELECT ${projection},count(*) OVER()::int AS total FROM titles WHERE visibility='published'
      AND strpos(lower(name||' '||summary),lower($1))>0 AND ($2='' OR genre=$2) ORDER BY year DESC,id LIMIT 16 OFFSET $3`,[q,genre,(page-1)*16]);
    reply(res,{items:rows,page,total:rows[0]?.total||0});
  });
  api.get('/catalog/:id',async(req,res)=>{
    const {rows}=await db.query(`SELECT ${projection} FROM titles WHERE id=$1 AND visibility='published'`,[slug.parse(req.params.id)]);
    if(!rows.length)throw new Problem(404,'Title not found.');
    reply(res,rows[0]);
  });
  installAuth(api,db,authOptions);
  api.get('/library',async(req,res)=>{
    const history=(await db.query(`SELECT t.id,t.name,t.genre,t.poster,t.tier,p.seconds FROM progress p JOIN titles t ON t.id=p.title
      WHERE p.account=$1 AND t.visibility='published' ORDER BY p.updated_at DESC LIMIT 25`,[req.user.id])).rows;
    const saved=(await db.query(`SELECT t.id,t.name,t.genre,t.poster,t.tier FROM playlist p JOIN titles t ON t.id=p.title
      WHERE p.account=$1 AND t.visibility='published' ORDER BY p.added_at DESC LIMIT 50`,[req.user.id])).rows;
    reply(res,{history,saved});
  });
  api.put('/playlist/:id',async(req,res)=>{
    const id=slug.parse(req.params.id);
    const {saved}=z.object({saved:z.boolean()}).parse(req.body);
    if(saved){
      const content=await db.query("SELECT 1 FROM titles WHERE id=$1 AND visibility='published'",[id]);
      if(!content.rows.length)throw new Problem(404,'Title not found.');
      await db.query('INSERT INTO playlist(account,title) VALUES ($1,$2) ON CONFLICT DO NOTHING',[req.user.id,id]);
    }else await db.query('DELETE FROM playlist WHERE account=$1 AND title=$2',[req.user.id,id]);
    reply(res,{id,saved});
  });
  api.post('/playback',async(req,res)=>{
    permit(req,['viewer','admin']);
    const {title,device}=z.object({title:slug,device:uuid}).parse(req.body);
    reply(res,await grant(db,req,title,device,playKey),201);
  });
  api.get('/stream/:token',(req,res)=>stream(db,req,res,playKey));
  api.delete('/playback/:id',async(req,res)=>{
    await db.query('UPDATE play_sessions SET revoked=true WHERE id=$1 AND account=$2 AND login_token=$3',[uuid.parse(req.params.id),req.user.id,req.loginToken]);
    reply(res,{closed:true});
  });
  api.put('/playback/:id/progress',async(req,res)=>{
    const {seconds}=z.object({seconds:z.number().finite().min(0)}).parse(req.body);
    const item=await checkGrant(db,req,uuid.parse(req.params.id));
    if(seconds>item.seconds+1)throw new Problem(422,'Position is outside the video.');
    const bounded=Math.min(seconds,item.seconds);
    await db.query(`INSERT INTO progress (account,title,seconds) VALUES ($1,$2,$3)
      ON CONFLICT(account,title) DO UPDATE SET seconds=excluded.seconds,updated_at=now()`,[req.user.id,item.title,bounded]);
    reply(res,{seconds:bounded});
  });
  api.get('/subscription',async(req,res)=>{
    const {rows}=await db.query(`SELECT CASE WHEN state='active' AND until_at<=clock_timestamp() THEN 'expired' ELSE state END AS state,
      until_at FROM subscriptions WHERE account=$1`,[req.user.id]);
    reply(res,rows[0]||{state:'none',until_at:null});
  });
  api.post('/subscription/sandbox',async(req,res)=>{
    permit(req,['viewer','admin']);
    const {reference,plan}=z.object({reference:uuid,plan:z.enum(['activate','cancel'])}).parse(req.body);
    const state=await db.transaction(async tx=>{
      await tx.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[req.user.id]);
      const old=(await tx.query('SELECT account,plan FROM sandbox_events WHERE id=$1',[reference])).rows[0];
      if(old&&(old.account!==req.user.id||old.plan!==plan))throw new Problem(409,'That event reference is already in use.');
      if(!old){
        await tx.query('INSERT INTO sandbox_events(id,account,plan) VALUES ($1,$2,$3)',[reference,req.user.id,plan]);
        if(plan==='activate')await tx.query(`INSERT INTO subscriptions VALUES ($1,'active',now()+interval '30 days')
          ON CONFLICT(account) DO UPDATE SET state='active',until_at=excluded.until_at`,[req.user.id]);
        else{
          await tx.query(`INSERT INTO subscriptions VALUES ($1,'cancelled',now()) ON CONFLICT(account) DO UPDATE SET state='cancelled',until_at=now()`,[req.user.id]);
          await tx.query("UPDATE play_sessions p SET revoked=true FROM titles t WHERE t.id=p.title AND p.account=$1 AND t.tier='plus'",[req.user.id]);
        }
      }
      return (await tx.query('SELECT * FROM subscriptions WHERE account=$1',[req.user.id])).rows[0];
    });
    reply(res,state);
  });
  api.get('/support/subscriptions',async(req,res)=>{
    permit(req,['support','admin']);
    const {rows}=await db.query(`SELECT a.id,a.name,CASE WHEN s.state='active' AND s.until_at<=clock_timestamp()
      THEN 'expired' ELSE coalesce(s.state,'none') END AS state,s.until_at FROM accounts a LEFT JOIN subscriptions s ON s.account=a.id
      WHERE a.role='viewer' ORDER BY a.id LIMIT 100`);
    reply(res,rows);
  });
  api.get('/recommendations',async(req,res)=>{
    const catalogue=(await db.query(`SELECT ${projection} FROM titles WHERE visibility='published' ORDER BY year DESC,id LIMIT 100`)).rows;
    const history=(await db.query(`SELECT t.genre,p.seconds FROM progress p JOIN titles t ON t.id=p.title WHERE p.account=$1 ORDER BY p.updated_at DESC LIMIT 50`,[req.user.id])).rows;
    if(process.env.PROCESSING_URL){
      try{
        const response=await fetch(new URL('/recommend',process.env.PROCESSING_URL),{method:'POST',headers:{'Content-Type':'application/json','X-Service-Key':process.env.SERVICE_KEY||''},body:JSON.stringify({items:catalogue,history}),signal:AbortSignal.timeout(1800)});
        if(response.ok)return reply(res,await response.json());
      }catch{}
    }
    reply(res,{items:catalogue.slice(0,8),watched:history.length});
  });
  api.get('/admin/titles',async(req,res)=>{
    permit(req,staff);
    const {rows}=await db.query(`SELECT ${projection},asset_id FROM titles ORDER BY name LIMIT 100`);
    reply(res,rows);
  });
  api.post('/admin/titles',async(req,res)=>{
    permit(req,editors);
    const input=z.object({id:slug,name:z.string().trim().min(2).max(100),genre:z.enum(['Nature','Ocean','Cities','Other']),
      summary:z.string().trim().min(10).max(400),year:z.number().int().min(1900).max(2100),tier:z.enum(['free','plus'])}).parse(req.body);
    await db.query("INSERT INTO titles VALUES ($1,$2,$3,$4,$5,'/posters/forest.jpg',$6,'draft',NULL)",[input.id,input.name,input.genre,input.summary,input.year,input.tier]);
    reply(res,{id:input.id},201);
  });
  api.put('/admin/titles/:id/asset',express.raw({type:['video/mp4','video/webm'],limit:'18mb'}),async(req,res)=>{
    permit(req,editors);
    const mime=req.headers['content-type'];
    if(!['video/mp4','video/webm'].includes(mime))throw new Problem(415,'Choose MP4 or WebM video.');
    await materializeUpload(db,res,slug.parse(req.params.id),mime,req.body);
  });
  api.get('/admin/jobs',async(req,res)=>{
    permit(req,staff);
    const {rows}=await db.query(`SELECT j.asset,j.state,j.attempts,j.error,a.title,r.seconds,r.width,r.height
      FROM jobs j JOIN assets a ON a.id=j.asset LEFT JOIN renditions r ON r.asset=j.asset ORDER BY j.updated_at DESC LIMIT 100`);
    reply(res,rows);
  });
  api.post('/admin/jobs/:id/retry',async(req,res)=>{
    permit(req,ops);
    const id=uuid.parse(req.params.id);
    const result=await db.query("UPDATE jobs SET state='queued',attempts=0,error=NULL,worker=NULL,lease_until=NULL,updated_at=now() WHERE asset=$1 AND state='failed' RETURNING asset",[id]);
    if(!result.rows.length)throw new Problem(409,'Only failed jobs can be retried.');
    reply(res,{id,state:'queued'});
  });
  api.put('/admin/titles/:id/publish',async(req,res)=>{
    permit(req,editors);
    const id=slug.parse(req.params.id),{asset}=z.object({asset:uuid}).parse(req.body);
    const ready=(await db.query(`SELECT r.media_key FROM renditions r JOIN assets a ON a.id=r.asset WHERE r.asset=$1 AND a.title=$2`,[asset,id])).rows[0];
    if(!ready)throw new Problem(409,'A processed asset for this title is required.');
    if(ready.media_key.startsWith('outputs/'))try{await stat(resolve(root,ready.media_key));}catch{throw new Problem(503,'Processed media is unavailable.');}
    await db.query("UPDATE titles SET asset_id=$2,visibility='published' WHERE id=$1",[id,asset]);
    reply(res,{id,visibility:'published'});
  });
  api.use((req,res,next)=>next(new Problem(404,'Endpoint not found.')));
  api.use((error,req,res,next)=>{
    if(res.headersSent)return next(error);
    const code=error instanceof Problem?error.status:error instanceof ZodError?400:error.code==='23505'?409:error.type==='entity.too.large'?413:error.type==='entity.parse.failed'?400:500;
    if(code===500)console.error(JSON.stringify({id:req.requestId,error:error.code||error.name}));
    res.status(code).json({error:{message:error instanceof Problem?error.message:code===400?'Check the request fields.':code===409?'That record already exists.':code===413?'Video is larger than 18 MB.':'The request could not be completed.',requestId:req.requestId}});
  });
  return api;
}
