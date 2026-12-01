import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {z} from 'zod';

export const username=z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{2,31}$/);
const registration=z.object({account:username,name:z.string().trim().min(1).max(80),password:z.string().min(12).max(128)});
const derive=promisify(scrypt);
const options={N:32768,r:8,p:3,maxmem:64*1024*1024};

export function publicAccounts(db,Problem,role,enabled,initialize){
  const attempts=new Map();
  let minute=-1,total=0;
  function limit(key,max){
    const slot=Math.floor(Date.now()/60000);
    if(slot!==minute){attempts.clear();minute=slot;total=0;}
    const count=(attempts.get(key)||0)+1;
    if(count>max||total>=120)throw new Problem(429,'Try again in a minute.');
    attempts.set(key,count);total++;
  }
  return {
    limit,
    async create(body){
      if(!enabled)throw new Problem(503,'Account registration is unavailable.');
      const {account,name,password}=registration.parse(body);
      limit('registration',12);
      const salt=randomBytes(16).toString('hex');
      const hash=(await derive(password,salt,64,options)).toString('hex');
      return db.transaction(async tx=>{
        const {rows}=await tx.query('INSERT INTO accounts (id,name,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id,name,role',[account,name,role]);
        const created=rows[0];
        if(!created)throw new Problem(409,'That username is unavailable.');
        await tx.query('INSERT INTO public_credentials (account,salt,password_hash) VALUES ($1,$2,$3)',[account,salt,hash]);
        if(initialize)await initialize(tx,created);
        return created;
      });
    },
    async verify(account,password){
      const {rows:[record]}=await db.query('SELECT salt,password_hash FROM public_credentials WHERE account=$1',[account]);
      const hash=await derive(password||'',record?.salt||'00000000000000000000000000000000',64,options);
      return !!record&&timingSafeEqual(hash,Buffer.from(record.password_hash,'hex'));
    }
  };
}
