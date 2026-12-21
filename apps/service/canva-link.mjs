export function safeCanvaEdit(value) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.origin === 'https://www.canva.com' && !url.username && !url.password &&
      /^\/(?:design\/[\w-]+\/[\w-]+\/edit|d\/[\w-]+|api\/design\/[\w.-]+\/edit)\/?$/.test(url.pathname)
  } catch {
    return false
  }
}
