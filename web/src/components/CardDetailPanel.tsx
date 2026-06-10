import type { BoardDetail, Worker } from '../types'
interface Props { cardId: number; board: BoardDetail; workers: Worker[]; onClose: () => void }
export default function CardDetailPanel(_props: Props) { void _props; return null }
