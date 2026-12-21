export function renderVideo(scenes) {
  const canvas = document.createElement('canvas')
  canvas.width = 720
  canvas.height = 1280
  const ctx = canvas.getContext('2d')
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') throw new Error('Este navegador no puede exportar video.')
  const stream = canvas.captureStream(25)
  const mimeType = ['video/webm;codecs=vp9','video/webm'].find(type => MediaRecorder.isTypeSupported(type))
  if (!mimeType) { stream.getTracks().forEach(track => track.stop()); throw new Error('Abrí el panel en Chrome o Edge para exportar WebM.') }
  const recorder = new MediaRecorder(stream,{mimeType})
  const chunks = []
  return new Promise((resolve,reject) => {
    let frame
    let started
    const stop = () => {cancelAnimationFrame(frame);stream.getTracks().forEach(track => track.stop())}
    const draw = now => {
      started ??= now
      const index = Math.floor((now-started)/2500)
      if (index >= scenes.length) {recorder.stop();return}
      ctx.fillStyle = index % 2 === 0 ? '#263f31' : '#3d5141'
      ctx.fillRect(0,0,720,1280)
      ctx.fillStyle = '#f5ebe3'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '600 47px system-ui'
      const lines = ['']
      for (const word of scenes[index].text.split(/\s+/)) {
        const current = lines.at(-1)
        const next = current ? current + ' ' + word : word
        if (current && ctx.measureText(next).width > 590) lines.push(word)
        else lines[lines.length-1] = next
      }
      lines.forEach((line,i) => ctx.fillText(line,360,640+(i-(lines.length-1)/2)*62,590))
      frame = requestAnimationFrame(draw)
    }
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    recorder.onerror = event => { stop();reject(event.error || new Error('Falló la exportación.')) }
    recorder.onstop = () => {stop();resolve(new Blob(chunks,{type:'video/webm'}))}
    try { recorder.start();frame = requestAnimationFrame(draw) } catch (error) {stop();reject(error)}
  })
}
export function download(blob, filename) {
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 30000)
}
