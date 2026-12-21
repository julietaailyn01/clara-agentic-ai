import {telegramSender,telegramCallback} from './private-telegram.ts'
import { Store } from './store.ts'

export async function pollTelegram(env, dispatch, signal) {
  const db = new Store(env.DB)
  const botId = env.CLARA_TELEGRAM_TOKEN.split(':')[0]
  const eventId = 'poll-' + botId
  let offset = (await db.get('owner','telegram_offset',eventId))?.offset ?? 0
  let announced = false
  while (!signal.aborted) {
    try {
      const response = await fetch('https://api.telegram.org/bot'+env.CLARA_TELEGRAM_TOKEN+'/getUpdates', {
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({offset,timeout:20,allowed_updates:['message','callback_query']}),
        signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])
      })
      const body = await response.json()
      if (response.status === 409) {
        console.error('Telegram: hay otro receptor activo. Revisá el webhook o la otra instancia local.')
        return
      }
      if (!response.ok || !body.ok || !Array.isArray(body.result)) throw new Error()
      if (!announced) {
        console.log('Telegram local conectado. Enviá /ayuda desde el chat privado del bot.')
        announced = true
      }
      for (const update of body.result) {
        const message = update.message
        if (telegramCallback(env,update.callback_query) || telegramSender(env,message) && (typeof message.text === 'string'|| Array.isArray(message.photo)||env.CLARA_P02_TELEGRAM_MEDIA==='1'&&(message.document||message.voice))) {
          try { await dispatch(db, env, update, false) }
          catch { console.error('Telegram: revisá la entrega de una actualización '+update.update_id+'.') }
        }
        offset = Math.max(offset, update.update_id + 1)
        await db.put('owner','telegram_offset',{id:eventId,offset})
      }
    } catch {
      if (signal.aborted) return
      console.error('Telegram: conexión temporalmente interrumpida.')
      await new Promise(resolve=>setTimeout(resolve,5000))
    }
  }
}
