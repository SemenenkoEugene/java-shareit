import type {BookingMode, BookingQueryState, BookingResponse, BookingStatus, CreateBookingRequest} from '../types/Booking'

const INVALID_RESPONSE_MESSAGE = 'Некорректный ответ при создании бронирования'
const BOOKING_STATUSES: BookingStatus[] = ['WAITING', 'APPROVED', 'REJECTED', 'CANCELED']

export class BookingHttpError extends Error {
    readonly status: number

    constructor(status: number, operation = 'создать бронирование') {
        super(`Не удалось ${operation}: HTTP ${status}`)
        this.name = 'BookingHttpError'
        this.status = status
    }
}

export async function decideBooking(bookingId: number, approved: boolean, userId: number,
    signal?: AbortSignal): Promise<BookingResponse> {
    const response = await fetch(`/bookings/${bookingId}?approved=${approved}`, {
        method: 'PATCH', headers: {'X-Sharer-User-Id': String(userId)}, signal
    })
    if (response.status !== 200) throw new BookingHttpError(response.status, 'изменить статус бронирования')
    try {
        const booking = parseBookingResponse(await response.json())
        if ((booking.id != null && booking.id !== bookingId)
            || (booking.status != null && booking.status !== (approved ? 'APPROVED' : 'REJECTED'))) {
            throw new Error('Ответ не соответствует решению')
        }
        return booking
    } catch (cause) {
        throw new Error('Не удалось проверить ответ изменения статуса.', {cause})
    }
}

export async function getBookingById(bookingId: number, userId: number,
    signal?: AbortSignal): Promise<BookingResponse> {
    const response = await fetch(`/bookings/${bookingId}`, {
        method: 'GET', headers: {'X-Sharer-User-Id': String(userId)}, signal
    })
    if (response.status !== 200) throw new BookingHttpError(response.status, 'проверить статус бронирования')
    try {
        const booking = parseBookingResponse(await response.json())
        if (booking.id != null && booking.id !== bookingId) throw new Error('Другой bookingId')
        return booking
    } catch (cause) {
        throw new Error('Некорректный ответ при проверке статуса бронирования.', {cause})
    }
}

export async function getBookings(
    userId: number,
    mode: BookingMode,
    state: BookingQueryState,
    from: number,
    size: number,
    signal?: AbortSignal
): Promise<BookingResponse[]> {
    const query = new URLSearchParams({state, from: String(from), size: String(size)})
    const path = mode === 'owner' ? '/bookings/owner' : '/bookings'
    const response = await fetch(`${path}?${query}`, {
        method: 'GET',
        headers: {'X-Sharer-User-Id': String(userId)},
        signal
    })
    if (!response.ok) {
        const detail = response.status === 404 ? 'Пользователь не найден'
            : response.status === 400 ? 'Некорректные параметры запроса'
                : 'Не удалось загрузить бронирования'
        throw new Error(`${detail} (HTTP ${response.status}).`)
    }
    try {
        const data: unknown = await response.json()
        if (!Array.isArray(data)) throw new Error('Expected array')
        return data.map(parseBookingResponse)
    } catch (cause) {
        throw new Error('Некорректный ответ при загрузке бронирований.', {cause})
    }
}

export class BookingResponseError extends Error {
    constructor(options?: ErrorOptions) {
        super(INVALID_RESPONSE_MESSAGE, options)
        this.name = 'BookingResponseError'
    }
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNullableString(value: unknown): value is string | null {
    return typeof value === 'string' || value === null
}

function isNullableId(value: unknown): value is number | null {
    return value === null || Number.isSafeInteger(value)
}

function hasValidOptionalId(value: Record<string, unknown>): boolean {
    return !Object.hasOwn(value, 'id') || isNullableId(value.id)
}

function isNullableUser(value: unknown): boolean {
    return value === null || (isObject(value) && hasValidOptionalId(value))
}

function isNullableItem(value: unknown): boolean {
    return value === null || (isObject(value)
        && hasValidOptionalId(value)
        && (!Object.hasOwn(value, 'name') || isNullableString(value.name)))
}

function parseBookingResponse(value: unknown): BookingResponse {
    if (!isObject(value)
        || !hasValidOptionalId(value)
        || (Object.hasOwn(value, 'start') && !isNullableString(value.start))
        || (Object.hasOwn(value, 'end') && !isNullableString(value.end))
        || (Object.hasOwn(value, 'status')
            && value.status !== null
            && (typeof value.status !== 'string' || !BOOKING_STATUSES.includes(value.status as BookingStatus)))
        || (Object.hasOwn(value, 'booker') && !isNullableUser(value.booker))
        || (Object.hasOwn(value, 'item') && !isNullableItem(value.item))) {
        throw new BookingResponseError()
    }

    return value as BookingResponse
}

export async function createBooking(
    request: CreateBookingRequest,
    userId: number,
    signal?: AbortSignal
): Promise<BookingResponse> {
    const response = await fetch('/bookings', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Sharer-User-Id': String(userId)
        },
        body: JSON.stringify({
            start: request.start,
            end: request.end,
            itemId: request.itemId
        }),
        signal
    })

    if (!response.ok) {
        throw new BookingHttpError(response.status)
    }

    try {
        return parseBookingResponse(await response.json())
    } catch (error) {
        if (error instanceof BookingResponseError) {
            throw error
        }
        throw new BookingResponseError({cause: error})
    }
}
