export type BookingStatus = 'WAITING' | 'APPROVED' | 'REJECTED' | 'CANCELED'
export type BookingQueryState = 'ALL' | 'CURRENT' | 'PAST' | 'FUTURE' | 'WAITING' | 'REJECTED'
export type BookingMode = 'own' | 'owner'

export type BookingDecision = {
    phase: 'submitting' | 'saved' | 'unknown' | 'rejected' | 'settled' | 'retryable'
    approved: boolean
    message: string
    resolution?: string
    error: boolean
    checking: boolean
    context: string
}

// App owns only session recovery metadata; each keyed BookingList owns its live requests.
export type BookingDecisionRegistry = Map<number, Map<number, BookingDecision>>

export interface CreateBookingRequest {
    start: string
    end: string
    itemId: number
}

export interface BookingResponse {
    id?: number | null
    start?: string | null
    end?: string | null
    status?: BookingStatus | null
    booker?: {id?: number | null} | null
    item?: {id?: number | null, name?: string | null} | null
}
