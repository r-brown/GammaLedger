import type { ISOTimestamp } from './common'

/**
 * Consent / disclaimer banner state.
 */
export interface AICoachConsentState {
  banner: HTMLElement | null
  consentedAt: ISOTimestamp | null
}

/**
 * Sidebar collapse state.
 */
export interface SidebarState {
  collapsed: boolean
  mediaQuery: MediaQueryList | null
}
