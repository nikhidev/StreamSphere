import {publicAccounts,username} from './public-accounts.mjs';
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';

export class Problem extends Error {
  constructor(status,message){super(message);this.status=status;}
}
export const uuid=z.string().uuid();
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const permit=(req,roles)=>{
  if(!roles.includes(req.user.role))throw new Problem(403,'Your role cannot perform this action.');
};
const role=z.enum(['viewer','editor','operations','support','admin']);
const accounts=z.enum(['viewer','guest','editor','operations','support','admin']);
const readCookie=req=>/(?:^|;\s*)stream_session=([\w-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1];

export function installAuth(api,db,{passwords={},registrationEnabled=false,secure=false}={}){
  const cookie={httpOnly:true,sameSite:'strict',secure,path:'/',maxAge:28800000};
  const publicUsers=publicAccounts(db,Problem,'viewer',registrationEnabled);
  async function issue(req,res,user,rotate=false){
    const raw=randomBytes(32).toString('base64url');
    await db.transaction(async tx=>{
      const previous=readCookie(req);
      if(previous){
        const {rows}=await tx.query('DELETE FROM sessions WHERE token=$1 RETURNING token',[digest(previous)]);
        if(rotate&&!rows.length)throw new Problem(401,'Session already rotated.');
      }
      await tx.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '8 hours',true)",[digest(raw),user.id]);
    });
    res.cookie('stream_session',raw,cookie).json({data:user});
  }
  api.get('/config',(req,res)=>res.json({data:{registrationEnabled}}));
  api.post('/auth/register',async(req,res)=>{
    await issue(req,res,await publicUsers.create(req.body));
  });
  api.post('/auth/login',async(req,res)=>{
    const {account,password,role:selectedRole}=z.object({account:username,password:z.string().max(128).optional(),role:role.optional()}).parse(req.body);
    const seeded=accounts.safeParse(account).success;
    publicUsers.limit('login:'+account,12);
    const expected=seeded&&Object.hasOwn(passwords,account)?passwords[account]:null;
    const verified=seeded
      ?typeof expected==='string'&&expected.length>=16&&timingSafeEqual(Buffer.from(digest(expected)),Buffer.from(digest(password||'')))
      :await publicUsers.verify(account,password);
    if(!verified)throw new Problem(401,'Invalid username or password.');
    const {rows}=await db.query('SELECT * FROM accounts WHERE id=$1',[account]);
    if(!rows.length)throw new Problem(401,'Invalid username or password.');
    if(selectedRole&&rows[0].role!==selectedRole)throw new Problem(401,'Account does not match the selected role.');
    await issue(req,res,rows[0]);
  });
  api.use(async(req,res,next)=>{
    const raw=readCookie(req);
    if(!raw)throw new Problem(401,'Sign in to continue.');
    const session=digest(raw);
    const {rows}=await db.query('SELECT a.* FROM accounts a JOIN sessions s ON s.account=a.id WHERE s.token=$1 AND s.expires>now() AND s.password_verified',[session]);
    if(!rows.length)throw new Problem(401,'Sign in again.');
    req.user=rows[0];req.loginToken=session;next();
  });
  api.get('/auth/me',(req,res)=>res.json({data:req.user}));
  api.post('/auth/refresh',(req,res)=>issue(req,res,req.user,true));
  api.post('/auth/logout',async(req,res)=>{
    await db.query('DELETE FROM sessions WHERE token=$1',[req.loginToken]);
    res.clearCookie('stream_session',{path:'/',secure,httpOnly:true,sameSite:'strict'}).json({data:{signedOut:true}});
  });
}
export function sign(id,expires,key){
  const value=id+'.'+expires;
  return value+'.'+createHmac('sha256',key).update(value).digest('base64url');
}
export function verify(token,key,now=Date.now()){
  if(typeof token!=='string'||token.length>130)throw new Problem(403,'Invalid playback grant.');
  const [id,expiry,mac,...extra]=token.split('.');
  if(!uuid.safeParse(id).success||!/^[0-9]{13}$/.test(expiry||'')||!/^[\w-]{43}$/.test(mac||'')||extra.length)throw new Problem(403,'Invalid playback grant.');
  const expected=sign(id,Number(expiry),key).split('.')[2];
  if(Number(expiry)<=now||!timingSafeEqual(Buffer.from(mac),Buffer.from(expected)))throw new Problem(403,'Playback grant expired or invalid.');
  return id;
}
