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
  description: 'context',
  summary: 'context',
  details: 'context',
  notes: 'context',
  tasks: 'context',
  steps: 'context',
  implementation: 'context',
  'acceptance criteria': 'acceptance_criteria',
  'success criteria': 'acceptance_criteria',
  validation: 'acceptance_criteria',
  testing: 'acceptance_criteria',
  tests: 'acceptance_criteria',
  'test plan': 'acceptance_criteria',
  constraints: 'constraints',
  risks: 'constraints',
  'expected output': 'expected_output',
  deliverables: 'expected_output',
  output: 'expected_output',
  'do not do': 'do_not_do',
  'do not': 'do_not_do',
  "don'ts": 'do_not_do',
  'out of scope': 'do_not_do',
}

function headingLabel(line: string): string | null {
  const md = line.match(/^#{1,6}\s+(.+?)\s*$/)
  if (md) return md[1].replace(/[:#*_`]+$/g, '').trim()
  const bold = line.match(/^\*\*(.+?)\*\*:?\s*$/)
  if (bold) return bold[1].replace(/:$/, '').trim()
  return null
}

// Recognizes plain "Label:" section markers (e.g. "Goal:" or "Do NOT: x"),
// but only for known section names so ordinary prose with colons is untouched.
function plainLabel(line: string): { field: keyof ParsedPrompt; rest: string } | null {
  const m = line.match(/^([A-Za-z][A-Za-z' ]{0,40}?)\s*:\s*(.*)$/)
  if (!m) return null
  const field = SECTION_FIELDS[m[1].trim().toLowerCase()]
  if (!field) return null
  return { field, rest: m[2] }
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
  // Content that does not belong to a recognized field is preserved (never
  // dropped). Leading no-heading body and unknown headed sections are folded
  // into context so imports stay forgiving.
  type Overflow = { label: string; buf: string[] }
  const overflow: Overflow[] = []
  const leading: string[] = []
  let unknownTarget: Overflow | null = null

  for (const line of lines) {
    const label = headingLabel(line)
    if (label !== null) {
      const heading = label.toLowerCase()
      const h1 = line.match(/^#\s+(.+?)\s*$/)
      if (h1 && !result.title) {
        result.title = h1[1].replace(/^task:\s*/i, '').trim()
        current = null
        unknownTarget = null
        continue
      }
      const field = SECTION_FIELDS[heading]
      if (field) {
        current = field
        unknownTarget = null
        if (!buffers.has(field)) buffers.set(field, [])
        continue
      }
      // Unknown heading: preserve its body in a labeled overflow block.
      const block: Overflow = { label, buf: [] }
      overflow.push(block)
      current = null
      unknownTarget = block
      continue
    }
    const plain = plainLabel(line)
    if (plain) {
      current = plain.field
      unknownTarget = null
      if (!buffers.has(plain.field)) buffers.set(plain.field, [])
      if (plain.rest.trim()) buffers.get(plain.field)!.push(plain.rest)
      continue
    }
    if (current) {
      buffers.get(current)!.push(line)
    } else if (unknownTarget) {
      unknownTarget.buf.push(line)
    } else {
      leading.push(line)
    }
  }

  for (const [field, buf] of buffers) {
    const value = buf.join('\n').trim()
    if (value && !result[field]) result[field] = value
  }

  // Fold preserved content into context: recognized context first, then
  // leading no-heading body, then unknown headed sections (labeled).
  const contextParts: string[] = []
  if (result.context) contextParts.push(result.context)
  const leadingText = leading.join('\n').trim()
  if (leadingText) contextParts.push(leadingText)
  for (const block of overflow) {
    const body = block.buf.join('\n').trim()
    if (body) contextParts.push(`**${block.label}**\n${body}`)
  }
  result.context = contextParts.join('\n\n')

  if (!result.title) {
    const firstLine = lines.find((l) => l.trim().length > 0)
    if (firstLine) {
      const cleaned = firstLine.replace(/^#+\s*/, '').replace(/^task:\s*/i, '').trim()
      result.title = cleaned.length > 120 ? cleaned.slice(0, 117) + '...' : cleaned
    }
  }

  return result
}
