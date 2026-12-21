import { initialBrands, campaign } from './content.ts'

const scope='owner'
const clean=(value,limit=1200)=>typeof value==='string' ? value.trim().slice(0,limit) : ''
const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires'})
const messages={
  businesses:'/negocios · Ver empresas y sus identificadores',
  company:'/empresa ID · Ver ficha y agenda',
  create:'/negocio ID Nombre · Registrar un negocio',
  agenda:'/agenda [ID] [días] · Ver las próximas acciones',
  add:'/agendar ID AAAA-MM-DD HH:MM acción · Cargar una acción',
  done:'/hecho ID-ACCIÓN · Marcar una acción como hecha',
  ideas:'/ideas ID objetivo · Generar tres ideas de campaña',
  campaign:'/campana moonleaf AAAA-MM-DD · Crear campaña editorial'
}
export const businessHelp=Object.values(messages).join('\n')
export async function planningBrands(db) {
  const real=await db.list('real','brand')
  return [...real,...initialBrands.filter(brand=>!real.some(row=>row.id===brand.id)).map(
    ({id,name,audience,tone})=>({id,name,audience,tone,products:[],planningOnly:true}))]
}
function dateOkay(day, time='00:00') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return false
  const iso=day+'T'+time
  const parsed=new Date(iso+':00Z')
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0,16)===iso
}
export async function agendaRows(db, {company='',days=7,from=dayFormat.format(new Date())}={}) {
  const last=new Date(Date.parse(from+'T00:00:00Z')+(days-1)*86400000).toISOString().slice(0,10)
  return (await db.list(scope,'calendar')).filter(item=>(!company || item.company===company) && from<=item.day && item.day<=last)
    .sort((a,b)=>(a.day+a.time).localeCompare(b.day+b.time))
}
export async function addAction(db, input) {
  const company=clean(input.company,80)
  const title=clean(input.title)
  const day=clean(input.day,10)
  const time=clean(input.time,5)
  if (!title || !dateOkay(day,time) || !(await planningBrands(db)).some(brand=>brand.id===company)) return null
  const item={id:input.id||crypto.randomUUID().slice(0,12),company,title,day,time,status:'pending',createdAt:new Date().toISOString()}
  await db.create(scope,'calendar',item)
  return db.get(scope,'calendar',item.id)
}
export async function completeAction(db,id) {
  const item=await db.get(scope,'calendar',clean(id,80))
  if (!item) return null
  if (item.status==='done') return item
  const next={...item,status:'done',doneAt:new Date().toISOString()}
  return await db.change(scope,'calendar',item,next) ? next : db.get(scope,'calendar',item.id)
}
export function printAgenda(rows) {
  const body=rows.slice(0,12).map(item=>item.day+' '+item.time+' · '+item.company+' · '+item.title.slice(0,180)+' · '+(item.status==='done'?'Hecho':'Pendiente')+' ['+item.id+']')
  return (body.join('\n')||'No hay acciones en ese período.') + (rows.length>12?'\nHay '+(rows.length-12)+' más en el panel.':'')
}
export async function planningCommand(db, command, args, eventId) {
  if (!['/negocios','/empresa','/negocio','/agenda','/agendar','/hecho','/ideas','/campana','/campaña'].includes(command)) return null
  const brands=await planningBrands(db)
  const [company,...rest]=args
  const brand=brands.find(item=>item.id===company)
  if (command==='/negocios') return brands.map(item=>item.id+' · '+item.name+(item.planningOnly?' (solo agenda)':'')).join('\n')
  if (command==='/negocio') {
    const name=clean(rest.join(' '),100)
    if (!/^[a-z0-9-]{1,60}$/.test(company||'') || !name) return messages.create
    if (await db.get('real','brand',company)) return 'Ese ID ya está registrado. Usá /empresa '+company+'.'
    if (brand && name.toLowerCase()!==brand.name.toLowerCase()) return 'Ese ID ya corresponde a '+brand.name+'. Usá otro ID o el nombre exacto.'
    const added=await db.create('real','brand',{id:company,name,audience:'',tone:'',policy:'',products:[],faq:[],enabled:false,paused:true})
    return added ? name+' quedó registrado. Completá el catálogo y el público desde el panel.' : 'Ese ID ya está registrado.'
  }
  if (command==='/agenda') {
    let id=company
    let days=rest[0]
    if (/^\d+$/.test(company||'')) {days=company;id=''}
    if (id && !brand || days && (!/^\d+$/.test(days) || Number(days)<1 || Number(days)>90)) return messages.agenda
    return printAgenda(await agendaRows(db,{company:id,days:days?Number(days):7}))
  }
  if (command==='/hecho') {
    const item=await completeAction(db,company)
    return item ? 'Marcado como hecho: '+item.title : messages.done
  }
  if (!brand) return 'Usá un ID de /negocios.'
  if (command==='/empresa') {
    const {name,audience,tone,products}=brand
    return name+'\nPúblico: '+(audience||'Sin cargar')+'\nTono: '+(tone||'Sin cargar')+
      '\nProductos: '+(products.map(item=>item.name).join(', ')||'Sin cargar')+'\n\n'+printAgenda(await agendaRows(db,{company}))
  }
  if (command==='/agendar') {
    const [day,time,...description]=rest
    const action=await addAction(db,{id:'tg-'+eventId,company,day,time,title:description.join(' ')})
    return action ? 'Agendado · '+brand.name+' · '+action.day+' '+action.time+' (Buenos Aires)\n'+action.title+' ['+action.id+']' : messages.add
  }
  if (command==='/ideas') {
    const goal=clean(rest.join(' '),160) || 'generar consultas'
    const subject=brand.products[0]?.name || 'una oferta de '+brand.name
    const audience=brand.audience ? ' para '+brand.audience : ''
    return brand.name+' · Objetivo: '+goal+'\n'+
      '1. Reel de demostración: mostrá cómo se usa '+subject+audience+'. Medí reproducciones completas y consultas con una palabra clave.\n'+
      '2. Carrusel de preguntas: respondé tres dudas que aparezcan en las consultas sobre '+subject+'. Medí guardados y clics.\n'+
      '3. Historia con encuesta: preguntá qué problema quieren resolver y ofrecé una respuesta por mensaje. Medí respuestas y conversaciones iniciadas.\n'+
      'Para llevar una idea al calendario: /agendar '+company+' AAAA-MM-DD HH:MM acción.'
  }
  if (company!=='moonleaf' || !dateOkay(rest[0])) return messages.campaign
  const mode=brand.planningOnly?'demo':'real'
  const pieces=campaign(rest[0])
  for (const piece of pieces) {
    await db.create(mode+':'+company,'piece',piece)
    await addAction(db,{id:piece.id,company,day:piece.day,time:'10:00',title:'Revisar borrador editorial · '+piece.title})
  }
  return 'Campaña de '+brand.name+' preparada en el panel ('+mode+'). Agendé la revisión de '+pieces.length+' borradores a las 10:00 de Buenos Aires.\n'+
    pieces.map(piece=>piece.day+' · '+piece.format+' · '+piece.title).join('\n')
}
