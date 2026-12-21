export const escape = value => String(value ?? '').replace(/[&<>"']/g, letter => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[letter]))
function markdownInline(text) {
  return escape(text).replace(/(`[^`]+?`|\*\*[^*]+?\*\*|\[[^\]]+\]\(https:\/\/[^\s<>"()]+\))/g, part => {
    if (part.startsWith('`')) return '<code>'+part.slice(1,-1)+'</code>'
    if (part.startsWith('**')) return '<strong>'+part.slice(2,-2)+'</strong>'
    const split=part.lastIndexOf('](')
    return '<a href="'+part.slice(split+2,-1)+'" target="_blank" rel="noopener noreferrer">'+part.slice(1,split)+'</a>'
  })
}
export function markdown(text) {
  const blocks = []
  let code = null
  let list = ''
  const lines=text.split(/\r?\n/)
  const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim())
  for (let index=0; index<lines.length; index++) {
    const line=lines[index]
    if (code !== null && !line.startsWith('~~~') && !line.startsWith('```')) { code.push(line); continue }
    const item = line.match(/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/)
    const nextList = item ? (item[2] ? 'ol' : 'ul') : ''
    if (list && list !== nextList) blocks.push('</'+list+'>')
    if (nextList && nextList !== list) blocks.push('<'+nextList+'>')
    list = nextList
    if (item) { blocks.push('<li>'+markdownInline(item[3])+'</li>'); continue }
    if (line.startsWith('~~~') || line.startsWith('```')) {
      if (code === null) code = []
      else { blocks.push('<pre><code>'+escape(code.join('\n'))+'</code></pre>'); code = null }
      continue
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[index+1]??'')) {
      const head=cells(line)
      const separator=cells(lines[index+1])
      if (head.length>1 && head.length===separator.length && separator.every(cell=>/^:?-{3,}:?$/.test(cell))) {
        blocks.push('<table><thead><tr>'+head.map(cell=>'<th>'+markdownInline(cell)+'</th>').join('')+'</tr></thead><tbody>')
        index++
        while (lines[index+1]?.includes('|')) {
          const row=cells(lines[index+1])
          if (row.length!==head.length) break
          index++
          blocks.push('<tr>'+row.map(cell=>'<td>'+markdownInline(cell)+'</td>').join('')+'</tr>')
        }
        blocks.push('</tbody></table>')
        continue
      }
    }
    const heading=line.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const level=heading[1].length+2
      blocks.push('<h'+level+'>'+markdownInline(heading[2])+'</h'+level+'>')
    } else if (line.startsWith('> ')) blocks.push('<blockquote>'+markdownInline(line.slice(2))+'</blockquote>')
    else if (line.trim()) blocks.push('<p>'+markdownInline(line)+'</p>')
  }
  if (list) blocks.push('</'+list+'>')
  if (code !== null) blocks.push('<pre><code>'+escape(code.join('\n'))+'</code></pre>')
  return blocks.join('')
}
