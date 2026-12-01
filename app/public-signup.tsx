import {useState,type FormEvent} from 'react';

export function PublicSignup({busy,submit}:{busy:boolean;submit:(event:FormEvent<HTMLFormElement>)=>void}){
  const [open,setOpen]=useState(false);
  return open?<form onSubmit={submit} aria-label="Create an account">
    <label>Username<input name="account" autoComplete="username" minLength={3} maxLength={32} required/></label>
    <label>Name<input name="name" autoComplete="name" maxLength={80} required/></label>
    <label>Password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>
    <button className="primary" disabled={busy}>Create account</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancel signup</button>
  </form>:<button type="button" className="secondary" disabled={busy} onClick={()=>setOpen(true)}>Create an account</button>;
}
