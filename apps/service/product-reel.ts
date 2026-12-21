import {research} from './research.ts'
import {telegramDestination} from './private-telegram.ts'

const owner='owner'
const norm=text=>text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'')
const create=/\b(?:haceme|armame|gener\w*|crea\w*|prepara\w*|hay que generar|necesito|quiero)\b/
const productWords=/\b(?:vasos? termicos?|termos?|vaso)\b/
const makeVideo=/\b(?:reels?|videos?)\b/
const forbidden=/^\s*(?:\/|publicalo\b|publica\b)|\b(?:no lo hagas|ideas para|como hago para|en vez de un video)\b/
const result=(state,answer)=>({intent:'ejecucion',tool:'studio_video',state,answer})
export async function productReel(db,env,text,context,photo=null) {
  const input=norm(text)
  if(/\b(?:busca\w*|investiga\w*|averigua\w*)\b/.test(input)&&/\bideas\b/.test(input)&&
    makeVideo.test(input)&&productWords.test(input)&&/\bnorthstar goods\b/.test(input)){
    const report=await research(db,env,'ideas actuales reels vasos térmicos demostraciones Argentina',context.key)
    const proposals=['Presentación del vaso real con fondo arena y acercamiento','Mostrar la tapa y el asa con un acercamiento sobre fondo claro']
    await db.put(owner,'product_reel_ideas',{id:context.key,proposals})
    return {...report,answer:report.answer.slice(0,3000)+'\n\nIdeas creativas propias para Northstar Goods\n1. '+proposals[0]+
      '\n2. '+proposals[1]+'\nEmpezaría por la 2 para mostrar cómo está hecho el vaso. Las fuentes disponibles no alcanzan para certificar que sea tendencia.'}
  }
  if(/^\s*(?:clara[, ]+)?(?:hace|haceme|arma)\s+(?:la\s+segunda|el\s+segundo|(?:la\s+)?2)[.! ]*$/.test(input)){
    const saved=await db.get(owner,'product_reel_ideas',context.key)
    if(saved?.proposals?.[1])return productReel(db,env,'Haceme un reel del vaso térmico para Northstar Goods sobre fondo claro. '+saved.proposals[1],context)
  }
  if(forbidden.test(input))return null
  const previous=await db.get(owner,'product_reel_pointer',context.key)
  const backgroundChange=previous&&/\b(?:cambia\w*|ponele|deja\w*|solo|mas)\b/.test(input)&&/\bfondo\b/.test(input)&&!/\b(?:moonleaf|skillbridge|exampleanalytics|cocina|demo-operator)\b/.test(input)
  const variant=previous&&/\b(?:otro|otra version|como el anterior)\b/.test(input)&&productWords.test(input)
  const existingBrand=/\bnorthstar goods\b/.test(input)||previous&&!/\b(?:moonleaf|skillbridge|exampleanalytics|cocina|demo-operator)\b/.test(input)
  if(!backgroundChange&&!variant&&!(create.test(input)&&makeVideo.test(input)&&productWords.test(input)&&existingBrand))return null
  const parent=backgroundChange||variant?await db.get(owner,'task',previous.job):null
  const approved=await db.get(owner,'product_reference','viaje-vaso')
  const namedColor=input.match(/\b(?:vaso|termo)(?: termico)? (negro|azul|rosa|turquesa|blanco|violeta|verde)\b/)?.[1]
  if(namedColor&&!photo&&approved?.color!==namedColor)
    return result('needs_reference','La referencia disponible es del vaso violeta. Mandame una foto limpia del vaso '+namedColor+' para conservar el producto exacto.')
  const config=backgroundChange&&parent?{...parent.config}:{
    engine:'product-composition',brand:'Northstar Goods',product:approved?.name||'Vaso térmico Demo',
    objective:'Anuncio de producto para revisión',format:'9:16',seconds:6,background:/\bfondo claro\b/.test(input)?'claro':'arena',audio:false,
    shots:['Acercamiento continuo sobre la foto original'],preserve:['color','silueta','tapa','asa','estampa'],
    screenText:['Northstar Goods','Vaso térmico Demo','Consultanos por colores'],
    quality:['foto del producto real','sin cortar el producto','texto legible','MP4 H.264 a 30 FPS'],
    studioReference:photo?null:approved?.studioId,referenceFile:photo,direction:text.slice(0,400)}
  if(!config.studioReference&&!config.referenceFile&&!context.sim)
    return result('needs_reference','Mandame una foto limpia del vaso sobre fondo blanco para armar el reel sin modificar el producto.')
  if(!backgroundChange){
    const duration=input.match(/\b(\d{1,2})\s*(?:segundos?|seg|s)\b/)
    if(duration)config.seconds=Number(duration[1])
    if(config.seconds<4||config.seconds>15)return result('needs_duration','¿Qué duración de 4 a 15 segundos querés para el reel de producto?')
    if(/\b(?:con (?:voz|musica|narracion)|susurr\w*)\b/.test(input))return result('needs_audio','El reel fiel a la foto admite silencio. Si querés agregar audio, decime qué pista autorizada querés usar.')
    config.high=/\b(?:1080p|calidad alta)\b/.test(input)
  }
  if(backgroundChange||variant){
    if(backgroundChange&&parent?.studioId&&parent.status==='done')config.parentStudioId=parent.studioId
    if(/\boscuro\b/.test(input))config.background='oscuro'
    else if(/\b(?:claro|blanco)\b/.test(input))config.background='claro'
    else if(backgroundChange)config.background=config.background==='arena'?'claro':'arena'
  }
  const version=parent?(parent.version??1)+1:1
  if(context.sim)return result('simulated','Simulación: reel vertical de '+config.seconds+' s para Northstar Goods.')
  const id='reel-'+context.id
  const chat=context.chatId??env.CLARA_TELEGRAM_CHAT
  await db.create(owner,'task',{id,kind:'studio-video',status:'pending',phase:'queued',text:text.slice(0,1200),
    version,parentId:parent?.id??null,config,chatId:!/\b(?:solo panel|sin enviar)\b/.test(input)&&telegramDestination(env,chat)?chat:null,
    createdAt:new Date().toISOString()})
  await db.put(owner,'product_reel_pointer',{id:context.key,job:id})
  return result('queued','Encolé el reel de '+config.seconds+' s de Northstar Goods, versión '+version+', para revisar. Encargo '+id+'.')
}

