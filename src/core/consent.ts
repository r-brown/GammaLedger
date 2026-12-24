// src/core/consent.ts — what a stored AI Coach consent record allows.

import type { AICoachConsentRecord } from './schema.js'

export interface ConsentRequirement {
    /** 1 = portfolio chat; 2 = research data and typed decisions too. */
    minVersion?: 1 | 2
}

export function consentSatisfies(record: AICoachConsentRecord | null, requirement: ConsentRequirement = {}): boolean {
    return record !== null && (record.version ?? 1) >= (requirement.minVersion ?? 1)
}
