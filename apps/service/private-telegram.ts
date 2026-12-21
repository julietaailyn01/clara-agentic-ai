export function telegramDestination(env, chatId) {
  return /^\d+$/.test(env.CLARA_TELEGRAM_USER ?? '') && /^\d+$/.test(env.CLARA_TELEGRAM_CHAT ?? '')
    && String(chatId) === env.CLARA_TELEGRAM_CHAT
}
export function telegramSender(env, message) {
  return message?.chat?.type === 'private' && telegramDestination(env,message.chat.id)
    && !message.from?.is_bot && String(message.from?.id) === env.CLARA_TELEGRAM_USER
}

export function telegramCallback(env,callback) {
  return callback?.message?.chat?.type==='private'&&telegramDestination(env,callback.message.chat.id)&&
    !callback.from?.is_bot&&String(callback.from?.id)===env.CLARA_TELEGRAM_USER
}
