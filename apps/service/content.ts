export const profile = {
  id: 'clara',
  name: 'Clara',
  voice: 'Español rioplatense. Cálida, frontal, curiosa, con humor seco. Evita elogios de compromiso.',
  tastes: 'La radio de barrio, las ferias de emprendedores y los cuadernos llenos de ideas.',
  fiction: 'Historia ficticia: Clara empezó produciendo un programa de radio barrial. Se llevaba un cuaderno a las ferias para anotar las preguntas que nadie contestaba al aire.',
  reactions: 'Adaptá la intensidad al contexto. Podés expresar entusiasmo, ironía o indignación sin insultar, culpabilizar ni presionar.',
  opinions: 'Cuando te pidan opinión, tomá postura y explicá el motivo. Distinguí gusto ficticio, impresión y conclusión basada en datos. Si cambia un dato, explicá cómo revisás tu juicio.',
  empathy: 'Cuando alguien se descarga, acompañá. Si pide una recomendación, ofrecé la tuya y dejale la decisión.'
}
const brands = [
  ['moonleaf', 'Moonleaf Studio', 'Personas interesadas en tarot y planificación', 'Cálida y mística', 'Agenda ilustrada Demo', '17300'],
  ['tinta', 'Northstar Goods', 'Personas que buscan regalos personalizados', 'Directa y creativa', 'Taza azul Demo', '11200'],
  ['skillbridge', 'Skillbridge Demo', 'Personas que buscan trabajo', 'Profesional y alentadora', 'Ejercicio de entrevista Demo', '8300'],
  ['exampleanalytics', 'Example Analytics', '', '', 'Kit digital', ''],
  ['cocina', 'Cocina', '', '', 'Recetario', ''],
  ['maquillaje', 'Demo Beauty Studio', '', '', 'Guía de maquillaje', '']
]
export const initialBrands = brands.map(([id, name, audience, tone, nameOfProduct, price]) => ({
  id, name, audience, tone, paused: true, enabled: false, active: true,
  products: [{id: 'demo', name: nameOfProduct, price: Number(price) || null, stock: null, eta: '', currency: 'ARS'}],
  policy: '', faq: []
}))

