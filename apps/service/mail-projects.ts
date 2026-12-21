import {storeProjectAttachment} from './workspaces.ts'
import {spawn} from 'node:child_process'
import {approve,permit} from './approval.ts'

const check=(ok,status,message)=>{if(!ok)throw Object.assign(new Error(message),{status})}
const stamp=()=>new Date().toISOString()
const address=/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i
export const projectMailEnabled=env=>env.LOCAL_SIM==='1'&&env.CLARA_STRICT_APPROVALS==='1'&&env.CLARA_P02_MAIL==='1'
export async function providerMail(env,payload){
 const runtime=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  ['PATH','SYSTEMROOT','SYSTEMDRIVE','TEMP','TMP','PATHEXT','WINDIR'].includes(key.toUpperCase())))
 const account=JSON.parse(env.CLARA_P02_MAIL_ACCOUNTS)[payload.project]
 runtime.CLARA_P02_MAIL_ACCOUNTS=JSON.stringify({[payload.project]:account})
 return new Promise((resolve,reject)=>{
  const proc=spawn('python',['-B','agent/correo_proveedor.py'],{env:runtime,windowsHide:true,stdio:['pipe','pipe','ignore']})
  const timer=setTimeout(()=>proc.kill(),25000)
  let size=0
  const blocks=[]
  proc.stdout.on('data',data=>{
   size+=data.length
   if(size>250000)proc.kill()
   else blocks.push(data)
  })
  proc.stdin.on('error',()=>{})
  proc.on('error',()=>{clearTimeout(timer);reject(new Error('No se inició el proveedor.'))})
  proc.on('close',code=>{
   clearTimeout(timer)
   if(code!==0)return reject(new Error('Proveedor no confirmado.'))
   try{resolve(JSON.parse(Buffer.concat(blocks).toString('utf8')))}catch{reject(new Error('Respuesta inválida.'))}
  })
  proc.stdin.end(JSON.stringify(payload))
 })
}
function classifyMessage(message){
 const text=(message.subject+' '+message.text).toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
 if(/\b(vencimiento|vence|fecha limite|pago pendiente)\b/u.test(text))return 'vencimiento posible'
 if(/\b(presupuesto|cotizacion|propuesta comercial)\b/u.test(text))return 'oportunidad posible'
 if(/\b(confirmar|reunion|compromiso|entrega)\b/u.test(text))return 'compromiso posible'
 return 'sin clasificar'
}
export async function projectMail(db,env,project,method,body={},provider=providerMail){
 check(projectMailEnabled(env),403,'Correo del Pedido 2 desactivado.')
 check((await db.get('workspaces','project',project))?.state==='active',404,'Proyecto no disponible.')
 let rights={}
 try{rights=JSON.parse(env.CLARA_P02_MAIL_PERMISSIONS??'{}')?.[project]??{}}catch{}
 let accounts={}
 try{accounts=JSON.parse(env.CLARA_P02_MAIL_ACCOUNTS??'{}')??{}}catch{}
 const account=Object.hasOwn(accounts,project)?accounts[project]:null
 const sameAccount=Object.values(accounts).filter(x=>String(x?.user).toLowerCase()===String(account?.user).toLowerCase()).length
 check(typeof account?.user==='string'&&address.test(account.user)&&sameAccount===1,409,'Vinculá una cuenta distinta para el proyecto.')
 const scope='project:'+project
 if(method==='POST'&&body.operation==='capabilities')
  return {read:rights.read===true,draft:rights.draft===true,send:rights.send===true}
 if(method==='GET'){
  check(rights.draft===true,403,'Borradores no autorizados.')
  return (await db.list(scope,'mail_draft')).slice(-25)
 }
 if(body.operation==='read'){
  check(rights.read===true&&body.authorize===true,403,'Lectura de correo no autorizada.')
  const count=Number.isInteger(body.count)?Math.min(10,Math.max(1,body.count)):5
  try{
   const messages=await provider(env,{project,action:'read',count})
   check(Array.isArray(messages),502,'Respuesta de correo no válida.')
   const marked=[]
   for(const message of messages){
    const category=classifyMessage(message)
    marked.push({...message,category})
    if(/^\d{1,12}$/.test(message.validity??'')&&/^\d{1,12}$/.test(message.uid??'')){
     for(const file of (message.attachments??[]).slice(0,12)){
      if(Number.isInteger(file.part)&&file.part>=0&&file.part<12&&/^[a-f0-9]{64}$/.test(file.sha256))
       await db.put(scope,'mail_message_attachment',{id:[message.validity,message.uid,file.part].join(':'),
        sha256:file.sha256,name:file.name})
     }
     if(category!=='sin clasificar')await db.create(scope,'mail_notice',{id:message.validity+':'+message.uid,category,at:stamp()})
    }
   }
   return {messages:marked,notices:(await db.list(scope,'mail_notice')).slice(-25),
    source:'Correo externo sin autoridad para conceder permisos.'}
  }
  catch{throw Object.assign(new Error('El proveedor no confirmó la lectura.'),{status:502})}
 }
 if(body.operation==='save-attachment'){
  check(rights.read===true&&body.authorize===true,403,'Lectura de adjuntos no autorizada.')
  const {uid,validity,part,sha256}=body
  check(typeof uid==='string'&&/^\d{1,12}$/.test(uid)&&typeof validity==='string'&&/^\d{1,12}$/.test(validity)&&
   Number.isInteger(part)&&part>=0&&part<12&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256),
   400,'Referencia de adjunto inválida.')
  const record=await db.get(scope,'mail_message_attachment',[validity,uid,part].join(':'))
  check(record?.sha256===sha256,409,'Volvé a consultar el correo y elegí el adjunto exacto.')
  const item=await provider(env,{project,action:'attachment',uid,validity,part,sha256})
  check(item?.sha256===sha256&&item.name===record.name&&typeof item.base64==='string'&&item.base64.length<220000,409,'Cambió el adjunto.')
  const digest=await crypto.subtle.digest('SHA-256',Uint8Array.from(atob(item.base64),c=>c.charCodeAt(0)))
  check(Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')===sha256,409,'La huella del adjunto no coincide.')
  return storeProjectAttachment(db,env,project,{name:item.name,base64:item.base64},'mail-'+validity+'-'+uid+'-'+part)
 }
 if(body.operation==='draft'){
  check(rights.draft===true,403,'Borradores no autorizados.')
  const {to,subject,text}=body
  check(typeof to==='string'&&to.length<=240&&address.test(to)&&typeof subject==='string'&&subject.trim()&&
   subject.length<=180&&!/[\r\n]/.test(subject)&&typeof text==='string'&&text.trim()&&text.length<=8000,400,'Borrador inválido.')
  const draft={id:crypto.randomUUID(),to,subject,text,state:'draft',at:stamp()}
  await db.create(scope,'mail_draft',draft)
  return draft
 }
 check(body.operation==='send'&&rights.send===true&&body.authorize===true,403,'Envío no autorizado.')
 const draft=await db.get(scope,'mail_draft',body.id)
 check(draft,404,'Borrador no encontrado en este proyecto.')
 if(draft.state==='sending'&&Date.now()-Date.parse(draft.at)>60000){
  await db.change(scope,'mail_draft',draft,{...draft,state:'review'})
  return {state:'review'}
 }
 if(draft.state!=='draft')return {state:draft.state}
 check(body.to===draft.to&&body.subject===draft.subject&&body.text===draft.text,409,'Revisá la versión actual del borrador.')
 const proposal={project,operation:'send',destination:draft.to,
  args:{adapter:'smtp',id:draft.id,subject:draft.subject,text:draft.text}}
 const sending={...draft,state:'sending',at:stamp()}
 check(await db.change(scope,'mail_draft',draft,sending),409,'El envío ya se reservó.')
 try{
  const authority={...proposal,source:'owner',expires:Date.now()+60000}
  const approval=await approve(db,authority,proposal)
  check(await permit(db,authority,approval,proposal),403,'Envío fuera de alcance.')
  const result=await provider(env,{project,action:'send',draft})
  check(typeof result?.receipt==='string'&&result.receipt==='<'+draft.id+'@clara.local>',502,'Entrega incierta.')
  await db.change(scope,'mail_draft',sending,{...sending,state:'sent'})
  return {state:'sent'}
 }catch{
  await db.change(scope,'mail_draft',sending,{...sending,state:'review'})
  return {state:'review'}
 }
}
