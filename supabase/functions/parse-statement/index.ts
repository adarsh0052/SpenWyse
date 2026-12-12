import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getDocument } from "npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});

Deno.serve(async(req)=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method!=='POST')return reply({error:'Method not allowed'},405);
  const auth=req.headers.get('Authorization');if(!auth)return reply({error:'Authentication required'},401);
  const url=Deno.env.get('SUPABASE_URL')||'';const key=Deno.env.get('SUPABASE_ANON_KEY')||'';
  const client=createClient(url,key,{global:{headers:{Authorization:auth}}});
  const {data:{user},error:userError}=await client.auth.getUser();if(userError||!user)return reply({error:'Authentication required'},401);
  const {path}=await req.json();
  if(typeof path!=='string'||!path.startsWith(`${user.id}/`)||!path.toLowerCase().endsWith('.pdf'))return reply({error:'Invalid statement path'},400);
  const {data:file,error:downloadError}=await client.storage.from('spendwise-documents').download(path);
  if(downloadError||!file)return reply({error:'Could not read the uploaded statement'},400);
  try{
    const pdf=await getDocument({data:new Uint8Array(await file.arrayBuffer()),useSystemFonts:true,isEvalSupported:false}).promise;
    const lines:string[]=[];
    for(let p=1;p<=pdf.numPages;p++){
      const page=await pdf.getPage(p);const content=await page.getTextContent();
      const positioned=(content.items as any[]).filter(x=>typeof x.str==='string').map(x=>({text:x.str.trim(),y:Math.round(x.transform?.[5]||0),x:x.transform?.[4]||0})).filter(x=>x.text);
      const groups=new Map<number,typeof positioned>();for(const item of positioned){const group=groups.get(item.y)||[];group.push(item);groups.set(item.y,group)}
      for(const [,items] of [...groups.entries()].sort((a,b)=>b[0]-a[0]))lines.push(items.sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ').replace(/\s+/g,' ').trim());
    }
    return reply({page_count:pdf.numPages,lines:lines.slice(0,3000)});
  }catch(error){console.error('statement extraction failed',error);return reply({error:'Could not extract text from this PDF. Try a searchable statement PDF or CSV.'},422)}
});
