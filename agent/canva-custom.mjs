import {writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'

const editUrl=/^https:\/\/www\.canva\.com\/design\/[\w-]+\/[\w-]+\/edit$/
const cat='🐈'
const labels={
  create:/^(crear|create|crear un diseño|create a design)$/i,
  custom:/tamaño personalizado|custom size/i,
  width:/^(ancho|width)$/i, height:/^(alto|height)$/i,
  unit:/unidad|unit|^px$|^cm$/i,
  newDesign:/^(crear (?:un )?(?:diseño nuevo|nuevo diseño|diseño)|create new design)$/i,
  text:/^(texto|text)$/i, add:/agregar (?:una )?caja de texto|add a text box/i,
  font:/tamaño de (?:la )?fuente|font size/i,
  position:/^(posición|position)$/i,
  saved:/todos los cambios (?:se )?guardados|todos los cambios se (?:han )?guardaron|all changes saved|guardado en canva/i
}
const control=(page,label)=>page.getByRole('spinbutton',{name:label}).or(page.getByRole('textbox',{name:label})).or(page.getByRole('combobox',{name:label})).first()
const button=(page,label)=>page.getByRole('button',{name:label}).first()
const displayed=(page,label)=>page.getByText(label).first()
const clean=url=>url.split(/[?#]/,1)[0]
const designId=url=>new URL(url).pathname.split('/')[2]
const coverSize=spec=>String(spec.width)+' × '+String(spec.height)+' cm'

export async function createCustomCanva(context,job,folder,{desktop,pause,shot},evidence) {
  const spec=job.custom
  if(spec.subject!=='gato'||![spec.width,spec.height].every(n=>Number.isFinite(n)&&n>=5&&n<=200))
    throw new Error('Especificación de Canva inválida')
  const checkpoint=join(folder,'canva-custom.json')
  const state=await readFile(checkpoint,'utf8').then(JSON.parse).catch(e=>{if(e.code!=='ENOENT')throw e;return null})
  if(state?.creating&&!state.edit)pause('Canva dejó la creación sin confirmar; necesito revisar el borrador antes de reintentar.')
  desktop()
  let page=context.pages().find(tab=>/^https:\/\/www\.canva\.com\/(?:[a-z_]+\/)?$/.test(tab.url()))||
    context.pages().find(tab=>tab.url()==='about:blank')||await context.newPage()
  if(state?.edit&&editUrl.test(state.edit)) {
    await page.goto(state.edit,{waitUntil:'domcontentloaded'})
  } else {
    if(page.url()==='about:blank')await page.goto('https://www.canva.com/',{waitUntil:'domcontentloaded'})
    const home=button(page,labels.create)
    const auth=page.getByText(/^(iniciar sesión|log in|sign in|registrarme)$/i).first()
    await home.or(auth).first().waitFor({timeout:15000}).catch(()=>{})
    if(!await home.isVisible())pause('Iniciá sesión en Canva en el Chrome de Clara y retomo el diseño.')
    await home.click()
    await displayed(page,labels.custom).click({timeout:12000})
    const unit=control(page,labels.unit).or(button(page,labels.unit)).first()
    if(await unit.evaluate(el=>el.tagName==='SELECT').catch(()=>false)){
      await unit.selectOption({label:'cm'})
      if(await unit.locator('option:checked').textContent()!=='cm')throw new Error('No se confirmó cm')
    }else{
      await unit.click({timeout:8000})
      await page.getByRole('option',{name:/^cm$/i}).or(page.getByText(/^cm$/i)).last().click({timeout:8000})
      if(!await page.getByText(/^cm$/i).first().isVisible())throw new Error('No se confirmó cm')
    }
    const width=control(page,labels.width),height=control(page,labels.height)
    await width.fill(String(spec.width))
    await height.fill(String(spec.height))
    if(Number(await width.inputValue())!==spec.width||Number(await height.inputValue())!==spec.height)
      throw new Error('Canva modificó las dimensiones solicitadas')
    await shot(page,folder,evidence,'Tamaño personalizado confirmado: '+coverSize(spec))
    await button(page,labels.newDesign).waitFor({timeout:10000})
    await writeFile(checkpoint,JSON.stringify({creating:true,dimensions:coverSize(spec)}))
    const popup=context.waitForEvent('page',{timeout:10000}).catch(()=>null)
    await button(page,labels.newDesign).click({timeout:10000})
    page=await popup||page
    await page.waitForURL(url=>editUrl.test(clean(url.href)),{timeout:25000})
    await writeFile(checkpoint,JSON.stringify({edit:clean(page.url()),dimensions:coverSize(spec)}))
  }
  const edit=clean(page.url())
  if(!editUrl.test(edit))pause('Volvé a iniciar sesión en Canva en el Chrome de Clara y retomo el diseño.')
  const textTab=page.getByRole('tab',{name:labels.text}).or(button(page,labels.text)).first()
  await textTab.waitFor({timeout:16000})
  if(!await page.getByText(cat,{exact:true}).first().isVisible()){
    await textTab.click()
    await button(page,labels.add).click({timeout:10000})
    const field=page.locator('[contenteditable=true]:focus')
    await field.waitFor({timeout:8000})
    await field.fill(cat)
    const font=control(page,labels.font)
    const fontSize=Math.min(300,Math.round(Math.min(spec.width,spec.height)*9))
    await font.fill(String(fontSize),{timeout:12000})
    await font.press('Enter')
    if(Number(await font.inputValue())!==fontSize)throw new Error('No se confirmó la escala del gato')
    await page.getByText(cat,{exact:true}).first().waitFor({timeout:10000})
    await shot(page,folder,evidence,'Gato visible como elemento editable en el centro')
  }
  const saved=page.getByRole('button',{name:labels.saved}).or(page.getByText(labels.saved)).or(page.locator('[aria-label]').filter({hasText:labels.saved})).first()
  await saved.waitFor({state:'attached',timeout:8000}).catch(()=>{})
  desktop()
  await page.reload({waitUntil:'domcontentloaded'})
  await textTab.waitFor({timeout:18000})
  await page.getByText(cat,{exact:true}).first().waitFor({timeout:12000})
  if(!editUrl.test(clean(page.url()))||designId(edit)!==designId(page.url()))throw new Error('Canva no reabrió el editor del diseño')
  const document=await readFile(checkpoint,'utf8').then(JSON.parse)
  if(document.edit!==edit||document.dimensions!==coverSize(spec))
    throw new Error('No hay constancia del tamaño personalizado para el diseño reabierto')
  await shot(page,folder,evidence,'Diseño guardado y reabierto en el editor; gato visible')
  const pixels=await verifyDimensions(page,folder,spec)
  evidence.push('Exportación local del lienzo verificada: '+pixels.join(' × ')+' px')
  await writeFile(join(folder,'verified-canva.json'),JSON.stringify({edit,dimensions:document.dimensions,pixels,cat:true,reopened:true}))

  return {edit}
}

async function verifyDimensions(page,folder,spec) {
  await button(page,/^(compartir|share)$/i).click({timeout:10000})
  await button(page,/^(descargar|download)$/i).or(page.getByRole('menuitem',{name:/^(descargar|download)$/i})).first().click({timeout:10000})
  await page.getByText(/^PNG$/i).first().waitFor({timeout:10000})
  const pending=page.waitForEvent('download',{timeout:22000})
  pending.catch(()=>{})
  await page.getByRole('button',{name:/^(descargar|download)$/i}).last().click({timeout:10000})
  const downloaded=await pending
  const path=join(folder,'canva-verificacion.png')
  await downloaded.saveAs(path)
  const bytes=await readFile(path)
  if(bytes.length<24||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')
    throw new Error('La exportación de Canva no es PNG')
  const pixels=[bytes.readUInt32BE(16),bytes.readUInt32BE(20)]
  const expected=[spec.width,spec.height].map(cm=>Math.round(cm*96/2.54))
  if(pixels.some((dimension,i)=>Math.abs(dimension-expected[i])>2))
    throw new Error('La exportación no coincide con el tamaño del lienzo solicitado')
  return pixels
}
