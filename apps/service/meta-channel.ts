import {noteActivity,closed} from './operations.ts'
const numeric=value=>/^\d{5,30}$/.test(value??'')
export async function metaWebhook(request,env,db,receive) {
  if(request.method==='GET') {
    const q=new URL(request.url).searchParams
    const challenge=q.get('hub.challenge')
    return env.CLARA_META_VERIFY_TOKEN&&q.get('hub.mode')==='subscribe'&&q.get('hub.verify_token')===env.CLARA_META_VERIFY_TOKEN&&/^\d{1,30}$/.test(challenge??'')?new Response(challenge):new Response(null,{status:403})
  }
  const raw=new Uint8Array(await request.arrayBuffer())
  const sig=request.headers.get('X-Hub-Signature-256')??''
  if(request.method!=='POST'||raw.length>250000||!env.CLARA_META_APP_SECRET||!/^sha256=[a-f0-9]{64}$/.test(sig)) return new Response(null,{status:403})
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.CLARA_META_APP_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify'])
  if (!await crypto.subtle.verify('HMAC',key,Uint8Array.from(sig.slice(7).match(/../g),x=>parseInt(x,16)),raw)) return new Response(null,{status:403})
  let data
  try {data=JSON.parse(new TextDecoder().decode(raw))} catch {return new Response(null,{status:400})}
  const entries=Array.isArray(data.entry)?data.entry:[]
  if(data.object==='whatsapp_business_account'&&numeric(env.CLARA_WA_PHONE_ID)&&env.CLARA_WA_COMPANY){
    for(const entry of entries) for(const change of entry.changes??[]){
      const value=change.value
      if(value?.metadata?.phone_number_id!==env.CLARA_WA_PHONE_ID) continue
      await noteActivity(db,'WhatsApp Business')
      for (const msg of value.messages??[]) if(msg.type==='text'&&typeof msg.text?.body==='string'&&numeric(msg.from))
        await receive(env.CLARA_WA_COMPANY,{id:msg.id,text:msg.text.body,conversation:msg.from,channel:'whatsapp'})
    }
  }
  if(data.object==='instagram'&&numeric(env.CLARA_INSTAGRAM_ACCOUNT)&&env.CLARA_INSTAGRAM_COMPANY){
    for(const entry of entries.filter(row=>row.id===env.CLARA_INSTAGRAM_ACCOUNT)){
      await noteActivity(db,'Instagram')
      for (const row of entry.messaging??[]) if(!row.message?.is_echo&&typeof row.message?.text==='string'&&numeric(row.sender?.id))
        await receive(env.CLARA_INSTAGRAM_COMPANY,{id:row.message.mid,text:row.message.text,conversation:row.sender.id,channel:'instagram'})
    }
  }
  return Response.json({ok:true})
}
export async function canSendCustomer(db,env,item,now=new Date()) {
  if(env.CLARA_OPERATIONS_ENABLED==='1'&&closed(now)) return false
  if(['whatsapp','instagram'].includes(item.channel)&&now-Date.parse(item.createdAt)>86400000) return false
  if(item.channel==='whatsapp'){
    const agent=await db.get('owner','agent','windows')
    const age=now-Date.parse(agent?.connectedAt??agent?.at??'')
    return Number.isFinite(age)&&age<45000&&env.CLARA_WA_TOKEN&&numeric(env.CLARA_WA_PHONE_ID)&&/^v\d+\.\d+$/.test(env.CLARA_META_VERSION??'')
  }
  if(item.channel==='instagram') return env.CLARA_INSTAGRAM_TOKEN&&numeric(env.CLARA_INSTAGRAM_ACCOUNT)&&/^v\d+\.\d+$/.test(env.CLARA_INSTAGRAM_VERSION??'')
  return env.CLARA_CUSTOMER_SEND_URL&&env.CLARA_CUSTOMER_SEND_TOKEN
}
export async function sendMeta(env,item){
  const wa=item.channel==='whatsapp'
  const [host,version,id,token]=wa?['graph.facebook.com',env.CLARA_META_VERSION,env.CLARA_WA_PHONE_ID,env.CLARA_WA_TOKEN]:
    ['graph.instagram.com',env.CLARA_INSTAGRAM_VERSION,env.CLARA_INSTAGRAM_ACCOUNT,env.CLARA_INSTAGRAM_TOKEN]
  const body=wa?{messaging_product:'whatsapp',to:item.conversation,type:'text',text:{body:item.draft}}:
    {recipient:{id:item.conversation},message:{text:item.draft}}
  const response=await fetch('https://'+host+'/'+version+'/'+id+'/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(8000)})
  const data=await response.json()
  const messageId=wa?data.messages?.[0]?.id:data.message_id
  if(!response.ok||!messageId) throw new Error('Meta no confirmó la entrega')
  return {messageId}
}
