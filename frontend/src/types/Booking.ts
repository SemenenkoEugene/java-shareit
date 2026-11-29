export type BookingStatus = 'WAITING' | 'APPROVED' | 'REJECTED' | 'CANCELED'
export type BookingQueryState = 'ALL' | 'CURRENT' | 'PAST' | 'FUTURE' | 'WAITING' | 'REJECTED'
export type BookingMode = 'own' | 'owner'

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