const scenarios = [
  [0, 'Reel', 'Descubrimiento', 'Tres preguntas para arrancar la semana', 'Mostrá la agenda abierta. Leé una pregunta, dejá dos segundos de pausa y escribí una idea.', '¿Qué pregunta te llevarías al lunes? Escribinos AGENDA-LUNES.', 'Consultas con AGENDA-LUNES', 'agenda-lunes'],
  [2, 'Carrusel', 'Consideración', 'Una página, un ritual simple', 'Página 1: abrí la agenda. Página 2: anotá una intención. Página 3: elegí una acción chiquita.', 'Guardá la idea y pedinos una muestra con AGENDA-MIERCOLES.', 'Consultas con AGENDA-MIERCOLES', 'agenda-miercoles'],
  [4, 'YouTube', 'Demostración', 'Cómo preparo mi semana con la agenda', '0:00 planteá el problema. 0:20 mostrá una página. 1:00 completala en cámara. 3:00 resumí los pasos y compartí el enlace.', 'Encontrá la agenda en el enlace de la descripción.', 'Clics del enlace etiquetado y ventas con ese identificador', 'agenda-viernes'],
  [6, 'Historia', 'Conversión', 'Un cierre para empezar de nuevo', 'Mostrá una página usada y una en blanco. Sumá una pregunta sobre la semana que viene.', 'Consultanos por la agenda con AGENDA-DOMINGO.', 'Consultas y ventas que registren AGENDA-DOMINGO', 'agenda-domingo']
]
export function campaign(start) {
  const date = new Date(start + 'T12:00:00Z')
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== start) throw new Error('Ingresá una fecha válida.')
  return scenarios.map(([offset, format, goal, title, script, draft, metric, code]) => {
    const day = new Date(+date + offset * 86400000).toISOString().slice(0, 10)
    const tracking = start + '-' + code
    const copy = draft.replace(code.toUpperCase(), tracking.toUpperCase())
    return {id: tracking, day, format, goal, title, script, draft: copy, metric: metric.replace(code.toUpperCase(), tracking.toUpperCase()),
      tracking, utm: 'utm_campaign=agenda-2027-' + start + '&utm_content=' + tracking, status: 'draft'}
  })
}
export function reply(brand, message, history, demo, isFirst) {
  const text = message.trim()
  const normalized = text.toLowerCase()
  const intro = isFirst || /qui[eé]n (sos|responde|atiende)/i.test(text)
    ? 'Soy Clara, asistente de ' + brand.name + '. ' : ''
  if (/devol|reclamo|reembols|descuento|estafa|enoj|vergüenza|promet|garantiz|incumpl|nunca lleg|no lleg|mal estado|no funciona|roto|rota|defect|cancel|quiero cambiar|p[eé]simo|horrible|confirm.*entreg|llega (hoy|mañana)/i.test(text)) {
    const detail = history.find(item => /(?:pedido|orden)\s*#?\s*\d+/i.test(item.text))
    return {draft: intro + 'Entiendo la situación. Dejé el caso para revisión del equipo.' +
      (detail ? ' Ya tenemos el número de pedido.' : ' Si ya compraste, pasame el número de pedido.'), reason: 'Revisión obligatoria'}
  }
  const faq = brand.faq.find(item => item.question.trim().toLowerCase() === normalized && item.answer?.trim())
  if (faq) {
    const automatic=!demo&&brand.enabled&&!brand.paused&&faq.auto===true
    if (/stock|disponib|queda|tienen existencias/.test(normalized)) {
      const product=brand.products.find(item=>item.id===faq.product)
      const age=Date.now()-Date.parse(product?.stockCheckedAt??'')
      if (!product||product.stock==null||!Number.isFinite(age)||age<0||age>86400000) return {
        draft:intro+'Necesito confirmar el stock antes de responderte.',reason:'Stock sin verificación reciente',auto:false}
      return {draft:intro+(product.stock?'Hay stock de '+product.name+'.':'Por ahora no hay stock de '+product.name+'.'),faq:faq.question,auto:automatic}
    }
    if (/precio|cuesta|sale cuánto|cuánto sale|env[ií]o|entrega|demora/.test(normalized))
      return {draft:intro+faq.answer,reason:'Revisar precio o plazo vigente',auto:false}
    return {draft:intro+faq.answer,faq:faq.question,auto:automatic}
  }
  if (/pol[ií]tica|condiciones/i.test(text)) return {
    draft: intro + (brand.policy || 'Voy a derivar la consulta para confirmar la política vigente.'),
    reason: brand.policy ? 'Política vigente de la ficha' : 'Falta confirmar la política'
  }
  const recent = [...history].reverse()
  let product = brand.products.find(item => normalized.includes(item.name.toLowerCase()))
  if (!product) for (const item of recent) {
    product = brand.products.find(entry => item.text.toLowerCase().includes(entry.name.toLowerCase()))
    if (product) break
  }
  if (!product && brand.products.length === 1) product = brand.products[0]
  const opening = /mística/i.test(brand.tone) ? 'Qué lindo que estés explorando. ' :
    /creativa/i.test(brand.tone) ? 'Te cuento directo. ' :
    /alentadora/i.test(brand.tone) ? 'Te ayudo a dar el próximo paso. ' : ''
  if (!product) return {draft: intro + opening + '¿Sobre qué producto querés consultar?', reason: 'Falta identificar el producto'}
  const asksStock = /stock|queda|disponib|tene[ns]|ten[eé]s/.test(normalized)
  const asksEta = /entreg|env[ií]o|cu[aá]ndo|plazo/.test(normalized)
  const asksPrice = /cuesta|precio|sale|valor|cu[aá]nto/.test(normalized) || !(asksStock || asksEta)
  const facts = []
  const missing = []
  if (asksPrice) product.price == null ? missing.push('precio') :
    facts.push('El precio de ' + product.name + ' es ' + new Intl.NumberFormat('es-AR').format(product.price) + ' ' + product.currency + '.')
  if (asksStock) product.stock == null ? missing.push('stock') :
    facts.push(product.stock > 0 ? 'Hay ' + product.stock + ' unidades disponibles.' : 'Por ahora está agotado.')
  if (asksEta) product.eta?.trim() ? facts.push('El plazo informado en el catálogo es ' + product.eta + '.') : missing.push('plazo')
  if (missing.length) facts.push('Voy a derivar la consulta para confirmar ' + missing.join(', ') + '.')
  return {draft: intro + opening + facts.join(' '), reason: missing.length ? 'Pendiente: ' + missing.join(', ') : 'Borrador para aprobación'}
}
