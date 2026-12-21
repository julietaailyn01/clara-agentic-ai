import {safeCanvaEdit} from './canva-link.mjs'
import {planningBrands} from './planning.ts'

const scope='owner'
const norm=text=>String(text??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase()
const revision=/\b(?:achic\w*|agrand\w*|subilo|bajalo|mas aire|mas delicad\w*|retoc\w*|ajusta\w*|cambia\w*|correg\w*)\b/
const protection=/\b(?:publica\w*|no (?:me )?(?:hagas|edites|crees)|como (?:puedo|hago)|supongamos|ejemplo de)\b/
export async function activeVisual(db,key) {
  const pointer=await db.get(scope,'visual_active',key)
  return pointer ? db.get(scope,'visual',pointer.job) : null
}

function customCanva(input) {
  if(!/\b(?:canva|diseno)\b/.test(input)||/\bphotoshop\b/.test(input)||!/\b(?:crea\w*|arma\w*|hace\w*|disena\w*)\b/.test(input)) return null
  const size=input.match(/\b(\d{1,3}(?:[.,]\d+)?)\s*(?:cm\s*)?[×x]\s*(\d{1,3}(?:[.,]\d+)?)\s*cm\b/)
  if(!size||!/\b(?:gato|gatito|felino)\b/.test(input)) return null
  const [width,height]=size.slice(1).map(value=>Number(value.replace(',','.')))
  if(width<5||height<5||width>200||height>200)return null
  return {width,height,subject:'gato',linkOnly:!/\b(?:adjuntame|mandame|pasame|enviame)\s+(?:tambien\s+)?(?:el\s+)?(?:png|archivo)\b/.test(input)}
}

export async function visualRoute(db,text,context,{photo,action}={}) {
  const input=norm(text)
  if (protection.test(input)||input.startsWith('/')||/\b(?:solo ideas|ideas para|propuestas para)\b/.test(input)) return null
  const custom=customCanva(input)
  const active=await activeVisual(db,context.key)
  const photoshop=!!photo&&/\b(?:photoshop|retoca\w*|encuadr\w*|para la tienda|limpia\w*)\b/.test(input)||
    action==='photoshop'||/\bphotoshop\b/.test(input)
  const canva=Boolean(custom)||action==='canva'&&/\b(?:arma\w*|hace\w*|crea\w*|prepara\w*|disena\w*)\b/.test(input)||/\b(?:canva|portada)\b/.test(input)&&/\b(?:tarot|moonleaf)\b/.test(input)
  const revise=!!active&&revision.test(input)&&!photo&&!/\b(?:genera\w*|crea\w*)\b/.test(input)
  if(!photoshop&&!canva&&!revise) return null
  const app=revise?active.app:photoshop?'photoshop':'canva'
  const brands=await planningBrands(db)
  const brand=brands.find(row=>input.includes(norm(row.name))||input.split(/\s+/).includes(row.id))
  const company=brand?.id??(revise?active.company:app==='photoshop'&&/\btermo\b/.test(input)?'viaje':null)
  const recovered={company,app,version:revise?active.id:null,reference:Boolean(photo),...(custom?{design:custom}:{})}
  const respond=(state,answer)=>({intent:revise?'design_revision':'design_create',tool:app+'_desktop',state,answer,recovered})
  if(app==='photoshop'&&!photo&&!revise)return respond('needs_input','Mandame la foto como imagen de Telegram para preparar el retoque en Photoshop.')
  if(app==='canva'&&!revise&&!custom&&(!/\btarot\b/.test(input)||company!=='moonleaf'))return respond('needs_input','¿Es la portada de tarot de Moonleaf Studio? Decime empresa y título.')
  if(revise&&brand&&brand.id!==active.company)return respond('needs_input','La versión activa corresponde a otra empresa. Decime qué archivo querés corregir.')
  if(context.sim)return respond('simulated','Simulación: '+app+' · '+(revise?'corregir '+active.id:'crear la primera versión.'))
  const id='visual-'+context.id
  await db.create(scope,'visual',{id,key:context.key,app,company,custom,photo:photo??null,chatId:context.chatId??null,
    parent:revise?active.id:null,source:revise?active.output:null,version:revise?active.version+1:1,
    text,state:'queued',createdAt:new Date().toISOString()})
  if(custom?.linkOnly)return {...respond('queued','Diseño en cola.'),silent:true}
  return respond('queued','Dejé el pedido en cola para '+(app==='canva'?'Canva en el navegador':'Photoshop en Windows')+' ['+id+'].')
}

export async function claimVisual(db, now=Date.now()) {
  for(const job of await db.list(scope,'visual')){
    if(job.state!=='queued'&&!(job.state==='paused'&&job.retryAfter<=now)&&!(job.state==='running'&&job.leaseUntil<=now))continue
    if(job.state==='running'){
      await db.change(scope,'visual',job,{...job,state:'failed',lease:null,note:'Ejecución interrumpida. Verificar antes de repetir.'})
      continue
    }
    const next={...job,operation:crypto.randomUUID(),attempt:(job.attempt??0)+1,startedAt:new Date().toISOString(),state:'running',lease:crypto.randomUUID(),leaseUntil:now+240000}
    if(await db.change(scope,'visual',job,next))return next
  }
  return null
}

export async function finishVisual(db,body) {
  const job=await db.get(scope,'visual',body.id)
  if(job?.state!=='running'||job.lease!==body.lease)return null
  const states=['review','paused','failed']
  if(!states.includes(body.state))return null
  const output=body.output&&typeof body.output==='object'?{
    edit:safeCanvaEdit(body.output.edit)?body.output.edit:null,
    folder:typeof body.output.folder==='string'&&/^visual-[\w-]+$/.test(body.output.folder)?body.output.folder:null,
  }:null
  if(body.state==='review'&&(!output?.folder||job.custom&&!output.edit))return null
  const next={...job,lease:null,state:body.state,output,
    retryAfter:Date.now()+90000,note:String(body.note??'').slice(0,600),
    evidence:Array.isArray(body.evidence)?body.evidence.filter(x=>typeof x==='string').slice(0,24).map(x=>x.slice(0,160)):[],
    needsNotice:job.note!==body.note||body.state==='review'}
  if(!await db.change(scope,'visual',job,next))return null
  if(next.state==='review')await db.put(scope,'visual_active',{id:job.key,job:job.id})
  return next
}
