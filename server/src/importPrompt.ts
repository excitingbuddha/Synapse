export type ParsedPrompt = {
  title: string
  goal: string
  context: string
  acceptance_criteria: string
  constraints: string
  expected_output: string
  do_not_do: string
}

const SECTION_FIELDS: Record<string, keyof ParsedPrompt> = {
  goal: 'goal',
  objective: 'goal',
  task: 'goal',
  context: 'context',
  background: 'context',
  requirements: 'context',
  'acceptance criteria': 'acceptance_criteria',
  'success criteria': 'acceptance_criteria',
  constraints: 'constraints',
  'expected output': 'expected_output',
  deliverables: 'expected_output',
  output: 'expected_output',
  'do not do': 'do_not_do',
  'do not': 'do_not_do',
  "don'ts": 'do_not_do',
  'out of scope': 'do_not_do',
}

function normalizeHeading(line: string): string | null {
  const md = line.match(/^#{1,6}\s+(.+?)\s*$/)
  if (md) return md[1].replace(/[:#*_`]+$/g, '').trim().toLowerCase()
  const bold = line.match(/^\*\*(.+?)\*\*:?\s*$/)
  if (bold) return bold[1].replace(/:$/, '').trim().toLowerCase()
  return null
}

export function parsePrompt(text: string): ParsedPrompt {
  const result: ParsedPrompt = {
    title: '',
    goal: '',
    context: '',
    acceptance_criteria: '',
    constraints: '',
    expected_output: '',
    do_not_do: '',
  }
  const lines = text.split(/\r?\n/)
  let current: keyof ParsedPrompt | null = null
  const buffers = new Map<keyof ParsedPrompt, string[]>()

  for (const line of lines) {
    const heading = normalizeHeading(line)
    if (heading !== null) {
      const h1 = line.match(/^#\s+(.+?)\s*$/)
      if (h1 && !result.title) {
        result.title = h1[1].replace(/^task:\s*/i, '').trim()
        current = null
        continue
      }
      const field = SECTION_FIELDS[heading]
      if (field) {
        current = field
        if (!buffers.has(field)) buffers.set(field, [])
        continue
      }
      current = null
      continue
    }
    if (current) buffers.get(current)!.push(line)
  }

  for (const [field, buf] of buffers) {
    const value = buf.join('\n').trim()
    if (value && !result[field]) result[field] = value
  }

  if (!result.title) {
    const firstLine = lines.find((l) => l.trim().length > 0)
    if (firstLine) {
      const cleaned = firstLine.replace(/^#+\s*/, '').replace(/^task:\s*/i, '').trim()
      result.title = cleaned.length > 120 ? cleaned.slice(0, 117) + '...' : cleaned
    }
  }

  return result
}
