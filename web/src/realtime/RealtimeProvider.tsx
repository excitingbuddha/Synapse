import { createContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { RealtimeSocket, defaultSocketUrl, type RealtimeEvent, type SocketStatus } from './socket'

export interface RealtimeContextValue {
  status: SocketStatus
  subscribe: (fn: (event: RealtimeEvent) => void) => () => void
}

export const RealtimeContext = createContext<RealtimeContextValue>({
  status: 'connecting',
  subscribe: () => () => {},
})

type Listener = (event: RealtimeEvent) => void

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const listenersRef = useRef(new Set<Listener>())
  const [status, setStatus] = useState<SocketStatus>('connecting')

  useEffect(() => {
    const socket = new RealtimeSocket(defaultSocketUrl())
    setStatus(socket.status)
    const offStatus = socket.onStatus(setStatus)
    const offEvent = socket.onEvent((event) => {
      listenersRef.current.forEach((fn) => fn(event))
    })
    return () => {
      offStatus()
      offEvent()
      socket.dispose()
    }
  }, [])

  const subscribe = useCallback((fn: Listener) => {
    listenersRef.current.add(fn)
    return () => {
      listenersRef.current.delete(fn)
    }
  }, [])

  return (
    <RealtimeContext.Provider value={{ status, subscribe }}>
      {children}
    </RealtimeContext.Provider>
  )
}
