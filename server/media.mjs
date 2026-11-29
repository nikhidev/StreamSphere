import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,stat,writeFile,unlink} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Problem,sign,verify} from './security.mjs';

export const root=resolve(process.env.MEDIA_ROOT||'.data/media');
const seed=resolve('media-seed');
const TTL=120000;
export async function materializeUpload(db,res,title,mime,keyBytes){
  if(!Buffer.isBuffer(keyBytes)||keyBytes.length<16)throw new Problem(400,'Choose a nonempty video file.');
  const header=mime==='video/mp4' ? keyBytes.toString('ascii',4,8)==='ftyp' : keyBytes.subarray(0,4).equals(Buffer.from([26,69,223,163]));
  if(!header)throw new Problem(422,'The upload does not match its video format.');
  const checksum=createHash('sha256').update(keyBytes).digest('hex');
  const id=randomUUID(),relative='inputs/'+id+(mime==='video/mp4'?'.mp4':'.webm');
  let written=false;
  try{
    const result=await db.transaction(async tx=>{
      const {rows}=await tx.query('SELECT id FROM titles WHERE id=$1 FOR UPDATE',[title]);
      if(!rows.length)throw new Problem(404,'Title not found.');
      const duplicate=(await tx.query('SELECT a.id,j.state FROM assets a JOIN jobs j ON j.asset=a.id WHERE a.title=$1 AND a.checksum=$2',[title,checksum])).rows[0];
      if(duplicate)return {duplicate:true,...duplicate};
      await mkdir(resolve(root,'inputs'),{recursive:true});
      await writeFile(resolve(root,relative),keyBytes,{flag:'wx'});
      written=true;
      await tx.query('INSERT INTO assets (id,title,mime,source_key,checksum) VALUES ($1,$2,$3,$4,$5)',[id,title,mime,relative,checksum]);
      await tx.query("INSERT INTO jobs(asset,state) VALUES ($1,'queued')",[id]);
      return {id,state:'queued',duplicate:false};
    });
    res.status(result.duplicate?200:201).json({data:result});
  }catch(error){
    if(written)await unlink(resolve(root,relative)).catch(()=>{});
    throw error;
  }
}
export async function grant(db,req,title,device,key){
  return db.transaction(async tx=>{
    await tx.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[req.user.id]);
    const item=(await tx.query(`SELECT t.*,r.seconds FROM titles t JOIN renditions r ON r.asset=t.asset_id
      WHERE t.id=$1 AND t.visibility='published'`,[title])).rows[0];
    if(!item)throw new Problem(404,'That title is unavailable.');
    const entitlementEnd=await checkEntitlement(tx,req.user.id,item.tier);
    const {rows}=await tx.query(`SELECT DISTINCT p.device FROM play_sessions p JOIN sessions s ON s.token=p.login_token
      WHERE p.account=$1 AND NOT p.revoked AND p.expires>clock_timestamp() AND s.expires>clock_timestamp()`,[req.user.id]);
    if(rows.length>=2&&!rows.some(row=>row.device===device))throw new Problem(409,'Two devices are already playing. Close one player first.');
    await tx.query(`INSERT INTO devices (account,id) VALUES ($1,$2) ON CONFLICT(account,id) DO UPDATE SET last_seen=now()`,[req.user.id,device]);
    await tx.query('UPDATE play_sessions SET revoked=true WHERE account=$1 AND device=$2 AND NOT revoked',[req.user.id,device]);
    const id=randomUUID(),expires=Math.min(Date.now()+TTL,entitlementEnd);
    await tx.query('INSERT INTO play_sessions (id,account,title,asset,device,expires,login_token) VALUES ($1,$2,$3,$4,$5,$6,$7)',[id,req.user.id,title,item.asset_id,device,new Date(expires).toISOString(),req.loginToken]);
    return {id,expires,url:'/api/v1/stream/'+sign(id,expires,key),seconds:item.seconds};
  });
}
async function checkEntitlement(db,account,tier){
  if(tier==='free')return Infinity;
  const {rows}=await db.query("SELECT until_at FROM subscriptions WHERE account=$1 AND state='active' AND until_at>clock_timestamp()",[account]);
  if(!rows.length)throw new Problem(403,'An active Plus subscription is required.');
  return new Date(rows[0].until_at).getTime();
}
export async function checkGrant(db,req,id){
  const {rows}=await db.query(`SELECT p.*,t.tier,r.media_key,r.seconds FROM play_sessions p JOIN titles t ON t.id=p.title
    JOIN renditions r ON r.asset=p.asset WHERE p.id=$1 AND p.account=$2 AND p.login_token=$3 AND NOT p.revoked
    AND p.expires>clock_timestamp() AND t.visibility='published' AND t.asset_id=p.asset`,[id,req.user.id,req.loginToken]);
  if(!rows.length)throw new Problem(403,'This player session is no longer valid.');
  await checkEntitlement(db,req.user.id,rows[0].tier);
  return rows[0];
}
export async function stream(db,req,res,key){
  const row=await checkGrant(db,req,verify(req.params.token,key));
  const mediaKey=row.media_key;
  const filename=/^seed\/[a-z]+\.mp4$/.test(mediaKey)?resolve(seed,mediaKey.slice(5)):
    /^outputs\/[a-f0-9-]{36}\.mp4$/.test(mediaKey)?resolve(root,mediaKey):null;
  if(!filename)throw new Problem(503,'Media is unavailable.');
  let size;
  try{size=(await stat(filename)).size;}catch{throw new Problem(503,'Media is unavailable.');}
  res.set({'Accept-Ranges':'bytes','Content-Type':'video/mp4','Cache-Control':'private, no-store'});
  let start=0,end=size-1;
  if(req.headers.range){
    const requested=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!requested||(!requested[1]&&!requested[2]))return res.status(416).set('Content-Range','bytes */'+size).end();
    if(requested[1]){start=Number(requested[1]);if(requested[2])end=Math.min(end,Number(requested[2]));}
    else start=Math.max(0,size-Number(requested[2]));
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=size)return res.status(416).set('Content-Range','bytes */'+size).end();
    res.status(206).set('Content-Range','bytes '+start+'-'+end+'/'+size);
  }
  res.set('Content-Length',String(end-start+1));
  if(req.method==='HEAD')return res.end();
  await pipeline(createReadStream(filename,{start,end}),res).catch(error=>{if(!res.destroyed)throw error;});
}
