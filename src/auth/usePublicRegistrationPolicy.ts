import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadPublicRegistrationPolicy } from './public-registration'
import type { PublicRegistrationPolicy } from './public-registration'
export function usePublicRegistrationPolicy() {
  const [policy,setPolicy]=useState<PublicRegistrationPolicy|null>(null)
  useEffect(()=>{const abort=new AbortController();const timer=setTimeout(()=>abort.abort(),5000)
    void loadPublicRegistrationPolicy(supabase,abort.signal).then(value=>{if(!abort.signal.aborted)setPolicy(value)}).catch(()=>{}).finally(()=>clearTimeout(timer))
    return ()=>{abort.abort();clearTimeout(timer)}
  },[])
  return policy
}
