import './source.css'
import type { ReactNode } from 'react'

const plain = (text: string) => text
  .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, title: string, alias: string | undefined) => alias || title)
  .replace(/\*\*([^*\n]+)\*\*/g, '$1')
  .replace(/<br\s*\/?>/gi, '\n')
  .trim()
const tableCells = (line: string) =>
  line.trim().replace(/^\||\|$/g, '').split('|').map(plain)
const rule = (cells: string[]) => cells.every(value => /^:?-{2,}:?$/.test(value))

// F2 imports plain Markdown. Format its conventional sections and tables without interpreting HTML or external links.
export function SourceText({text}: {text: string}) {
  const lines = text.split(/\r?\n/)
  const blocks: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || /^[-*]{3,}$/.test(line)) continue
    const heading = line.match(/^#{1,6}\s+(.+)/)
    if (heading) {
      blocks.push(<h3 key={i}>{plain(heading[1])}</h3>)
    } else if (line.startsWith('|')) {
      const start = i
      const records = [tableCells(line)]
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) records.push(tableCells(lines[++i]))
      const hasHeader = records.length > 1 && rule(records[1])
      const rows = records.filter(cells => !rule(cells))
      blocks.push(<div key={start} className="source-table"><table>
        {hasHeader && <thead><tr>{rows.shift()?.map((cell, col) => <th key={col} scope="col">{cell}</th>)}</tr></thead>}
        <tbody>{rows.map((cells, row) => <tr key={row}>{cells.map((cell, col) =>
          col === 0 ? <th key={col} scope="row">{cell}</th> : <td key={col}>{cell}</td>)}</tr>)}</tbody>
      </table></div>)
    } else {
      const start = i
      const group = [line]
      while (i + 1 < lines.length && /^\s*[^|#\s]/.test(lines[i + 1])) group.push(lines[++i])
      blocks.push(<p key={start}>{plain(group.join('\n'))}</p>)
    }
  }
  return <div className="source-notes source-material">{blocks}</div>
}
