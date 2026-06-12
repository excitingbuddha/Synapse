import type { Board, BoardDetail, BoardQuestion, Card, CardDetail, CardLink, CardQuestion, Column, ExportResponse, PromptResponse, QuestionStatus, ReviewResolution, Worker } from './types'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    ...init,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as any
    const msg = typeof body.error === 'string' ? body.error : body.error ? JSON.stringify(body.error) : `HTTP ${res.status}`
    throw new Error(msg)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const api = {
  boards: {
    list: () => req<Board[]>('/boards'),
    get: (id: number) => req<BoardDetail>(`/boards/${id}`),
    create: (name: string) => req<Board>('/boards', { method: 'POST', body: JSON.stringify({ name }) }),
    update: (id: number, data: Partial<Pick<Board, 'name' | 'prompt_template'>>) =>
      req<Board>(`/boards/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/boards/${id}`, { method: 'DELETE' }),
  },
  columns: {
    create: (boardId: number, name: string) =>
      req<Column>(`/boards/${boardId}/columns`, { method: 'POST', body: JSON.stringify({ name }) }),
    update: (id: number, data: { name?: string; position?: number }) =>
      req<Column>(`/columns/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/columns/${id}`, { method: 'DELETE' }),
  },
  cards: {
    list: (boardId: number) => req<Card[]>(`/boards/${boardId}/cards`),
    get: (id: number) => req<CardDetail>(`/cards/${id}`),
    create: (boardId: number, data: { title: string; columnId: number } & Partial<Card>) =>
      req<Card>(`/boards/${boardId}/cards`, { method: 'POST', body: JSON.stringify(data) }),
    import: (
      boardId: number,
      data: { columnId: number; prompt: string; title?: string; repo?: string; branch?: string; priority?: Card['priority']; worker_id?: number | null },
    ) => req<Card>(`/boards/${boardId}/cards/import`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Card>) =>
      req<Card>(`/cards/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    move: (id: number, columnId: number, position: number) =>
      req<Card>(`/cards/${id}/move`, { method: 'POST', body: JSON.stringify({ columnId, position }) }),
    convert: (id: number, tasks: { title: string }[]) =>
      req<Card[]>(`/cards/${id}/convert`, { method: 'POST', body: JSON.stringify({ tasks }) }),
    remove: (id: number) => req<void>(`/cards/${id}`, { method: 'DELETE' }),
  },
  prompt: {
    get: (cardId: number) => req<PromptResponse>(`/cards/${cardId}/prompt`),
    ticket: (cardId: number) => req<{ ticket: string }>(`/cards/${cardId}/prompt/ticket`),
    freeze: (cardId: number, force = false) =>
      req<PromptResponse>(`/cards/${cardId}/prompt/freeze${force ? '?force=true' : ''}`, { method: 'POST' }),
    update: (cardId: number, promptFrozen: string) =>
      req<PromptResponse>(`/cards/${cardId}/prompt`, { method: 'PATCH', body: JSON.stringify({ promptFrozen }) }),
    unfreeze: (cardId: number) => req<void>(`/cards/${cardId}/prompt`, { method: 'DELETE' }),
  },
  links: {
    create: (cardId: number, data: { label: string; url: string; type?: string | null }) =>
      req<CardLink>(`/cards/${cardId}/links`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Pick<CardLink, 'label' | 'url' | 'type'>>) =>
      req<CardLink>(`/links/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/links/${id}`, { method: 'DELETE' }),
  },
  export: {
    opencode: (cardId: number, force = false) =>
      req<ExportResponse>(`/cards/${cardId}/export/opencode`, {
        method: 'POST',
        body: JSON.stringify({ force }),
      }),
  },
  questions: {
    list: (cardId: number) => req<CardQuestion[]>(`/cards/${cardId}/questions`),
    openForBoard: (boardId: number) => req<BoardQuestion[]>(`/boards/${boardId}/questions?status=open`),
    create: (cardId: number, data: { question: string; context?: string; asked_by?: string }) =>
      req<CardQuestion>(`/cards/${cardId}/questions`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (
      id: number,
      data: {
        answer?: string
        answered_by?: string
        status?: QuestionStatus
        resolution?: ReviewResolution
      },
    ) =>
      req<CardQuestion>(`/questions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
  },
  reviews: {
    create: (cardId: number, data: { question: string; context?: string; asked_by?: string }) =>
      req<CardQuestion>(`/cards/${cardId}/reviews`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
  workers: {
    list: () => req<Worker[]>('/workers'),
    create: (data: Partial<Worker> & { name: string }) =>
      req<Worker>('/workers', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: Partial<Omit<Worker, 'active'>> & { active?: boolean }) =>
      req<Worker>(`/workers/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => req<void>(`/workers/${id}`, { method: 'DELETE' }),
  },
}
