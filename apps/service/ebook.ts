const bytes=value=>Uint8Array.from(value,char=>char.charCodeAt(0)&255)
const cp1252=new Map([[0x20ac,0x80],[0x2013,0x96],[0x2014,0x97],[0x2018,0x91],[0x2019,0x92],[0x201c,0x93],[0x201d,0x94],[0x2022,0x95],[0x2026,0x85]])
function pdfText(value) {
  return Array.from(value.normalize('NFC'),char=>{
    const n=char.codePointAt(0)
    const code=cp1252.get(n)??(n>=32&&n<=255?n:63)
    return '\\'+code.toString(8).padStart(3,'0')
  }).join('')
}
function lines(text,max) {
  const result=[]
  for (const para of text.trim().split(/\r?\n/)) {
    let buffer=''
    for (const word of para.replace(/^#{1,6}\s*/,'').replace(/\*\*/g,'').split(/\s+/)) {
      if (buffer&&(buffer.length+word.length>max)) {result.push(buffer);buffer=''}
      buffer=buffer?buffer+' '+word:word
    }
    result.push(buffer)
  }
  return result
}
export function ebookArtifact(title,content) {
  const pages=[]
  const wrapped=lines(content.slice(0,13500),76)
  for(let i=0;i<wrapped.length;i+=37) pages.push(wrapped.slice(i,i+37))
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']
  const ids=[]
  for (const [index,page] of pages.entries()) {
    const current=objects.length+1
    ids.push(current+' 0 R')
    const draw=['0.15 0.25 0.19 rg',
      'BT /F2 18 Tf 58 768 Td ('+pdfText(title.slice(0,51))+') Tj ET',
      '0.26 0.31 0.28 rg','BT /F1 10 Tf 58 739 Td (BORRADOR PARA REVISION) Tj ET',
      'BT /F1 11 Tf 58 710 Td 16 TL '+page.map(text=>'('+pdfText(text)+') Tj T*').join(' ')+' ET',
      'BT /F1 9 Tf 58 55 Td ('+pdfText('Clara · '+(index+1)+' / '+pages.length)+') Tj ET'].join('\n')
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(current+1)+' 0 R >>')
    objects.push('<< /Length '+draw.length+' >>\nstream\n'+draw+'\nendstream')
  }
  objects[1]='<< /Type /Pages /Kids ['+ids.join(' ')+'] /Count '+ids.length+' >>'
  let pdf='%PDF-1.4\n'
  const offsets=['0000000000 65535 f ']
  objects.forEach((object,i)=>{
    offsets.push(String(pdf.length).padStart(10,'0')+' 00000 n ')
    pdf+=(i+1)+' 0 obj\n'+object+'\nendobj\n'
  })
  const xref=pdf.length
  pdf+='xref\n0 '+offsets.length+'\n'+offsets.join('\n')+'\ntrailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
  return {filename:'ebook-borrador.pdf',encoding:'base64',content:btoa(String.fromCharCode(...bytes(pdf)))}
}
