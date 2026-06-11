import { Hub } from './hub'
import { makeEnvelope, type EventType } from './events'

export const hub = new Hub()

export function publish(type: EventType, payload: unknown) {
  hub.broadcast(makeEnvelope(type, payload))
}
