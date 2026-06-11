import { useContext, useEffect, useRef } from 'react'
import { RealtimeContext } from './RealtimeProvider'
import type { RealtimeEvent, SocketStatus } from './socket'

export function useRealtimeStatus(): SocketStatus {
  return useContext(RealtimeContext).status
}

export function useRealtimeEvents(handler: (event: RealtimeEvent) => void) {
  const { subscribe } = useContext(RealtimeContext)
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  useEffect(() => {
    return subscribe((event) => handlerRef.current(event))
  }, [subscribe])
}