export async function asmrVideo(db,env,text,context,photo=null) {
  const input=norm(text)
  if(!create.test(input)||!makeVideo.test(input)||!/\basmr\b/.test(input)||forbidden.test(input))return null
  const seconds=Number(input.match(/\b(\d{1,2})\s*(?:segundos?|seg|s)\b/)?.[1]||10)
  if(seconds<6||seconds>15)return result('needs_duration','El ASMR se puede preparar con una duración de 6 a 15 segundos.')
  if(context.sim)return result('simulated','Simulación: video ASMR de '+seconds+' s en cola.')
  const id='asmr-'+context.id
  const chat=context.chatId??env.CLARA_TELEGRAM_CHAT
  const whisper=!/\bsin (?:voz|audio|narracion|dialogo)\b/.test(input)&&/\b(?:voz|susurr\w*)\b/.test(input)
  await db.create(owner,'task',{id,kind:'studio-video',status:'pending',phase:'queued',text:text.slice(0,1200),
    config:{engine:'asmr',seconds,audio:true,whisper,description:text.slice(0,1500),referenceFile:photo},
    chatId:!(/\b(?:solo panel|sin enviar)\b/.test(input))&&telegramDestination(env,chat)?chat:null,createdAt:new Date().toISOString()})
  return result('queued','Encolé el ASMR de '+seconds+' s '+(whisper?'con susurro en off':'sin locución')+'. Encargo '+id+'.')
}
