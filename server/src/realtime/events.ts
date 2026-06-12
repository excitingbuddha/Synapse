export const EVENT_TYPES = [
  'BoardUpdated',
  'ColumnUpdated',
  'CardCreated',
  'CardUpdated',
  'CardDeleted',
  'CardMoved',
  'CardClaimed',
  'CardBlocked',
  'CardCompleted',
  'CardLinkAdded',
  'CardNoteAdded',
  'WorkerUpdated',
  'PromptFrozen',
  'PromptRegenerated',
  'OpenCodeExported',
  'QuestionAsked',
  'QuestionAnswered',
  'QuestionDismissed',
  'ReviewRequested',
  'ReviewResolved',
] as const

export type EventType = (typeof EVENT_TYPES)[number]

export interface EventEnvelope {
  type: EventType
  timestamp: string
  payload: unknown
}

export function makeEnvelope(type: EventType, payload: unknown): EventEnvelope {
  return { type, timestamp: new Date().toISOString(), payload }
}
