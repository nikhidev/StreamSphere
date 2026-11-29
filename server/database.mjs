import {PGlite} from '@electric-sql/pglite';
import pg from 'pg';
import {mkdir,readFile} from 'node:fs/promises';
import {dirname} from 'node:path';

export async function connect({url,path}={}){
  let db;
  if(url){
    const pool=new pg.Pool({connectionString:url});
    db={query:pool.query.bind(pool),close:pool.end.bind(pool),async transaction(work){
      const client=await pool.connect();
      try{await client.query('BEGIN');const result=await work(client);await client.query('COMMIT');return result;}
      catch(error){await client.query('ROLLBACK');throw error;}
      finally{client.release();}
    }};
  }else{
    if(path)await mkdir(dirname(path),{recursive:true});
    db=new PGlite(path);
  }
  const schema=await readFile(new URL('../db/schema.sql',import.meta.url),'utf8');
  const samples=[
    ['above','Above the Timberline','Nature','Follow the last light over a remote mountain range in this short visual study.',2026,'free'],
    ['blue','Into the Blue','Ocean','A quiet drift through color and movement at the edge of the sea.',2025,'plus'],
    ['city','After the Last Train','Cities','The small details of a city change when its rush hour ends.',2026,'plus'],
    ['forest','The Quiet Grove','Nature','An unhurried look at the spaces between the trees.',2025,'free'],
  ];
  await db.transaction(async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(10380)');
    if(url)await tx.query(schema);else await tx.exec(schema);
    await tx.query("INSERT INTO accounts VALUES ('viewer','Avery Chen','viewer'),('guest','Jordan Rao','viewer'),('editor','Sam Patel','editor'),('operations','Riley Sen','operations'),('support','Casey Das','support'),('admin','Taylor Shah','admin') ON CONFLICT DO NOTHING");
    await tx.query("INSERT INTO subscriptions VALUES ('viewer','active',now()+interval '30 days'),('guest','expired',now()-interval '1 day') ON CONFLICT DO NOTHING");
    for(const [index,item] of samples.entries()){
      const [id,name,genre,summary,year,tier]=item;
      const asset='04790519-9a05-48e5-8bb8-872c25c1f79'+index;
      await tx.query("INSERT INTO titles VALUES ($1,$2,$3,$4,$5,$6,$7,'published',$8) ON CONFLICT DO NOTHING",[id,name,genre,summary,year,'/posters/'+id+'.jpg',tier,asset]);
      await tx.query("INSERT INTO assets (id,title,mime,source_key) VALUES ($1,$2,'video/mp4',$3) ON CONFLICT DO NOTHING",[asset,id,'seed/'+id+'.mp4']);
      await tx.query("INSERT INTO renditions VALUES ($1,$2,NULL,8,960,540) ON CONFLICT DO NOTHING",[asset,'seed/'+id+'.mp4']);
    }
  });
  return db;
}
