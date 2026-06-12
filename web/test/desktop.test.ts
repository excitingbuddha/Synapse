import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_PREF_KEY,
  describeEvent,
  enableDesktopNotifications,
  getPermission,
  isDesktopEnabled,
  isSupported,
  notify,
  setDesktopEnabled,
} from '../src/notifications/desktop'

type PermissionValue = 'default' | 'granted' | 'denied'

function stubNotification(permission: PermissionValue) {
  const instances: Array<{ title: string; options?: NotificationOptions }> = []
  const requestPermission = vi.fn(async () => permission)
  class FakeNotification {
    static permission = permission
    static requestPermission = requestPermission
    title: string
    options?: NotificationOptions
    onclick: (() => void) | null = null
    close = vi.fn()
    constructor(title: string, options?: NotificationOptions) {
      this.title = title
      this.options = options
      instances.push({ title, options })
    }
  }
  vi.stubGlobal('Notification', FakeNotification)
  return { instances, requestPermission, FakeNotification }
}

function removeNotification() {
  vi.stubGlobal('Notification', undefined)
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
}

beforeEach(() => {
  localStorage.clear()
  setHidden(true)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isSupported / getPermission', () => {
  it('reports unsupported when Notification API is missing', () => {
    removeNotification()
    expect(isSupported()).toBe(false)
    expect(getPermission()).toBe('unsupported')
  })

  it('reports the browser permission when supported', () => {
    stubNotification('default')
    expect(isSupported()).toBe(true)
    expect(getPermission()).toBe('default')
  })
})

describe('preference storage', () => {
  it('defaults to disabled', () => {
    stubNotification('granted')
    expect(isDesktopEnabled()).toBe(false)
  })

  it('persists the enabled preference in localStorage', () => {
    stubNotification('granted')
    setDesktopEnabled(true)
    expect(isDesktopEnabled()).toBe(true)
    expect(localStorage.getItem(DESKTOP_PREF_KEY)).toBe('true')
    setDesktopEnabled(false)
    expect(isDesktopEnabled()).toBe(false)
  })
})

describe('enableDesktopNotifications', () => {
  it('returns unsupported and stays disabled when API is missing', async () => {
    removeNotification()
    const result = await enableDesktopNotifications()
    expect(result).toBe('unsupported')
    expect(isDesktopEnabled()).toBe(false)
  })

  it('requests permission and enables when granted', async () => {
    const { requestPermission, FakeNotification } = stubNotification('default')
    requestPermission.mockImplementationOnce(async () => {
      FakeNotification.permission = 'granted'
      return 'granted'
    })
    const result = await enableDesktopNotifications()
    expect(requestPermission).toHaveBeenCalledOnce()
    expect(result).toBe('granted')
    expect(isDesktopEnabled()).toBe(true)
  })

  it('stays disabled when permission is denied', async () => {
    const { requestPermission, FakeNotification } = stubNotification('default')
    requestPermission.mockImplementationOnce(async () => {
      FakeNotification.permission = 'denied'
      return 'denied'
    })
    const result = await enableDesktopNotifications()
    expect(result).toBe('denied')
    expect(isDesktopEnabled()).toBe(false)
  })

  it('does not re-request permission when already granted', async () => {
    const { requestPermission } = stubNotification('granted')
    const result = await enableDesktopNotifications()
    expect(requestPermission).not.toHaveBeenCalled()
    expect(result).toBe('granted')
    expect(isDesktopEnabled()).toBe(true)
  })
})

describe('notify', () => {
  it('shows a notification when enabled, granted, and tab hidden', () => {
    const { instances } = stubNotification('granted')
    setDesktopEnabled(true)
    const shown = notify('Question asked', { body: 'Card #5' })
    expect(shown).toBe(true)
    expect(instances).toHaveLength(1)
    expect(instances[0].title).toBe('Question asked')
    expect(instances[0].options?.body).toBe('Card #5')
  })

  it('does nothing when the preference is disabled', () => {
    const { instances } = stubNotification('granted')
    expect(notify('Question asked', { body: 'x' })).toBe(false)
    expect(instances).toHaveLength(0)
  })

  it('does nothing when permission is denied', () => {
    const { instances } = stubNotification('denied')
    setDesktopEnabled(true)
    expect(notify('Question asked', { body: 'x' })).toBe(false)
    expect(instances).toHaveLength(0)
  })

  it('does nothing when permission was never granted', () => {
    const { instances } = stubNotification('default')
    setDesktopEnabled(true)
    expect(notify('Question asked', { body: 'x' })).toBe(false)
    expect(instances).toHaveLength(0)
  })

  it('does nothing when the API is unsupported', () => {
    removeNotification()
    setDesktopEnabled(true)
    expect(notify('Question asked', { body: 'x' })).toBe(false)
  })

  it('does nothing when the tab is visible', () => {
    const { instances } = stubNotification('granted')
    setDesktopEnabled(true)
    setHidden(false)
    expect(notify('Question asked', { body: 'x' })).toBe(false)
    expect(instances).toHaveLength(0)
  })
})

describe('describeEvent', () => {
  it('maps QuestionAsked to a notification', () => {
    const result = describeEvent({
      type: 'QuestionAsked',
      timestamp: 't',
      payload: { boardId: 1, cardId: 5, question: { question: 'Which DB?' } },
    })
    expect(result).toEqual({
      title: 'Agent question',
      body: 'Which DB?',
      cardId: 5,
      boardId: 1,
    })
  })

  it('maps ReviewRequested to a notification', () => {
    const result = describeEvent({
      type: 'ReviewRequested',
      timestamp: 't',
      payload: { boardId: 1, cardId: 7, question: { question: 'Approve?' } },
    })
    expect(result).toEqual({
      title: 'Review requested',
      body: 'Approve?',
      cardId: 7,
      boardId: 1,
    })
  })

  it('maps CardBlocked to a notification', () => {
    const result = describeEvent({
      type: 'CardBlocked',
      timestamp: 't',
      payload: { boardId: 2, cardId: 9, toColumnId: 4, reason: 'Waiting on creds' },
    })
    expect(result).toEqual({
      title: 'Card blocked',
      body: 'Waiting on creds',
      cardId: 9,
      boardId: 2,
    })
  })

  it('maps CardCompleted to a notification', () => {
    const result = describeEvent({
      type: 'CardCompleted',
      timestamp: 't',
      payload: { boardId: 2, cardId: 9, toColumnId: 5 },
    })
    expect(result).toEqual({
      title: 'Card done',
      body: 'A card was moved to Done',
      cardId: 9,
      boardId: 2,
    })
  })

  it('returns null for other event types', () => {
    expect(
      describeEvent({ type: 'CardMoved', timestamp: 't', payload: { boardId: 1, cardId: 3 } })
    ).toBeNull()
  })
})
