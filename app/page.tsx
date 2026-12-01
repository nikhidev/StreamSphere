'use client';

import {PublicSignup} from './public-signup';
import {FormEvent,useRef,useState} from 'react';
import {QueryClient,QueryClientProvider,useQuery,useQueryClient} from '@tanstack/react-query';
import {z} from 'zod';

type Title={id:string;name:string;genre:string;summary:string;year:number;poster:string;tier:string;visibility:string;seconds?:number};
type Account={id:string;name:string;role:string};
type Grant={id:string;url:string;seconds:number;expires:number};
type Job={asset:string;title:string;state:string;attempts:number;error?:string;seconds?:number;width?:number;height?:number};
type Subscription={state:string;until_at:string|null};
type Nav='Discover'|'My library'|'Subscription'|'Studio'|'Support';
type View={history:Title[];saved:Title[]};
const roles=[['viewer','Viewer'],['editor','Content editor'],['operations','Media operations'],['support','Subscription support'],['admin','Administrator']];
const staff=['editor','operations','admin'];
const editors=['editor','admin'];
const navs:Record<string,Nav[]>={viewer:['Discover','My library','Subscription'],editor:['Studio','Discover'],operations:['Studio','Discover'],support:['Support','Discover'],admin:['Studio','Support','Discover','My library','Subscription']};
const loginSchema=z.object({account:z.string().trim().min(1),password:z.string().min(1)});
async function api<T>(path:string,method='GET',body?:unknown,upload?:File):Promise<T>{
  const response=await fetch('/api/v1'+path,{method,
    headers:upload?{'Content-Type':upload.type||(/\.webm$/i.test(upload.name)?'video/webm':'video/mp4')}:body?{'Content-Type':'application/json'}:undefined,
    body:upload||(body?JSON.stringify(body):undefined)});
  const json=await response.json();
  if(!response.ok)throw new Error(json.error?.message||'Request failed.');
  return json.data;
}
function device(){
  const old=localStorage.getItem('streamsphere-device');
  if(old)return old;
  const id=crypto.randomUUID();localStorage.setItem('streamsphere-device',id);return id;
}
export default function Page(){
  const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}}));
  return <QueryClientProvider client={client}><Workspace/></QueryClientProvider>;
}
function Workspace(){
  const cache=useQueryClient();
  const [nav,setNav]=useState<Nav|null>(null);
  const [genre,setGenre]=useState('');
  const [search,setSearch]=useState('');
  const [term,setTerm]=useState('');
  const [page,setPage]=useState(1);
  const [detail,setDetail]=useState<Title|null>(null);
  const [accountModal,setAccountModal]=useState(false);
  const [role,setRole]=useState('viewer');
  const [create,setCreate]=useState(false);
  const [player,setPlayer]=useState<{title:Title;grant:Grant;start:number}|null>(null);
  const [notice,setNotice]=useState('');
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [playError,setPlayError]=useState('');
  const video=useRef<HTMLVideoElement|null>(null);
  const savedPosition=useRef(-3);
  const config=useQuery({queryKey:['config'],queryFn:()=>api<{registrationEnabled:boolean}>('/config')}).data;
  const user=useQuery({queryKey:['me'],queryFn:()=>api<Account>('/auth/me').catch(()=>null)}).data;
  const visible=user?navs[user.role]||['Discover']:['Discover'] as Nav[];
  const active=nav&&visible.includes(nav)?nav:visible[0];
  const catalogs=useQuery({queryKey:['catalog',term,genre,page],queryFn:()=>api<{items:Title[];total:number}>('/catalog?'+new URLSearchParams({q:term,genre,page:String(page)}))});
  const library=useQuery({queryKey:['library',user?.id],queryFn:()=>api<View>('/library'),enabled:!!user&&['viewer','admin'].includes(user.role)});
  const recommendations=useQuery({queryKey:['recommendations',user?.id],queryFn:()=>api<{items:Title[]}>('/recommendations'),enabled:!!user&&active==='Discover'&&['viewer','admin'].includes(user.role)});
  const billing=useQuery({queryKey:['billing',user?.id],queryFn:()=>api<Subscription>('/subscription'),enabled:active==='Subscription'&&!!user});
  const support=useQuery({queryKey:['support',user?.id],queryFn:()=>api<(Subscription&Account)[]>('/support/subscriptions'),enabled:active==='Support'&&!!user});
  const titles=useQuery({queryKey:['titles',user?.id],queryFn:()=>api<Title[]>('/admin/titles'),enabled:active==='Studio'&&!!user&&staff.includes(user.role)});
  const jobs=useQuery({queryKey:['jobs',user?.id],queryFn:()=>api<Job[]>('/admin/jobs'),enabled:active==='Studio'&&!!user&&staff.includes(user.role),refetchInterval:2500});
  const feature=catalogs.data?.items.find(title=>title.id==='above')||catalogs.data?.items[0];
  function go(target:Nav){setNav(target);setNotice('');setDetail(null);}
  async function run(work:()=>Promise<string>){
    setBusy(true);setNotice('');setFailed(false);
    try{setNotice(await work());await cache.invalidateQueries({predicate:query=>query.queryKey[0]!=='me'});}
    catch(error){setFailed(true);setNotice(error instanceof Error?error.message:'Try again.');}
    finally{setBusy(false);}
  }
  function submit(event:FormEvent<HTMLFormElement>,work:(form:FormData)=>Promise<string>){
    event.preventDefault();const data=new FormData(event.currentTarget);void run(()=>work(data));
  }
  function play(title:Title){
    if(!user){setAccountModal(true);return;}
    void run(async()=>{
      const grant=await api<Grant>('/playback','POST',{title:title.id,device:device()});
      const previous=library.data?.history.find(item=>item.id===title.id)?.seconds||0;
      savedPosition.current=-3;setPlayError('');
      setPlayer({title,grant,start:previous<grant.seconds-.8?previous:0});
      return '';
    });
  }
  function progress(force=false){
    const seconds=video.current?.currentTime;
    if(!player||seconds===undefined||(!force&&Math.abs(seconds-savedPosition.current)<2))return Promise.resolve();
    savedPosition.current=seconds;
    return api('/playback/'+player.grant.id+'/progress','PUT',{seconds}).then(()=>undefined).catch(()=>undefined);
  }
  function closePlayer(){
    if(!player)return;
    const id=player.grant.id;
    void progress(true).then(()=>api('/playback/'+id,'DELETE')).catch(()=>{}).finally(()=>cache.invalidateQueries({queryKey:['library']}));
    setPlayer(null);setPlayError('');
  }
  function save(title:Title){
    if(!user){setAccountModal(true);return;}
    const saved=!!library.data?.saved.find(item=>item.id===title.id);
    void run(async()=>{await api('/playlist/'+title.id,'PUT',{saved:!saved});return saved?'Removed from your list.':'Added to your list.';});
  }
  function reveal(title:Title){
    setNotice('');
    if(title.summary)setDetail(title);
    else void run(async()=>{setDetail(await api<Title>('/catalog/'+title.id));return '';});
  }
  const message=notice?<p role={failed?'alert':'status'} className={'notice '+(failed?'error':'')}>{notice}</p>:null;
  return <>
  <header><div className="shell navline"><button className="brand" onClick={()=>go('Discover')}><span>▶</span> StreamSphere</button>
    {user&&<nav aria-label="Workspace">{visible.map(item=><button key={item} aria-current={active===item?'page':undefined} onClick={()=>go(item)}>{item}</button>)}</nav>}
    <button className="ghost account" onClick={()=>{setNotice('');setAccountModal(true);}}>{user?user.name:'Sign in'}</button></div></header>
  <main>
    {active==='Discover'&&<>
      {feature&&<div className="hero" style={{backgroundImage:'linear-gradient(90deg,#10121bf5,#10121ba6 48%,#10121b24),linear-gradient(0deg,#10121b,transparent 34%),url('+feature.poster+')'}}>
        <div className="shell hero-copy"><p className="kicker">FEATURED SHORT</p><h1>{feature.name}</h1><p>{feature.summary}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={()=>play(feature)}>▶ Play short</button><button className="ghost" onClick={()=>reveal(feature)}>More information</button></div></div>
      </div>}
      <div className="shell catalogue">
        {!accountModal&&!detail&&!player&&message}
        <form className="filters" onSubmit={event=>{event.preventDefault();setTerm(search);setPage(1);}}><label>Search titles<input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Title or keyword"/></label>
        <label>Category<select value={genre} onChange={event=>{setGenre(event.target.value);setPage(1);}}>{['','Nature','Ocean','Cities','Other'].map(item=><option key={item} value={item}>{item||'All categories'}</option>)}</select></label><button className="primary">Search</button></form>
        <h2>{genre||'Explore the catalog'}</h2>
        {catalogs.isPending&&<p>Loading catalog…</p>}{catalogs.error&&<p role="alert">{catalogs.error.message}</p>}
        {catalogs.data?.items.length===0&&<p>No titles match your search.</p>}
        <Cards items={catalogs.data?.items||[]} open={reveal}/>
        {(page>1||(catalogs.data?.total||0)>page*16)&&<div className="actions"><button className="ghost" disabled={page===1} onClick={()=>setPage(page-1)}>Previous page</button><span>Page {page}</span><button className="ghost" disabled={(catalogs.data?.total||0)<=page*16} onClick={()=>setPage(page+1)}>Next page</button></div>}
        {!!recommendations.data?.items.length&&<><h2>Recommended for you</h2><Cards items={recommendations.data.items} open={reveal}/></>}
      </div>
    </>}
    {active!=='Discover'&&<section className="shell workspace"><div className="heading"><h1>{active}</h1>
      {active==='Studio'&&user&&editors.includes(user.role)&&<button className="primary" onClick={()=>{setCreate(true);setNotice('');}}>New title</button>}</div>
      {!accountModal&&!create&&message}
      {[library,billing,support,titles,jobs].map((query,index)=>query.error&&<p key={index} className="notice error" role="alert">{query.error.message}</p>)}
      {active==='My library'&&<>
        <h2>Continue watching</h2>{library.data?.history.length===0&&<p>Your viewing progress will appear here.</p>}<Cards items={library.data?.history||[]} open={reveal}/>
        <h2>My list</h2>{library.data?.saved.length===0&&<p>Save a title from its details.</p>}<Cards items={library.data?.saved||[]} open={reveal}/>
      </>}
      {active==='Subscription'&&<section className="panel"><h2>StreamSphere Plus</h2><p>Current status <strong>{billing.data?.state||'Loading…'}</strong>{billing.data?.until_at&&' · Through '+new Date(billing.data.until_at).toLocaleDateString()}</p><p>Sandbox only. No payment details or charges.</p>
        <button className="primary" disabled={busy||!billing.data} onClick={()=>void run(async()=>{const plan=billing.data?.state==='active'?'cancel':'activate';await api('/subscription/sandbox','POST',{reference:crypto.randomUUID(),plan});return plan==='cancel'?'Plus subscription cancelled.':'Plus subscription activated.';})}>{billing.data?.state==='active'?'Cancel sandbox Plus':'Activate sandbox Plus'}</button></section>}
      {active==='Support'&&<section className="panel"><h2>Viewer subscriptions</h2>{support.data?.map(item=><article className="row" key={item.id}><div><strong>{item.name}</strong><p>{item.id}</p></div><span className="tag">{item.state}</span></article>)}</section>}
      {active==='Studio'&&<>
        <section className="panel"><h2>Catalog titles</h2><p>Upload an MP4 or WebM file up to 18 MB. Publish it after processing succeeds.</p>
          {titles.data?.map(title=><article className="row" key={title.id}><div><strong>{title.name}</strong><p>{title.genre} · {title.tier} · {title.visibility}</p></div>
            {user&&editors.includes(user.role)&&<label>Upload video<input type="file" accept="video/mp4,video/webm" disabled={busy} onChange={event=>{const file=event.target.files?.[0];if(file)void run(async()=>{const result=await api<{duplicate:boolean}>('/admin/titles/'+title.id+'/asset','PUT',undefined,file);return result.duplicate?'This upload already has a processing job.':'Video queued for processing.';});}}/></label>}</article>)}
        </section>
        <section className="panel"><h2>Processing jobs</h2>{jobs.data?.length===0&&<p>No uploads yet.</p>}
          {jobs.data?.map(job=><article className="row" key={job.asset}><div><strong>{titles.data?.find(title=>title.id===job.title)?.name||job.title}</strong><p>{job.attempts} attempts{job.seconds?' · '+job.width+'×'+job.height+' · '+job.seconds.toFixed(1)+' sec':''}</p>{job.error&&<p>{job.error}</p>}</div>
            <div className="actions"><span className="tag">{job.state}</span>{job.state==='failed'&&user&&['operations','admin'].includes(user.role)&&<button className="ghost" onClick={()=>void run(async()=>{await api('/admin/jobs/'+job.asset+'/retry','POST');return 'Job queued again.';})}>Retry</button>}
            {job.state==='ready'&&user&&editors.includes(user.role)&&<button className="primary" disabled={busy} onClick={()=>void run(async()=>{await api('/admin/titles/'+job.title+'/publish','PUT',{asset:job.asset});return 'Title published.';})}>Publish</button>}</div></article>)}
        </section>
      </>}
    </section>}
  </main>
  <footer><div className="shell">StreamSphere · Test media and sandbox subscriptions</div></footer>
  {detail&&!accountModal&&!player&&<Dialog title={detail.name} close={()=>{setDetail(null);setNotice('');}}>
    <img className="detail-poster" src={detail.poster} alt=""/>
    <p>{detail.year} · {detail.genre} · {detail.tier==='plus'?'Plus':'Free'}</p><p>{detail.summary}</p>
    {message}<div className="actions"><button className="primary" disabled={busy} onClick={()=>play(detail)}>Play short</button><button className="ghost" disabled={busy} onClick={()=>save(detail)}>{library.data?.saved.some(item=>item.id===detail.id)?'Remove from my list':'Add to my list'}</button></div>
  </Dialog>}
  {player&&<Dialog title={player.title.name} close={closePlayer} wide>
    <video key={player.grant.id} ref={video} controls autoPlay playsInline src={player.grant.url} onLoadedMetadata={event=>{if(player.start)event.currentTarget.currentTime=player.start;}} onTimeUpdate={()=>void progress()} onPause={()=>void progress(true)} onEnded={()=>void progress(true)} onError={()=>setPlayError('Playback stopped. Your access may have expired.')}/>
    {playError&&<div className="actions"><p role="alert">{playError}</p><button className="ghost" onClick={()=>play(player.title)}>Request new playback</button></div>}
    {message}
  </Dialog>}
  {accountModal&&<Dialog title={user?'Your account':'Sign in to StreamSphere'} close={()=>setAccountModal(false)}>
    {message}
    {!user&&config?.registrationEnabled&&<PublicSignup busy={busy} submit={event=>submit(event,async form=>{
        const next=await api<Account>('/auth/register','POST',{account:form.get('account'),name:form.get('name'),password:form.get('password')});
        cache.setQueryData(['me'],next);setNav(navs[next.role][0]);setAccountModal(false);return 'Signed in as '+next.name+'.';
      })}/>}
      {user?<><p>{user.name} · {roles.find(([key])=>key===user.role)?.[1]}</p><button className="ghost" onClick={()=>void run(async()=>{await api('/auth/logout','POST');cache.setQueryData(['me'],null);setNav(null);setDetail(null);setAccountModal(false);return 'Signed out.';})}>Sign out</button></>:
    <form onSubmit={event=>submit(event,async form=>{
      const data=loginSchema.parse({account:form.get('account'),password:form.get('password')});
      const next=await api<Account>('/auth/login','POST',{...data,account:data.account.toLowerCase(),role});
      cache.setQueryData(['me'],next);setNav(navs[next.role][0]);setAccountModal(false);return 'Signed in as '+next.name+'.';
    })}><label>Sign in as<select value={role} onChange={event=>setRole(event.target.value)}>{roles.map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
      <label>Username<input name="account" required autoComplete="username" autoCapitalize="none"/></label><label>Password<input name="password" required type="password" autoComplete="current-password"/></label><button className="primary" disabled={busy}>Sign in</button></form>}
  </Dialog>}
  {create&&<Dialog title="New title" close={()=>setCreate(false)}>{message}<form onSubmit={event=>submit(event,async form=>{
    await api('/admin/titles','POST',{id:form.get('id'),name:form.get('name'),summary:form.get('summary'),genre:form.get('genre'),year:Number(form.get('year')),tier:form.get('tier')});
    setCreate(false);return 'Draft title created.';
  })}><label>Title<input name="name" required maxLength={100}/></label><label>Catalog ID<input name="id" required pattern="[a-z0-9][a-z0-9-]{0,59}" placeholder="e.g. morning-light"/></label><label>Category<select name="genre">{['Nature','Ocean','Cities','Other'].map(item=><option key={item}>{item}</option>)}</select></label><label>Year<input name="year" type="number" min="1900" max="2100" defaultValue={2026} required/></label><label>Access<select name="tier"><option value="free">Free</option><option value="plus">Plus</option></select></label><label>Summary<textarea name="summary" minLength={10} maxLength={400} required/></label><button className="primary" disabled={busy}>Create draft</button></form></Dialog>}
  </>;
}
function Cards({items,open}:{items:Title[];open:(title:Title)=>void}){
  return <div className="cards">{items.map(item=><article key={item.id}><button className="card" onClick={()=>open(item)}>
    <div className="image"><img src={item.poster} alt=""/><span className="tag">{item.tier==='plus'?'Plus':'Free'}</span></div>
    <div className="card-copy"><h3>{item.name}</h3><p>{item.genre}{item.seconds!==undefined?' · '+item.seconds.toFixed(0)+' sec watched':''}</p></div>
  </button></article>)}</div>;
}
function Dialog({title,children,close,wide=false}:{title:string;children:React.ReactNode;close:()=>void;wide?:boolean}){
  return <dialog className={wide?'wide':undefined} aria-label={title} ref={node=>{if(node&&!node.open)node.showModal();}} onCancel={event=>{event.preventDefault();close();}}>
    <div className="dialog-head"><h2>{title}</h2><button className="ghost" onClick={close}>Close</button></div>{children}</dialog>;
}
