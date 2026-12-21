import { escape, markdown } from './markdown.js'
import { renderVideo, download } from './video.js'
const root = document.querySelector('#workspace')
const status = document.querySelector('#status')
const state = {tab: 'personal', mode: 'demo', brand: '', token: sessionStorage.getItem('clara-token') || ''}
const textarea = (name, label, value = '') => '<label>' + label + '<textarea name="' + name + '">' + escape(value) + '</textarea></label>'
const input = (name, label, value = '', type = 'text') => '<label>' + label + '<input name="' + name + '" type="' + type + '" value="' + escape(value) + '"></label>'
const checkbox = (name, label, value) => '<label class="check"><input name="' + name + '" type="checkbox"' + (value ? ' checked' : '') + '>' + label + '</label>'
const option = (value, label, selected) => '<option value="' + escape(value) + '"' + (selected ? ' selected' : '') + '>' + escape(label) + '</option>'
const form = (action, content, label) => '<form data-action="' + action + '">' + content + '<button>' + label + '</button></form>'
const taskLabels = {ebook:'Ebook PDF',draft:'Borrador de trabajo',code:'Editar código (ruta en primera línea)',app:'Aplicación web',video:'Video vertical', 'instagram-profile':'Perfil de Instagram','studio-video':'Reel en Influencer Studio','studio-image':'Imagen en Influencer Studio',delegation:'Delegación',codex:'Codex'}
const taskStates = {pending:'Pendiente',running:'En curso',done:'Listo para revisar',failed:'Falló',manual:'Envío manual pendiente'}
const categories = ['preferencia', 'decisión', 'tema abierto']
async function api(path, body) {
  const response = await fetch('/api/' + path + '?mode=' + state.mode, {
    method: body ? 'POST' : 'GET', headers: {Authorization: 'Bearer ' + state.token, 'Content-Type': 'application/json'},
    body: body && JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}
async function storedFile(project,suffix='',options={}) {
  const response=await fetch('/api/project-files/'+encodeURIComponent(project)+suffix,{
    ...options,headers:{Authorization:'Bearer '+state.token}
  })
  if(!response.ok)throw new Error((await response.json()).error)
  return response
}
function access() {
  state.tab = 'access'
  root.innerHTML = '<h1>Acceso al panel</h1><section class="card">' +
    form('access', input('token', 'Token del panel', state.token, 'password'), 'Entrar') + '</section>'
}
function memoryForm(item = {}) {
  return form('memory', '<input type="hidden" name="id" value="' + escape(item.id) + '">' +
    '<label>Categoría<select name="category">' + categories.map(value => option(value, value, value === item.category)).join('') +
    '</select></label>' + textarea('text', 'Recuerdo', item.text), item.id ? 'Guardar cambios' : 'Agregar recuerdo') +
    (item.id ? '<button class="danger" data-delete="' + escape(item.id) + '">Borrar recuerdo</button>' : '')
}
const labels = {voice: 'Forma de hablar', tastes: 'Gustos del personaje', fiction: 'Historia ficticia',
  reactions: 'Reacciones', opinions: 'Opiniones', empathy: 'Acompañamiento'}
function answerText(value) {
  return String(value).split(/(https:\/\/[^\s<>"']+)/g).map((part,index)=>index%2
    ? '<a href="'+escape(part)+'" target="_blank" rel="noopener noreferrer">'+escape(part)+'</a>' : escape(part)).join('')
}
const errors = {
  motor:'Ollama no completó la respuesta.', pausa:'La inferencia se pausó por protección o tiempo de espera.',
  temperatura:'La protección térmica pausó la inferencia.', tiempo:'Ollama superó el tiempo de respuesta.',
  pausa_manual:'La inferencia fue pausada por el operador.',
  truncada:'La respuesta llegó al límite de generación.', larga:'La respuesta supera el tamaño permitido.',
  contexto:'El contexto supera el presupuesto disponible.', invalida:'No se pudo procesar la respuesta.',
  memoria:'La memoria cambió mientras se preparaba la respuesta.', vacia:'El modelo no devolvió texto.',
  interrumpida:'La operación se interrumpió antes de finalizar.'
}
function projectChatRows(chats) {
  return chats.slice(-15).map(row => {
    const detail=errors[row.error]??'No se pudo completar la consulta.'
    const status={
      pending:row.retryAt?'Reintento en espera. '+detail:'En cola para el agente.',
      running:'Procesando con el agente local.',
      cancelled:'Consulta cancelada.',
      failed:detail+' Podés reformular el pedido y enviarlo de nuevo.'
    }[row.status]??'Sin respuesta.'
    return '<article><p>'+escape(row.text)+'</p><div class="bubble">'+
      (row.answer?markdown(row.answer):'<p>'+escape(status)+'</p>')+(row.actionStatus?'<p class="muted">'+escape(({completed:'Acción comprobada',failed:'Acción fallida',pending:'Acción pendiente',not_authorized:'Acción no autorizada',not_executed:'Respuesta conversacional · sin ejecución de herramientas'})[row.actionStatus]??row.actionStatus)+'</p>':'')+
      (row.documentEvidence?.length?'<small>Extractos recuperados: '+escape(row.documentEvidence.map(item=>item.name).join(', '))+'</small>':'')+
      '</div></article>'
  }).join('')
}
function chatRows(chats) {
  return chats.slice(-25).map(item => '<div class="item"><strong>Vos</strong><p>' + escape(item.text) + '</p><div class="bubble"><strong>Clara</strong><p>' +
      answerText(item.answer || 'Pendiente de Ollama') + '</p>' + (item.telegramDelivery ? '<small>Entrega de Telegram pendiente de verificar.</small>' : '') +
      '</div></div>').join('')
}
function availability(agent) {
  return agent && Date.now() - Date.parse(agent.at) < 45000 ? 'Ollama conectado.' : 'Agente de Windows sin conexión. Los mensajes quedan en cola.'
}
async function personal() {
  const {profile, memories, chats, agent} = await api('personal')
  root.innerHTML = '<h1>Clara, en privado</h1><p class="muted" id="agent-availability">' + availability(agent) +
    '</p><div class="grid"><section class="card"><h2>Conversación</h2><div class="conversation">' +
    chatRows(chats) + '</div>' +
    form('chat', textarea('text', 'Mensaje') + checkbox('remember', 'Guardar como recuerdo privado'), 'Enviar') +
    '<button class="secondary" data-refresh>Actualizar conversación</button></section><aside class="stack"><details open><summary>Memoria privada</summary>' +
    memories.map(item => '<div class="item">' + memoryForm(item) + '</div>').join('') + memoryForm() +
    '</details><details><summary>Perfil de Clara</summary>' +
    form('profile', Object.entries(labels).map(([key, label]) => textarea(key, label, profile[key])).join(''), 'Guardar perfil') + '</details></aside></div>'
}
function companyForm(brand = {products:[], faq:[], paused:true}) {
  return form('brand', input('id', 'Identificador de la empresa', brand.id) + input('name', 'Nombre', brand.name) +
    textarea('audience', 'Público', brand.audience) + input('tone', 'Tono', brand.tone) + textarea('policy', 'Políticas vigentes', brand.policy) +
    textarea('products', 'Catálogo JSON · name, price, currency, stock, eta', JSON.stringify(brand.products, null, 2)) +
    textarea('faq', 'Preguntas frecuentes JSON · question, answer, auto', JSON.stringify(brand.faq, null, 2)) +
    (state.mode === 'real' ? checkbox('enabled', 'Habilitar canal real', brand.enabled) +
      checkbox('paused', 'Pausar envío automático', brand.paused) : ''), 'Guardar ficha')
}
function caseCard(item) {
  const revision = item.revision ?? 0
  const ids = '<input type="hidden" name="id" value="' + escape(item.id) + '"><input type="hidden" name="revision" value="' + revision + '">'
  const commands = '/aprobar ' + state.mode + ' ' + state.brand + ' ' + item.id + ' ' + revision
  return '<article class="item"><h3>' + escape(item.conversation) + '</h3><p>' + escape(item.text) + '</p><small>' +
    escape({pending:'Pendiente', sending:'Enviando', sent:'Enviado', delivery_review:'Verificar entrega'}[item.status]) + ' · ' +
    escape(item.reason || 'Pregunta frecuente') + '</small>' +
    (item.status === 'pending' ? form('draft', ids + textarea('draft', 'Borrador', item.draft), 'Guardar borrador') +
      form('approve', ids, state.mode === 'demo' ? 'Aprobar envío simulado' : 'Aprobar y enviar borrador guardado') +
      '<small>Telegram · <code>' + escape(commands) + '</code></small>' :
      '<p>' + escape(item.draft) + '</p><small>' + escape(item.sentAt || item.attemptAt) + '</small>') + '</article>'
}
function pieceForm(piece = {}) {
  return form('piece', '<input type="hidden" name="id" value="' + escape(piece.id) + '">' +
    input('day', 'Fecha', piece.day, 'date') + input('title', 'Título', piece.title) + input('goal', 'Objetivo', piece.goal) +
    input('format', 'Formato', piece.format) + textarea('script', 'Guion', piece.script) +
    textarea('draft', 'Borrador', piece.draft) + textarea('metric', 'Cómo medir', piece.metric), 'Guardar pieza')
}
async function businesses() {
  const all = await api('brands')
  if (!all.some(item => item.id === state.brand)) state.brand = all[0]?.id || ''
  const detail = state.brand ? await api('brand/' + state.brand) : null
  const instagram = detail && state.mode === 'real' ? await api('brand/'+state.brand+'/instagram') : null
  root.innerHTML = '<h1>Community manager</h1><div class="controls"><label>Modo<select id="mode">' +
    option('demo','Demostración',state.mode==='demo') + option('real','Real',state.mode==='real') +
    '</select></label><label>Empresa<select id="brand">' + all.map(item => option(item.id,item.name,item.id===state.brand)).join('') +
    '</select></label></div><details><summary>Nueva empresa</summary>' + companyForm() + '</details>' +
    (detail ? '<div class="grid"><div class="stack"><section class="card"><h2>Bandeja de atención</h2>' +
      (state.mode === 'demo' ? form('inbox', input('conversation','Conversación','cliente-demo') + textarea('text','Mensaje del cliente'), 'Simular mensaje') : '') +
      (detail.inbox.map(caseCard).reverse().join('') || '<p>No hay mensajes.</p>') + '</section>' +
      '<details><summary>Ficha de ' + escape(detail.brand.name) + '</summary>' + companyForm(detail.brand) + '</details>' + (instagram ? instagramPanel(instagram) : '') + '</div>' +
      '<section class="card"><h2>Calendario editorial</h2>' +
      (state.brand === 'moonleaf' ? form('campaign', input('start','Inicio de la semana','','date'), 'Crear campaña de Moonleaf') : '') +
      '<details><summary>Nueva pieza</summary>' + pieceForm() + '</details>' +
      detail.pieces.sort((a,b)=>a.day.localeCompare(b.day)).map(piece => '<article class="item"><h3>' + escape(piece.title) +
        '</h3><p>' + escape(piece.day + ' · ' + piece.format + ' · ' + piece.goal) + '</p><p>' + escape(piece.script) + '</p><p>' +
        escape(piece.draft) + '</p><p>' + escape(piece.metric) + '</p><p><code>' + escape(piece.utm || piece.tracking) + '</code></p>' +
        (detail.metrics.filter(item => item.piece === piece.id).map(item => '<p>' +
          escape(item.count + ' · ' + item.type + ' · ' + item.source + ' · ' + item.reference) + '</p>').join('') || '<small>Sin resultados registrados.</small>') +
        '<details><summary>Editar pieza</summary>' + pieceForm(piece) + '</details><details><summary>Registrar resultado</summary>' +
        form('metric', '<input type="hidden" name="piece" value="' + escape(piece.id) + '"><label>Métrica<select name="type">' +
          ['consulta','clic','venta'].map(value => option(value,value)).join('') + '</select></label>' + input('count','Cantidad',1,'number') +
          input('source','Origen del dato') + input('reference','ID de origen y evidencia de atribución'), 'Registrar') + '</details></article>').join('') +
      '</section></div>' : '<p>No hay empresas cargadas en este modo.</p>')
}
function instagramPanel(data) {
  if (!data.connected) return '<section class="card"><h2>Instagram</h2><p>Cuenta profesional pendiente de conexión.</p></section>'
  return '<section class="card"><h2>Instagram</h2>' + form('ig-draft',
    '<label>Formato<select name="format"><option value="photo">Foto</option><option value="reel">Reel</option></select></label>' +
    input('url','URL pública JPEG o MP4','','url') + textarea('caption','Texto de publicación'),'Preparar publicación') +
    data.posts.map(post => '<article class="item"><p>' + escape(post.caption) + '</p><p>' +
      escape(post.url) + '</p><small>' + escape(post.status + ' · cuenta ' + post.account) + '</small>' +
      (post.status === 'draft' ? form('ig-approve','<input type="hidden" name="id" value="'+escape(post.id)+'">','Aprobar publicación en Instagram') : '') +
      (post.mediaId ? '<p>ID de publicación: '+escape(post.mediaId)+'</p>' : '') + '</article>').join('') + '</section>'
}
let visibleTasks = []
async function agenda() {
    const [{reminders,tasks},{companies,rows:calendar},work] = await Promise.all([api('personal'),api('calendar'),api('workday')])
  const dayHtml='<section class="card"><h2>Jornada</h2><p>'+escape(work.day?.state??'A la espera del agente')+'</p>'+
    (work.day?.channels??[]).map(item=>'<p>'+escape(item.name+' · '+item.status+' · '+(item.lastSync||item.checkedAt))+'</p>').join('')+
    work.ideas.map(item=>'<article class="item"><h3>'+escape(item.brand+' · '+item.title)+'</h3><p>'+
      escape(item.goal+' · '+item.action+' · '+item.metric)+'</p>'+
      (item.continueTask?'<p>'+escape('Continuar '+item.continueTask)+'</p>':'')+
      (item.priorDraft?'<p>'+escape('Borrador anterior: '+item.priorDraft)+'</p>':'')+
      (item.signals?'<p>'+escape(item.signals.source+' · '+item.signals.observedAt+' · '+item.signals.meaning)+'</p>':'')+
      (item.status==='proposed'?form('workday','<input type="hidden" name="action" value="idea"><input type="hidden" name="id" value="'+escape(item.id)+'">','Producir borrador'):'')+
      '</article>').join('')+'</section>'
  const companyNames = Object.fromEntries(companies.map(item=>[item.id,item.name]))
  const calendarPanel = '<section class="card"><h2>Calendario de negocios</h2>' + form('calendar',
    '<label>Empresa<select name="company">'+companies.map(item=>option(item.id,item.name)).join('')+'</select></label>'+
    input('day','Fecha','','date')+input('time','Hora de Buenos Aires','','time')+input('title','Acción'),'Agendar acción')+
    (calendar.map(item=>'<article class="item"><strong>'+escape(item.title)+'</strong><p>'+
      escape(item.day+' '+item.time+' · '+companyNames[item.company]+' · '+(item.status==='done'?'Hecho':'Pendiente'))+'</p>'+
      (item.status==='pending'?form('calendar','<input type="hidden" name="done" value="'+escape(item.id)+'">','Marcar como hecho'):'')+
      '</article>').join('')||'<p>No hay acciones en los próximos 90 días.</p>')+'</section>'
  visibleTasks = tasks
  const jobs = tasks.slice().reverse().map(item => '<article class="item"><strong>' +
    escape(taskLabels[item.kind] || taskLabels.draft) + '</strong><p>' + escape(item.text) + '</p><small>' +
    escape(({queued:'En cola',submitting:'Enviando a Studio',rendering:'Generando en Studio',uploading:'Subiendo a Telegram',delivered:'Entregado por Telegram',verified:'Archivo verificado',review:'Requiere revisión'})[item.phase]||taskStates[item.status]||item.status) + '</small>' + (item.waiting ? '<p>'+escape(item.waiting)+'</p>' : '') + (item.file ? '<p>'+escape(item.file)+'</p>' : '') + (item.error ? '<p>' + escape(item.error) + '</p>' : '') +
    (item.artifact ? '<div class="controls"><button data-artifact="' + escape(item.id) + '">Descargar ' +
      escape(item.artifact.filename) + '</button>' + (item.kind === 'video' ? '<button data-video="' + escape(item.id) +
      '">Exportar video WebM</button>' : '') + '</div>' : '') + '</article>').join('')
  const rows = (items, date) => items.map(item => '<div class="item"><p>' + escape(item.text) +
    '</p><small>' + escape((item[date] || '') + ' · ' + item.status) + '</small></div>').join('') || '<p>Sin registros.</p>'
  root.innerHTML = '<h1>Agenda y encargos</h1><div class="grid">' + dayHtml + calendarPanel + '<section class="card"><h2>Recordatorios</h2>' +
    rows(reminders,'local') + '</section><section class="card"><h2>Encargos</h2>' + form('tasks','<label>Tipo<select name="kind">'+Object.entries(taskLabels).filter(([key])=>!['studio-video','studio-image','delegation','codex'].includes(key)).map(([key,value])=>option(key,value)).join('')+
      '</select></label>'+textarea('text','Qué necesitás'),'Crear encargo') +
    '<p><button class="secondary" data-refresh>Actualizar encargos</button></p>' + (jobs || '<p>Sin encargos.</p>') +
    '</section><section class="card"><h2>Simulador local de Telegram</h2>' +
    form('telegram', input('text','Comando o mensaje','/ayuda'), 'Simular') + '</section></div>'
}
async function projects() {
  const spaces = await api('workspaces')
  if (!spaces.some(p => p.id === state.project && p.state === 'active')) state.project = spaces.find(p => p.state === 'active')?.id ?? ''
  const base = 'workspaces/' + encodeURIComponent(state.project)
  const [chats, memory, plans, audit, drafts, objectives, approvals, attachments, delegations, resources] = await Promise.all([
    ...(['chat','memory','plan','audit','plan-draft','objective','approval','attachment','delegation'].map(kind => state.project ? api(base+'/'+kind) : [])),api('resources')])
  const sample=resources.telemetry
  const hardware=sample?'<p>Muestra '+escape(new Date(sample.at).toLocaleString('es-AR'))+'</p><p>'+
    escape('RAM libre '+sample.ramFreeMiB+' MiB · CPU '+sample.cpuPercent+' % · Modelos '+(sample.models.join(', ')||'ninguno'))+'</p>'+
    sample.gpus.map(g=>'<p>'+escape(g.name+' · '+g.temperature+' °C · '+g.freeMiB+' MiB libres')+'</p>').join(''):'<p>Sin muestra disponible.</p>'
  const ledger=state.project?await api(base+'/ledger'):null
  const ledgerPanel=ledger?'<section class="card"><h2>Administración</h2>'+form('project-ledger',
    '<label>Tipo<select name="type"><option value="income">Ingreso</option><option value="expense">Gasto</option><option value="budget">Presupuesto</option></select></label><label>Moneda<select name="currency"><option>ARS</option><option>USD</option><option>EUR</option></select></label>'+
    input('title','Concepto','')+input('amount','Importe (ej. 1250.50)','')+input('day','Fecha','','date'),'Registrar movimiento')+
    Object.entries(ledger.totals).map(([currency,total])=>'<p>'+escape(currency+' · Ingresos '+(total.income/100).toFixed(2)+' · Gastos '+(total.expense/100).toFixed(2)+' · Resultado '+(total.net/100).toFixed(2)+' · Presupuesto '+(total.budget/100).toFixed(2))+'</p>').join('')+
    ledger.entries.slice(-20).reverse().map(row=>'<p>'+escape(row.day+' · '+row.title+' · '+row.currency+' '+(row.cents/100).toFixed(2))+'</p>').join('')+'</section>':''
  const settingNames={telegram:'Telegram',calendar:'Google Calendar',mail:'Correo',research:'Investigación pública',ocr:'OCR',visual:'Navegación visual local',telegramFiles:'Adjuntos por Telegram',voice:'Voz local',privateCalendarDirect:'Agenda privada directa',creative:'Exportación de imagen y video local',dailyBriefing:'Informe diario por Telegram (Dirección)' }
  const settings=state.coreOnly?await api('integration-settings').catch(()=>null):null
  const integrationPanel=settings?'<section class="card"><h2>Configuración local</h2><p>Calendar se aplica al guardar. Para las demás integraciones, reiniciá Clara si se modificaron.</p>'+form('integration-settings',Object.entries(settingNames).map(([key,label])=>'<label><input type="checkbox" name="'+key+'" '+(settings.selected[key]?'checked ':'')+(!settings.available[key]?'disabled ':'')+'> '+escape(label)+(settings.available[key]?'':' · falta configuración local')+(Object.hasOwn(settings.active??{},key)?(settings.active[key]?' · activa':' · inactiva'):'')+'</label>').join(''),'Guardar configuración')+'</section>':''
  const overview=state.project==='direccion'?await api(base+'/overview'):[]
  const briefing=state.project==='direccion'?await api(base+'/briefing'):null
  const directionPanel=briefing?'<section class="card"><h2>Jornada '+escape(briefing.day)+'</h2>'+briefing.priorities.map(plan=>'<p>'+escape(plan.project+' · Prioridad '+plan.priority+' · '+plan.objective+' · '+plan.state+(plan.notBefore?' · '+plan.notBefore:''))+'</p>').join('')+'</section>':''
  const space=spaces.find(p=>p.id===state.project)
  const editSpace=space ? form('project-settings',
    input('name','Nombre',space.name)+input('description','Descripción',space.description)+
    input('personality','Preferencias de conversación',space.personality??'')+
    '<label>Estado<select name="state"><option value="active">Activo</option><option value="archived">Archivado</option></select></label>',
    'Guardar ajustes') : ''
  const archived=spaces.filter(p=>p.state==='archived').map(p=>'<button data-project-restore="'+escape(p.id)+'" data-name="'+escape(p.name)+
    '" data-description="'+escape(p.description)+'">Recuperar '+escape(p.name)+'</button>').join('')
  const projectPlans=state.project?form('project-plan-draft',textarea('objective','¿Qué querés lograr?'),'Solicitar borrador')+
    drafts.slice(-10).map(d=>'<article><p>'+escape(d.text)+'</p><p>'+escape(d.status)+'</p>'+
      (d.status==='draft'?'<p>'+escape(d.proposal?.expected??'')+'</p><ol>'+
        (Array.isArray(d.proposal?.steps)?d.proposal.steps.map(step=>'<li>'+escape(String(step?.title??''))+(step?.memory_query?'<p>Consulta local: '+escape(String(step.memory_query))+'</p>':'')+'</li>').join(''):'')+
        '</ol>'+form('project-draft-edit','<input type="hidden" name="draft" value="'+escape(d.id)+'">'+
        input('expected','Resultado esperado',d.proposal?.expected??'')+
        (Array.isArray(d.proposal?.steps)?d.proposal.steps.map((step,i)=>input('title_'+i,'Paso '+(i+1),String(step?.title??''))).join(''):''),
        'Guardar edición')+'<button data-plan-draft="'+escape(d.id)+'">Aprobar y habilitar consultas locales</button>':'')+'</article>').join(''):''
  const configPlan=p=>['paused','prepared','blocked'].includes(p.state)?form('project-revise',
    '<input type="hidden" name="plan" value="'+escape(p.id)+'">'+input('expected','Resultado esperado',p.expected)+
    input('priority','Prioridad de 0 a 10',String(p.priority),'number')+
    p.steps.map(step=>'<fieldset><legend>'+escape(step.title)+'</legend>'+p.steps.filter(other=>other.id!==step.id).map(other=>
      '<label><input type="checkbox" name="dep_'+escape(step.id)+'" value="'+escape(other.id)+'" '+
      (step.after.includes(other.id)?'checked ':'')+(step.state==='done'?'disabled ':'')+'> '+escape(other.title)+'</label>').join('')+
      '</fieldset>').join(''),'Guardar dependencias'):''
  const schedulePlan=plan=>['prepared','paused'].includes(plan.state)?form('project-schedule',
    '<input type="hidden" name="plan" value="'+escape(plan.id)+'">'+input('localTime','Fecha y hora de Buenos Aires',
      plan.notBefore?new Date(Date.parse(plan.notBefore)-10800000).toISOString().slice(0,16):'','datetime-local'),
    'Guardar horario'):''
  const delegationPanel=space?form('project-delegation',input('label','Nombre de la delegación','')+
    input('minutes','Minutos de vigencia','30','number')+
    ['summary','objective','plan','attachment'].map((k,i)=>'<label><input type="checkbox" name="grant_'+k+'">'+
      ['Resumen de memoria','Títulos de objetivos','Estados de planes','Adjuntos'][i]+'</label>').join(''),
    'Conceder lectura temporal')+delegations.map(g=>'<p>'+escape(g.label)+' · '+escape(g.resources.join(', '))+
      ' <button data-delegation-revoke="'+escape(g.id)+'">Revocar</button></p>').join(''):''
  const visibleVisual=state.projectVisual&&space?await api('visual-projects/'+encodeURIComponent(state.project)):[]
  const visualPanel=state.projectVisual&&space?'<section class="card"><h2>Operaciones visuales</h2>'+
    visibleVisual.map(job=>'<details><summary>'+escape(job.app)+' · '+escape(job.state)+'</summary>'+
     (job.steps??[]).map(step=>'<p>'+escape(step.operation+' · '+step.control+(step.text?' · '+step.text:''))+'</p>').join('')+
     (['draft','paused'].includes(job.state)?form('visual-approve','<input type="hidden" name="id" value="'+escape(job.id)+'">','Aprobar secuencia exacta'):'')+
     (['draft','approved','paused','running'].includes(job.state)?form('visual-cancel','<input type="hidden" name="id" value="'+escape(job.id)+'">','Cancelar'):'')+
     (['draft','approved'].includes(job.state)?form('visual-pause','<input type="hidden" name="id" value="'+escape(job.id)+'">','Pausar'):'')+
     '</details>').join('')+'</section>':''
  const repoSettings=state.coreOnly&&space?await api('repo-settings/'+encodeURIComponent(state.project)).catch(()=>null):null
  const repoPanel=repoSettings?'<section class="card"><h2>Repositorios autorizados</h2><p>Los cambios requieren reiniciar Clara.</p>'+form('repo-settings',input('repository','Identificador','')+input('path','Carpeta Git','')+input('cache','Caché aislado de Ollama'+(repoSettings.cacheConfigured?' (vacío conserva el actual)':''),'')+textarea('read','Archivos de lectura, uno por línea')+textarea('edit','Archivos JavaScript editables, uno por línea')+textarea('test','Pruebas .mjs, una por línea'),'Autorizar alcance exacto')+repoSettings.repositories.map(row=>'<details><summary>'+escape(row.id)+'</summary><p>'+escape(row.path)+'</p><p>'+escape(row.edit.join(', '))+'</p>'+form('repo-remove','<input type="hidden" name="repository" value="'+escape(row.id)+'">','Revocar repositorio')+'</details>').join('')+'</section>':''
  const codePath='code-projects/'+encodeURIComponent(state.project)
  const code=state.projectCode&&space?await api(codePath):null
  const codePanel=code?'<section class="card"><h2>Programación</h2>'+
    (code.repositories.length?form('code-prepare','<label>Repositorio<select name="repository">'+
      code.repositories.map(repo=>option(repo.id,repo.id,false)).join('')+'</select></label>'+
      textarea('task','Tarea de JavaScript'),'Preparar tarea'):'<p>No hay repositorios autorizados en este proyecto.</p>')+
    code.repositories.map(repo=>'<details><summary>'+escape(repo.id)+'</summary><p>Edición: '+
      escape(repo.edit.join(', '))+'</p><p>Pruebas: '+escape(repo.test.join(', '))+'</p></details>').join('')+
    code.jobs.map(job=>{
      const id='<input type="hidden" name="id" value="'+escape(job.id)+'">'
      return '<details><summary>'+escape(job.repository+' · '+job.status+(job.stage?' · '+job.stage:''))+'</summary>'+
        '<p>'+escape(job.task)+'</p>'+
        (job.status==='draft'?form('code-approve',id,'Autorizar tarea exacta'):'')+
        (['draft','queued','running'].includes(job.status)?form('code-cancel',id,'Cancelar tarea'):'')+
        (job.patch?'<pre>'+escape(job.patch)+'</pre><p>'+escape(job.commit)+'</p>':'')+
        (job.status==='review'?form('code-review',id+'<input type="hidden" name="commit" value="'+escape(job.commit)+'">',
          'Aprobar revisión del commit'):'')+'</details>'
    }).join('')+'</section>':''
  const researchRows=state.projectResearch&&space?await api('research-projects/'+encodeURIComponent(state.project)):[]
  const researchJobs=state.projectResearch&&space?(await api('research-projects/'+encodeURIComponent(state.project),{operation:'jobs'})):[]
  const visibleSources=report=>(report.sources??[]).map(source=>'<li><p>'+
    escape('['+source.citation+'] '+source.title+' · '+(source.host??source.kind??''))+'</p>'+
    '<p>'+escape(source.text??'')+'</p>'+(/^https:\/\//.test(source.url)?
      '<a rel="noopener noreferrer" target="_blank" href="'+escape(source.url)+'">Abrir fuente</a>':'')+'</li>').join('')
  const researchPanel=state.projectResearch&&space?'<section class="card"><h2>Investigación</h2>'+
    form('research-search',input('query','Tema público','')+checkbox('academic','Incluir fichas académicas',false),'Buscar fuentes públicas')+
    form('research-schedule',input('query','Tema público','')+
      input('minutes','Iniciar en minutos (1 a 13)','5','number')+checkbox('academic','Incluir fichas académicas',false),'Programar consulta autorizada')+
    researchJobs.slice(0,5).map(job=>'<p>'+escape(job.query)+' · '+escape(job.state)+'</p>'+
      (job.state==='queued'?form('research-cancel','<input type="hidden" name="id" value="'+escape(job.id)+'">','Cancelar consulta'):'')).join('')+
    form('research-open',input('url','Página pública autorizada','','url'),'Leer página')+
    (researchRows.length?form('research-contrast',researchRows.map(report=>checkbox('source_'+report.id,report.query??report.at,false)).join(''),
      'Reunir extractos para contrastar'):'')+
    researchRows.map(report=>'<details><summary>'+escape(report.query??report.at)+'</summary><p>'+
      escape(report.state==='contrast_ready'?'Extractos de varios dominios disponibles para comparar.':report.provenance??report.state)+
      '</p><ol>'+visibleSources(report)+'</ol></details>').join('')+'</section>':''
  const mail=state.mailProject===state.project?state.mailData:null
  const mailPanel=state.projectMail&&space?'<section class="card"><h2>Correo</h2>'+
    form('mail-open','','Ver permisos de correo')+
    (mail?.rights.read?form('mail-read','','Consultar últimos cinco mensajes'):'')+
    (mail?.rights.draft?form('mail-draft',input('to','Para','', 'email')+input('subject','Asunto','')+textarea('text','Borrador'),'Guardar borrador'):'')+
    (mail?.messages??[]).map(message=>'<details><summary>'+escape(message.subject)+' · '+escape(message.category)+
      '</summary><p>'+escape(message.sender)+' · '+escape(message.date)+'</p><pre>'+escape(message.text)+'</pre>'+
      (message.attachments??[]).map(file=>form('mail-attachment',
       '<input type="hidden" name="uid" value="'+escape(message.uid)+'"><input type="hidden" name="validity" value="'+escape(message.validity)+'">'+
       '<input type="hidden" name="part" value="'+escape(file.part)+'"><input type="hidden" name="sha256" value="'+escape(file.sha256)+'">',
       'Guardar '+escape(file.name))).join('')+'</details>').join('')+
    (mail?.notices??[]).map(notice=>'<p>'+escape(notice.category)+' · '+escape(notice.at)+'</p>').join('')+
    (mail?.drafts??[]).map(draft=>'<details><summary>'+escape(draft.subject)+' · '+escape(draft.state)+'</summary>'+
      '<p>'+escape(draft.to)+'</p><pre>'+escape(draft.text)+'</pre>'+
      (draft.state==='draft'&&mail?.rights.send?form('mail-send','<input type="hidden" name="id" value="'+escape(draft.id)+'">','Confirmar envío exacto'):'')+
      '</details>').join('')+'</section>':''
  const preview=state.calendarPreview?.project===state.project?state.calendarPreview.row:null
  const agendaResults=state.calendarList?.project===state.project?state.calendarList.row:null
  const calendarPanel=state.projectCalendar&&space?'<section class="card"><h2>Agenda</h2>'+
    form('calendar-prepare',textarea('text','Pedido de agenda'),'Procesar pedido')+
    (agendaResults?'<ul>'+agendaResults.events.map(event=>'<li>'+escape(event.summary)+' · '+
      escape(event.start?.dateTime??event.start?.date??'')+'</li>').join('')+'</ul>'+
      (agendaResults.partial?'<p>La consulta es parcial.</p>':''):'')+
    (preview?'<p>'+escape(preview.action.operation)+' · '+escape(preview.action.title)+' · '+escape(preview.action.start.replace('T',' '))+
     ' (Buenos Aires)</p>'+form('calendar-confirm','<input type="hidden" name="id" value="'+escape(preview.id)+'">','Confirmar cambio exacto'):'')+
    '</section>':''
  const telegramBindings=state.projectTelegram?await api('telegram-projects'):[]
  const telegramSetup=state.projectTelegram&&space?'<section class="card"><h2>Telegram</h2>'+
    form('project-telegram','<label>Chat privado<select name="thread">'+
      option('0','Chat sin temas o espacio predeterminado',false)+
      telegramBindings.filter(x=>x.thread!==0).map(x=>option(x.thread,'Tema '+x.thread+
       (x.project?' · '+(spaces.find(project=>project.id===x.project)?.name??x.project):''),false)).join('')+
      '</select></label><label>Respuesta<select name="voiceMode"><option value="text">Texto</option>'+
      '<option value="audio">Archivo de audio</option><option value="both">Audio con texto breve</option></select></label>',
      'Asignar al proyecto activo')+'</section>':''
  const documentFilter=state.documentFilter?.project===state.project?state.documentFilter.value:''
  const stored=state.projectFiles&&space?await (await storedFile(state.project,documentFilter?'?q='+encodeURIComponent(documentFilter):'')).json():[]
  const removed=state.projectFiles&&space?await (await storedFile(state.project,'?trash=1')).json():[]
  const largeFiles=state.projectFiles&&space?form('project-large-file','<label>Archivo<input type="file" name="file" required></label>',
    'Guardar archivo')+form('project-file-search',input('query','Buscar por nombre o texto extraído',documentFilter),'Buscar')+
    stored.map(x=>'<p>'+escape(x.name)+' · '+x.bytes+' bytes '+
    (x.creative?'<span>'+escape(x.creative.state)+'</span> '+(x.creative.state==='review'?'<button data-stored-review="'+escape(x.id)+'">Aprobar pieza</button> ':''):'')+
    '<button data-stored-download="'+escape(x.id)+'">Descargar</button> '+
    '<button data-stored-extract="'+escape(x.id)+'">Ver texto</button> '+
    '<button data-stored-trash="'+escape(x.id)+'">Mover a papelera</button></p>').join('')+
    (removed.length?'<details><summary>Papelera</summary>'+removed.map(x=>'<p>'+escape(x.name)+
    ' <button data-stored-restore="'+escape(x.id)+'">Recuperar o completar recuperación</button> '+
    (x.state==='deleting'?'<button data-stored-trash="'+escape(x.id)+'">Completar traslado</button>':'')+'</p>').join('')+'</details>':'')+
    '<pre id="extracted-file"></pre>':''
  const briefs=state.project?await api(base+'/creative-brief'):[]
  const briefsPanel=state.project?'<section class="card"><h2>Briefs y contenidos</h2>'+form('creative-brief',input('title','Título o campaña','')+textarea('text','Objetivo, público, identidad, guion, escenas, subtítulos, referencias y licencia'),'Guardar brief')+briefs.map(brief=>'<details><summary>'+escape(brief.title)+'</summary><p>'+escape(brief.text)+'</p></details>').join('')+'</section>':''
  const creativePanel=settings?.selected.creative&&stored.some(row=>/\.(png|jpe?g)$/i.test(row.name))?'<section class="card"><h2>Estudio creativo</h2>'+form('creative-render','<label>Referencia<select name="source">'+stored.filter(row=>/\.(png|jpe?g)$/i.test(row.name)).map(row=>option(row.id,row.name,false)).join('')+'</select></label><label>Formato<select name="format"><option value="image">Imagen vertical PNG</option><option value="video">Video vertical de 5 segundos</option></select></label>','Generar pieza para revisar')+'</section>':''
  const filesPanel=space?form('project-attachment','<label>Archivo<input type="file" name="file" required></label>','Adjuntar')+
    attachments.map(x=>'<p><button data-download-project="'+escape(x.id)+'">'+escape(x.name)+'</button> · '+x.bytes+' bytes</p>').join(''):''
  root.innerHTML = '<h1>Espacios de trabajo</h1><div class="controls">' +
    spaces.filter(p => p.state === 'active').map(p => '<button data-project="'+escape(p.id)+'">'+escape(p.name)+'</button>').join('') +
    '</div><p><button data-refresh>Actualizar</button></p>'+
    (state.project==='direccion'?'<section class="card"><h2>Espacios autorizados</h2>'+overview.map(x=>'<p>'+escape(x.name)+
      ' · '+x.counts.plan+' planes · '+x.counts.objective+' objetivos</p>').join('')+'</section>':'')+'<div class="grid"><section class="card"><h2>'+escape(spaces.find(p=>p.id===state.project)?.name??'Proyecto')+
    '</h2>'+(state.project?form('project-chat',textarea('text','Mensaje')+(state.projectFiles?checkbox('documents','Consultar documentos extraídos',false):''),'Enviar al agente local'):'')+
    '<p id="project-poll-status" role="status"></p><div id="project-chat-log" aria-live="polite" data-active="'+chats.some(row=>['pending','running'].includes(row.status))+'">'+
    projectChatRows(chats)+'</div>'+
    '</section><section class="card"><h2>Memoria</h2>'+(state.project?form('project-memory',input('title','Título','')+textarea('text','Qué guardar'),'Guardar'):'')+
    memory.map(row=>form('project-memory-edit', '<input type="hidden" name="id" value="'+escape(row.id)+'">'+input('title','Título',row.title)+input('text','Recuerdo',row.text),'Corregir')+'<button data-memory-forget="'+escape(row.id)+'">Olvidar</button>').join('')+
    '</section><section class="card"><h2>Objetivos</h2>'+
    (space?form('project-objective',input('title','Título','')+textarea('text','Resultado buscado'),'Guardar objetivo'):'')+
    objectives.map(o=>'<article><strong>'+escape(o.title)+'</strong><p>'+escape(o.text)+'</p></article>').join('')+
    '</section><section class="card"><h2>Planes</h2>'+projectPlans+plans.map(p=>'<article><p>'+escape(p.objective)+'</p><small>'+
    escape(p.state+' · prioridad '+p.priority)+'</small><ol>'+p.steps.map(step=>'<li>'+escape(step.title+' · '+step.state)+
    (p.state==='blocked'&&step.state==='failed'&&step.tool&&step.attempts<2?form('project-retry',
      '<input type="hidden" name="plan" value="'+escape(p.id)+'"><input type="hidden" name="step" value="'+escape(step.id)+'">'+
      input('reason','Motivo de reintento',''),'Reintentar una vez'):'')+
    (p.next.includes(step.id)&&!step.tool?form('project-evidence','<input type="hidden" name="plan" value="'+escape(p.id)+
      '"><input type="hidden" name="step" value="'+escape(step.id)+'">'+input('evidence','Comprobante de revisión',''),'Verificar'):'')+'</li>').join('')+'</ol>'+configPlan(p)+schedulePlan(p)+
    (['prepared','paused','running','blocked'].includes(p.state)?'<button data-plan="'+escape(p.id)+'" data-op="cancel">Cancelar</button>':'')+(['paused','running','prepared'].includes(p.state)?'<button data-plan="'+escape(p.id)+'" data-op="'+(p.state==='paused'?'resume':'pause')+'">'+(p.state==='paused'?'Retomar':'Pausar')+'</button>':'')+'</article>').join('')+
    '</section><section class="card"><h2>Crear proyecto</h2>'+form('project-new',input('id','Identificador','')+input('name','Nombre','')+textarea('description','Descripción'),'Crear')+archived+editSpace+'</section><section class="card"><h2>Delegaciones</h2>'+delegationPanel+'</section><section class="card"><h2>Adjuntos</h2>'+filesPanel+largeFiles+'</section><section class="card"><h2>Aprobaciones</h2>'+
    approvals.slice(-20).reverse().map(a=>'<p>'+escape(a.status+' · '+new Date(a.expires).toLocaleString('es-AR'))+'</p>').join('')+
    '</section><section class="card"><h2>Recursos y operaciones</h2><p>'+escape(resources.state)+'</p>'+hardware+audit.slice(-12).reverse().map(row=>'<p>'+escape((row.at??'')+' '+(row.event??row.tool??'')+' '+(row.state??''))+'</p>').join('')+'</section>'+telegramSetup+calendarPanel+mailPanel+researchPanel+visualPanel+codePanel+ledgerPanel+integrationPanel+creativePanel+briefsPanel+directionPanel+repoPanel+'</div>'
}
async function render() {
  if (state.token && state.tab !== 'access') {
    try {
      const profile=await api('profile-mode')
      state.coreOnly=profile.coreOnly
      state.projectTelegram=profile.projectTelegram===true
      state.projectFiles=profile.projectFiles===true
      state.projectCalendar=profile.projectCalendar===true
      state.projectMail=profile.projectMail===true
      state.projectResearch=profile.projectResearch===true
      state.projectVisual=profile.projectVisual===true
      state.projectCode=profile.projectCode===true
    } catch { state.coreOnly=false; state.projectTelegram=false; state.projectFiles=false; state.projectCalendar=false; state.projectMail=false; state.projectResearch=false; state.projectVisual=false; state.projectCode=false }
  }
  if (state.coreOnly && state.tab !== 'access') state.tab = 'projects'
  document.querySelectorAll('[data-tab]').forEach(button => {
    button.hidden = state.coreOnly && !['projects','access'].includes(button.dataset.tab)
  })
  document.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-current', String(button.dataset.tab === state.tab)))
  if (!state.token || state.tab === 'access') return access()
  try { await {personal, brands:businesses, agenda, projects}[state.tab]() }
  catch (error) { status.textContent = error.message; if (error.message.includes('token')) access() }
}
document.addEventListener('click', async event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.tab) { state.tab = button.dataset.tab; status.textContent = ''; await render() }
  if(button.dataset.delegationRevoke){
    try{
      await api('workspaces/'+encodeURIComponent(state.project)+'/delegation/'+encodeURIComponent(button.dataset.delegationRevoke),{op:'revoke'})
      await render()
    }catch(error){status.textContent=error.message}
    return
  }
  if(button.dataset.downloadProject){
    try{
      const item=await api('workspaces/'+encodeURIComponent(state.project)+'/attachment/'+encodeURIComponent(button.dataset.downloadProject))
      const bytes=Uint8Array.from(atob(item.base64),c=>c.charCodeAt(0))
      download(new Blob([bytes],{type:'application/octet-stream'}),item.name)
    }catch(error){status.textContent=error.message}
    return
  }
  if (button.dataset.memoryForget || button.dataset.plan || button.dataset.projectRestore || button.dataset.planDraft) {
    try {
      const prefix='workspaces/'+encodeURIComponent(state.project)
      if (button.dataset.memoryForget) {
        if (!window.confirm('¿Olvidar este recuerdo?')) return
        await api(prefix+'/memory/'+encodeURIComponent(button.dataset.memoryForget),{op:'forget'})
      }
      if (button.dataset.planDraft) await api(prefix+'/plan-draft/'+encodeURIComponent(button.dataset.planDraft),{op:'approve',autonomous:true})
      if (button.dataset.op==='cancel'&&!window.confirm('¿Cancelar este plan?')) return
      if (button.dataset.plan) await api(prefix+'/plan/'+encodeURIComponent(button.dataset.plan),{op:button.dataset.op})
      if (button.dataset.projectRestore) await api('workspaces/'+encodeURIComponent(button.dataset.projectRestore),{
        name:button.dataset.name,description:button.dataset.description,state:'active'})
      await render()
    } catch(error) {status.textContent=error.message}
    return
  }
  if(button.dataset.storedReview){
    try{await storedFile(state.project,'/'+encodeURIComponent(button.dataset.storedReview)+'?review=1',{method:'POST'});await render()}catch(error){status.textContent=error.message}
    return
  }
  if(button.dataset.storedTrash||button.dataset.storedRestore){
    const trash=Boolean(button.dataset.storedTrash)
    const id=button.dataset.storedTrash??button.dataset.storedRestore
    if(trash&&!window.confirm('¿Mover este archivo del proyecto a la papelera?'))return
    try{
      await storedFile(state.project,'/'+encodeURIComponent(id)+(trash?'?confirm=1':'?restore=1'),{method:trash?'DELETE':'POST'})
      await render()
    }catch(error){status.textContent=error.message}
    return
  }
  if(button.dataset.storedDownload||button.dataset.storedExtract){
    try{
      const project=state.project
      const id=button.dataset.storedDownload??button.dataset.storedExtract
      const response=await storedFile(project,'/'+encodeURIComponent(id)+(button.dataset.storedExtract?'?extract=1':''))
      if(project!==state.project)return
      if(button.dataset.storedExtract){
        const result=await response.json()
        const preview=root.querySelector('#extracted-file')
        if(preview&&project===state.project)preview.textContent=result.texto_no_confiable
      }else{
        const blob=await response.blob()
        const name=response.headers.get('Content-Disposition')?.split("''")[1]
        if(project!==state.project)return
        const link=document.createElement('a')
        link.href=URL.createObjectURL(blob)
        link.download=name?decodeURIComponent(name):'archivo'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      }
    }catch(error){status.textContent=error.message}
    return
  }
  if (button.dataset.project) {state.project=button.dataset.project; await render()}
  if (button.id === 'access') access()
  if (button.hasAttribute('data-refresh')) await render()
  const artifact = visibleTasks.find(item => item.id === (button.dataset.artifact || button.dataset.video))?.artifact
  if (artifact && button.dataset.artifact) download(new Blob([artifact.encoding==='base64'?Uint8Array.from(atob(artifact.content),char=>char.charCodeAt(0)):artifact.content],{type:artifact.encoding==='base64'?'application/pdf':'application/octet-stream'}),artifact.filename)
  if (artifact && button.dataset.video) {
    button.disabled = true
    status.textContent = 'Exportando video. Dejá esta pestaña abierta.'
    try { download(await renderVideo(JSON.parse(artifact.content)),'clara-video.webm'); status.textContent = 'Video exportado.' }
    catch (error) { status.textContent = error.message }
    finally { button.disabled = false }
  }
  if (button.dataset.delete && confirm('¿Borrar este recuerdo privado?')) {
    try { await api('memory', {id:button.dataset.delete, remove:true}); await render(); status.textContent = 'Recuerdo borrado.' }
    catch (error) { status.textContent = error.message }
  }
})
root.addEventListener('change', async event => {
  if (event.target.id === 'mode') {state.mode = event.target.value; await render()}
  if (event.target.id === 'brand') {state.brand = event.target.value; await render()}
})
root.addEventListener('submit', async event => {
  event.preventDefault()
  const action = event.target.dataset.action
  const fields = Object.fromEntries(new FormData(event.target))
  const button = event.submitter
  if (button) button.disabled = true
  try {
    let result
    if (action === 'access') {
      state.token = fields.token.trim()
      sessionStorage.setItem('clara-token', state.token)
      state.tab = 'personal'
    } else if (action === 'chat') result = await api('chat', {...fields, remember:!!fields.remember})
    else if (action === 'project-new') {result=await api('workspaces',fields); state.project=result.id}
    else if (action === 'project-settings') result=await api('workspaces/'+encodeURIComponent(state.project),fields)
    else if (action === 'project-evidence') result=await api('workspaces/'+encodeURIComponent(state.project)+'/plan/'+encodeURIComponent(fields.plan),
      {op:'verify',step:fields.step,evidence:fields.evidence})
    else if (action === 'repo-settings'||action==='repo-remove') {
      const list=key=>(fields[key]??'').split(/\r?\n/).map(value=>value.trim()).filter(Boolean)
      result=await api('repo-settings/'+encodeURIComponent(state.project),{...fields,operation:action==='repo-remove'?'remove':'save',authorize:true,read:list('read'),edit:list('edit'),test:list('test')})
    }
    else if (action === 'creative-brief') result=await api('workspaces/'+encodeURIComponent(state.project)+'/creative-brief',fields)
    else if (action === 'creative-render') {
      const response=await storedFile(state.project,'?render=1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...fields,authorize:true})})
      result=await response.json()
    }
    else if (action === 'integration-settings') {
      const values=Object.fromEntries(Array.from(event.target.querySelectorAll('input[type=checkbox]:not(:disabled)')).map(box=>[box.name,box.checked]))
      result=await api('integration-settings',values)
    }
    else if (action === 'project-ledger') {
      if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(fields.amount))throw new Error('Ingresá un importe válido con hasta dos decimales.')
      const [whole,fraction='']=fields.amount.split('.')
      result=await api('workspaces/'+encodeURIComponent(state.project)+'/ledger',{type:fields.type,currency:fields.currency,title:fields.title,day:fields.day,cents:Number(whole)*100+Number(fraction.padEnd(2,'0'))})
    }
    else if (action === 'project-objective') result=await api('workspaces/'+encodeURIComponent(state.project)+'/objective',fields)
    else if (action === 'project-draft-edit') {
      const titles=Object.keys(fields).filter(k=>k.startsWith('title_')).sort((a,b)=>Number(a.slice(6))-Number(b.slice(6))).map(k=>fields[k])
      result=await api('workspaces/'+encodeURIComponent(state.project)+'/plan-draft/'+encodeURIComponent(fields.draft),
        {op:'edit',expected:fields.expected,titles})
    }
    else if(action==='project-file-search')state.documentFilter={project:state.project,value:fields.query.trim()}
    else if(action==='project-large-file'){
      const file=new FormData(event.target).get('file')
      const response=await storedFile(state.project,'?name='+encodeURIComponent(file.name),{method:'PUT',body:file})
      result=await response.json()
    }
    else if(action.startsWith('code-')){
      const operation=action.slice(5)
      if(operation==='review'&&!window.confirm('¿Aprobar este commit para revisión? No se fusionará.'))return
      result=await api('code-projects/'+encodeURIComponent(state.project),{operation,...fields,
        authorize:['approve','review'].includes(operation)})
    }
    else if(action.startsWith('visual-')){
      const operation=action.slice(7)
      if(operation==='approve'&&!window.confirm('¿Autorizar las acciones visuales enumeradas?'))return
      result=await api('visual-projects/'+encodeURIComponent(state.project),{operation,id:fields.id,authorize:operation==='approve'})
    }
    else if(action.startsWith('research-')){
      const path='research-projects/'+encodeURIComponent(state.project)
      if(action==='research-search')result=await api(path,{query:fields.query,academic:Boolean(fields.academic),authorizePublicQuery:true})
      if(action==='research-schedule'){
        const minutes=Number(fields.minutes)
        if(!Number.isInteger(minutes)||minutes<1||minutes>13)throw new Error('Elegí entre 1 y 13 minutos.')
        result=await api(path,{operation:'schedule',query:fields.query,academic:Boolean(fields.academic),
          due:new Date(Date.now()+minutes*60000).toISOString(),authorizePublicQuery:true})
        result.answer='Consulta pública programada.'
      }
      if(action==='research-cancel')result=await api(path,{operation:'cancel',id:fields.id})
      if(action==='research-open')result=await api(path,{operation:'open',url:fields.url,authorizePublicQuery:true})
      if(action==='research-contrast')result=await api(path,{operation:'contrast',
        reports:Object.keys(fields).filter(key=>key.startsWith('source_')).map(key=>key.slice(7))})
    }
    else if(action.startsWith('mail-')){
      const project=state.project
      const path='mail-projects/'+encodeURIComponent(project)
      const prior=state.mailProject===project?state.mailData:null
      const rights=await api(path,{operation:'capabilities'})
      const data={rights,messages:prior?.messages??[],notices:prior?.notices??[],drafts:[]}
      if(action==='mail-read'){
        const result=await api(path,{operation:'read',authorize:true,count:5})
        data.messages=result.messages
        data.notices=result.notices??[]
      }
      if(action==='mail-attachment'){
        result=await api(path,{operation:'save-attachment',authorize:true,uid:fields.uid,validity:fields.validity,
          part:Number(fields.part),sha256:fields.sha256})
        result.answer='Adjunto guardado en el proyecto.'
      }
      if(action==='mail-draft')await api(path,{operation:'draft',...fields})
      if(action==='mail-send'){
        const draft=prior?.drafts.find(item=>item.id===fields.id)
        if(!draft||!window.confirm('¿Enviar este borrador a '+draft.to+'?'))return
        result=await api(path,{operation:'send',authorize:true,id:draft.id,to:draft.to,subject:draft.subject,text:draft.text})
        result.answer=result.state==='sent'?'Correo aceptado por el proveedor.':'Resultado incierto. Revisá el estado del borrador.'
      }
      if(rights.draft)data.drafts=await api(path)
      if(project===state.project){state.mailProject=project;state.mailData=data}
    }
    else if(action==='calendar-prepare'){
      const project=state.project
      const row=await api('calendar-preview/'+encodeURIComponent(project),{op:'submit',text:fields.text})
      if(row.status==='listed'){
        state.calendarPreview=null
        state.calendarList={project,row}
        result={answer:row.events.length?'Agenda consultada.':'No hay eventos para ese día.'}
      }else if(row.direct){
        state.calendarPreview=null
        result={answer:row.state==='done'?'Evento privado registrado.':row.state==='conflict'?
          'Hay un conflicto. Elegí otro horario.':'Revisá la agenda antes de volver a enviar.'}
      }else state.calendarPreview={project,row}
    }
    else if(action==='calendar-confirm'){
      result=await api('calendar-preview/'+encodeURIComponent(state.project),{op:'confirm',id:fields.id,authorize:true})
      result.answer=result.state==='done'?'Cambio confirmado por Calendar.':result.state==='conflict'?'Hay un conflicto. Elegí otro horario.':'Resultado incierto. Revisá la agenda antes de volver a enviar.'
      if(result.state!=='conflict')state.calendarPreview=null
    }
    else if(action==='project-telegram')result=await api('telegram-projects',{thread:Number(fields.thread),project:state.project,voiceMode:fields.voiceMode})
    else if(action==='project-schedule')result=await api('workspaces/'+encodeURIComponent(state.project)+'/plan/'+encodeURIComponent(fields.plan),
      {op:'schedule',localTime:fields.localTime})
    else if(action==='project-retry')result=await api('workspaces/'+encodeURIComponent(state.project)+'/plan/'+encodeURIComponent(fields.plan),
      {op:'retry-step',step:fields.step,reason:fields.reason})
    else if (action === 'project-revise'){
      const path='workspaces/'+encodeURIComponent(state.project)+'/plan/'+encodeURIComponent(fields.plan)
      const [plan]=await api(path)
      const data=new FormData(event.target)
      result=await api(path,{op:'revise',expected:fields.expected,priority:Number(fields.priority),
        steps:plan.steps.map(step=>({id:step.id,title:step.title,after:step.state==='done'?step.after:data.getAll('dep_'+step.id)}))})
    }
    else if(action==='project-delegation')result=await api('workspaces/'+encodeURIComponent(state.project)+'/delegation',
      {op:'grant',label:fields.label,minutes:Number(fields.minutes),resources:Object.keys(fields).filter(k=>k.startsWith('grant_')).map(k=>k.slice(6))})
    else if (action === 'project-attachment'){
      const file=fields.file
      if(!(file instanceof File)||!file.size||file.size>160*1024)throw new Error('Elegí un archivo de hasta 160 KiB.')
      const bytes=new Uint8Array(await file.arrayBuffer())
      let binary=''
      for(const byte of bytes)binary+=String.fromCharCode(byte)
      result=await api('workspaces/'+encodeURIComponent(state.project)+'/attachment',{name:file.name,base64:btoa(binary)})
    }
    else if (action === 'project-plan-draft') result=await api('workspaces/'+encodeURIComponent(state.project)+'/plan-draft',fields)
    else if (action === 'project-plan') result=await api('workspaces/'+encodeURIComponent(state.project)+'/plan',
      {...fields,steps:JSON.parse(fields.steps),autonomous:!!fields.autonomous})
    else if (action === 'project-memory-edit') result=await api('workspaces/'+encodeURIComponent(state.project)+'/memory/'+encodeURIComponent(fields.id),fields)
    else if (action === 'project-chat'||action === 'project-memory') result=await api('workspaces/'+encodeURIComponent(state.project)+'/'+action.slice(8),fields)
    else if (action === 'ig-draft' || action === 'ig-approve') result = await api('brand/'+state.brand+'/instagram',
      {...fields,action:action === 'ig-draft' ? 'draft' : 'approve'})
    else if (action === 'profile' || action === 'memory' || action === 'tasks' || action === 'calendar' || action === 'workday') result = await api(action, fields)
    else if (action === 'telegram') result = await api('telegram-sim', {update_id:crypto.randomUUID(),
      message:{text:fields.text, from:{id:1}, chat:{id:1,type:'private'}}})
    else if (action === 'brand') {
      result = await api('brand/' + encodeURIComponent(fields.id.trim()), {...fields,
        products:JSON.parse(fields.products), faq:JSON.parse(fields.faq), enabled:!!fields.enabled, paused:!!fields.paused})
      state.brand = result.id
    } else result = await api('brand/' + state.brand + '/' + action,
      action === 'metric' ? {...fields,count:Number(fields.count)} : fields)
    status.textContent = result?.token ? 'Credencial de lectura (se muestra una vez): '+result.token : result?.answer || (action === 'access' ? '' : 'Guardado.')
    await render()
  } catch (error) { status.textContent = error.message }
  finally { if (button) button.disabled = false }
})
await render()

let refreshingChat = false
setInterval(async () => {
  if (!state.token || !['personal','projects'].includes(state.tab) || document.hidden || refreshingChat) return
  refreshingChat = true
  const trackedProject=state.tab==='projects'?state.project:null
  try {
    if (state.tab === 'projects') {
      const project=state.project
      const log=root.querySelector('#project-chat-log')
      if (!project || log?.dataset.active!=='true') return
      const [chats,resource]=await Promise.all([api('workspaces/'+encodeURIComponent(project)+'/chat'),api('resources')])
      if (project!==state.project || state.tab!=='projects' || !log.isConnected) return
      const markup=projectChatRows(chats)
      if (log.dataset.lastMarkup!==markup) {
        log.dataset.lastMarkup=markup
        log.innerHTML=markup
      }
      log.dataset.active=String(chats.some(row=>['pending','running'].includes(row.status)))
      const notice=root.querySelector('#project-poll-status')
      if(notice)notice.textContent=resource.state==='requires_verification'?
       'La reserva de GPU venció. Clara espera confirmar que el consumidor anterior se detuvo.':''
      return
    }
    const {chats,agent} = await api('personal')
    const log = root.querySelector('.conversation')
    const connection = root.querySelector('#agent-availability')
    if (!log || !connection || state.tab !== 'personal') return
    connection.textContent = availability(agent)
    const markup = chatRows(chats)
    if (log.dataset.lastMarkup === markup) return
    const nearBottom = log.scrollHeight-log.scrollTop-log.clientHeight < 55
    log.dataset.lastMarkup = markup
    log.innerHTML = markup
    if (nearBottom) log.scrollTop = log.scrollHeight
  } catch {
    if(trackedProject&&state.tab==='projects'&&trackedProject===state.project){
      const notice=root.querySelector('#project-poll-status')
      if(notice)notice.textContent='Sin conexión con el servicio local. Volveré a intentar.'
    }
    const connection = root.querySelector('#agent-availability')
    if (connection) connection.textContent = 'Panel sin conexión. Reintentando…'
  } finally { refreshingChat = false }
}, 5000)
