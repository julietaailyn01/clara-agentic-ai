import { planningBrands } from './planning.ts'

export async function referenceMessage(db,message) {
  const payload=message.caption??message.text??''
  const command=payload.match(/^\/referencia(?:\s+([a-z0-9-]{1,80}))?\s*$/i)
  if (!command) return 'Para usar una foto en un reel, mandala con el texto /referencia ID-EMPRESA.'
  const company=(await planningBrands(db)).find(brand=>brand.id===command[1])
  if (!company) return 'Indicá la empresa con /referencia ID-EMPRESA. Los ID están en /negocios.'
  const image=message.photo?.at(-1)
  if (!image || !/^[A-Za-z0-9_-]{12,250}$/.test(image.file_id??'') || image.file_size>12*1024*1024) {
    return 'Mandá una foto como imagen de Telegram y agregá /referencia '+company.id+' en el pie.'
  }
  await db.put('owner','video_reference',{id:company.id,fileId:image.file_id,updatedAt:new Date().toISOString()})
  return 'Guardé la foto como referencia privada para los próximos reels de '+company.name+'. Usá una imagen propia o autorizada.'
}
