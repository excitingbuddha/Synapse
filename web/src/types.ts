export type Priority = 'low' | 'med' | 'high' | 'urgent'
export type PromptStatus = 'live' | 'frozen' | 'stale'
export type CardType = 'plan' | 'build'
export type PlanStatus = 'planning' | 'review' | 'approved' | 'archived'
export type QuestionStatus = 'open' | 'answered' | 'dismissed'
export type QuestionKind = 'question' | 'review'
export type ReviewResolution = 'approved' | 'rejected' | 'changes_requested'

export interface CardQuestion {
  id: number
  card_id: number
  question: string
  context: string | null
  answer: string | null
  status: QuestionStatus
  kind: QuestionKind
  resolution: ReviewResolution | null
  asked_by: string | null
  answered_by: string | null
  created_at: string
  answered_at: string | null
  updated_at: string
}

export type BoardQuestion = CardQuestion & { card_title?: string }

export interface CardChild {
  id: number
  title: string
  column_id: number
  column_name: string
  done: boolean
}

export interface PlanParent {
  id: number
  title: string
}

export interface Board {
  id: number; name: string; prompt_template: string
  created_at: string; updated_at: string
}
export interface Column {
  id: number; board_id: number; name: string; position: number
}
export interface BoardDetail extends Board { columns: Column[] }
export interface Card {
  id: number; board_id: number; column_id: number; position: number
  title: string; repo: string; branch: string; goal: string; context: string
  acceptance_criteria: string; constraints: string; expected_output: string; do_not_do: string
  card_type: 'plan' | 'build'; plan_status: 'planning' | 'review' | 'approved' | 'archived' | null; parent_card_id: number | null
  priority: Priority; worker_id: number | null
  pr_url: string; pr_status: string | null; pr_number: number | null
  prompt_frozen: string | null; prompt_frozen_hash: string | null
  original_prompt: string | null
  open_question_count?: number
  open_review_count?: number
  created_at: string; updated_at: string
}
export interface CardLink {
  id: number; card_id: number; label: string; url: string; type: string | null; position: number
}
export interface CardDetail extends Card { links: CardLink[]; children?: CardChild[]; parent?: PlanParent | null; questions?: CardQuestion[] }
export interface Worker {
  id: number; name: string; agent_type: string; model: string; environment: string
  default_working_dir: string; notes: string; active: 0 | 1
  created_at: string; updated_at: string
}
export interface PromptResponse { rendered: string; status: PromptStatus; live?: string }
export interface ExportResponse { path: string; filename: string; command: string; sessionTitle: string; link: CardLink }
