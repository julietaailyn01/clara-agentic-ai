import {planningBrands} from './planning.ts'
import {telegramDestination} from './private-telegram.ts'

const owner='owner'
const norm=text=>text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
export function imageIntent(text) {
  const input=norm(text.trim()).replace(/^(?:clara[,\s]+|[¿¡\s]+)/,'')
  if (/^\/(?:imagen|editar-imagen)(?:\s|$)/.test(input)) return true
  if (/\b(?:crea|crear|creame|gener\w*|hace|hacer|haceme|dibuja|dibujame|ilustra|ilustrame|edita|editar|editame|transforma|transformar|converti|cambia|disena)\b/.test(input)&&
      /\b(?:imagen(?:es)?|fotos?|fotografias?|ilustracion(?:es)?|dibujos?|composicion(?:es)?)\b/.test(input)) return true
  return /^\s*(?:cambiale|quitale|sacale|ponele|agregale)\b.*\b(?:fondo|luz|color|texto|brillo)\b/.test(input)
}
export async function captureImage(db,key,message) {
  const candidate=message.photo?.at(-1)
  if(!candidate||!/^[A-Za-z0-9_-]{12,250}$/.test(candidate.file_id??'')||candidate.file_size>12*1024*1024) return null
  return db.put(owner,'image_input',{id:key,fileId:candidate.file_id,at:new Date().toISOString()})
}
export async function imageRequest(db,env,text,context,{attached=null,forced=false}={}) {
  if (!forced&&!imageIntent(text)) return null
  const input=norm(text)
  const names=await planningBrands(db)
  const company=names.find(brand=>input.includes(norm(brand.name))||
    new RegExp('(?:^|[^a-z0-9])'+brand.id.replace(/[^a-z0-9-]/g,'')+'(?:[^a-z0-9]|$)').test(input))
  const style=/\b(?:vertical|retrato)\b/.test(input)?'vertical':/\b(?:horizontal|apaisada)\b/.test(input)?'horizontal':
    /\bcuadrad[ao]\b/.test(input)?'cuadrado':null
  const edit=!!attached||/^\s*\/editar-imagen/.test(input)||/\b(?:edita|editame|transforma|converti|cambiale|quitale|sacale|ponele|agregale|esta foto|esta imagen|mi referencia|usa la referencia|con mi foto|otra imagen|desde una foto)\b/.test(input)
  let reference=attached
  if(edit&&!reference) {
    const recent=await db.get(owner,'image_input',context.key)
    const saved=company&&await db.get(owner,'video_reference',company.id)
    reference=/\b(?:esta|ultima|reci[eé]n)\b/.test(input)?recent?.fileId: saved?.fileId??recent?.fileId
  }
  const prompt=text.replace(/^\s*\/(?:imagen|editar-imagen)\s*/i,'').trim()
    .replace(/^(?:clara[,\s]+)?(?:gener[aá](?:me)?|hac[eé](?:me)?|cre[aá](?:me)?)\s+(?:(?:una|la)\s+)?imagen\s+(?:de\s+)?/i,'')
  const respond=(state,answer)=>({intent:'ejecucion',tool:'studio_image',state,answer})
  if(prompt.length<3) return respond('needs_prompt','Describime la imagen que querés o qué querés cambiar.')
  if(edit&&!reference) return respond('needs_reference','Mandame la foto de referencia en este chat y poné el cambio en el pie. En Studio también podés subirla desde Crear imagen.')
  const format=style??(edit?'original':'cuadrado')
  if(context.sim) return respond('simulated','Simulación: prepararía una imagen '+format+' con Influencer Studio.')
  const id='imagen-'+context.id
  const config={kind:'image',prompt:prompt.slice(0,2500),format,referenceFile:edit?reference:undefined}
  const chat=!( /\b(?:solo panel|sin enviar)\b/.test(input))&&telegramDestination(env,context.chatId||env.CLARA_TELEGRAM_CHAT)
    ?context.chatId||env.CLARA_TELEGRAM_CHAT:null
  await db.create(owner,'task',{id,kind:'studio-image',status:'pending',phase:'queued',text:text.slice(0,1000),
    company:company?.id,config,chatId:chat,createdAt:new Date().toISOString()})
  return respond('queued','Dejé en cola '+(edit?'la edición':'la imagen')+' en Influencer Studio. Encargo: '+id+'.')
}
