import {type FormEvent, type KeyboardEvent, useEffect, useRef, useState} from 'react'
import {BookingHttpError, BookingResponseError, createBooking} from '../api/bookingApi'
import type {BookingResponse} from '../types/Booking'
import type {Item} from '../types/Item'

type BookingUiState = 'editing' | 'submitting' | 'success' | 'error'

interface BookingDialogProps {
    item: Item
    userId: number
    onClose: () => void
    onSubmittingChange: (submitting: boolean) => void
    onUnknownOutcome: (message: string) => void
    onSuccess: (userId: number) => void
}

const UNKNOWN_OUTCOME_MESSAGE = 'Не удалось подтвердить результат отправки. Бронирование могло быть создано; повторная отправка может создать дубль.'

function parseLocalDateTime(value: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
    if (!match) {
        return null
    }

    const [, year, month, day, hour, minute] = match.map(Number)
    const date = new Date(year, month - 1, day, hour, minute)
    if (date.getFullYear() !== year
        || date.getMonth() !== month - 1
        || date.getDate() !== day
        || date.getHours() !== hour
        || date.getMinutes() !== minute) {
        return null
    }
    return date.getTime()
}

function serializeLocalDateTime(value: string): string {
    return `${value}:00`
}

function httpErrorMessage(status: number): string {
    if (status === 400) {
        return 'Не удалось создать бронирование: проверьте даты и доступность вещи (HTTP 400).'
    }
    if (status === 404) {
        return 'Пользователь или вещь не найдены либо бронирование этой вещи недоступно (HTTP 404).'
    }
    return `Не удалось создать бронирование: HTTP ${status}.`
}

function BookingDialog({item, userId, onClose, onSubmittingChange, onUnknownOutcome, onSuccess}: BookingDialogProps) {
    const [start, setStart] = useState('')
    const [end, setEnd] = useState('')
    const [state, setState] = useState<BookingUiState>('editing')
    const [error, setError] = useState<string | null>(null)
    const [response, setResponse] = useState<BookingResponse | null>(null)
    const startRef = useRef<HTMLInputElement>(null)
    const dialogRef = useRef<HTMLDivElement>(null)
    const controllerRef = useRef<AbortController | null>(null)
    const requestCycle = useRef(0)
    const inFlight = useRef(false)

    useEffect(() => {
        startRef.current?.focus()
        return () => {
            requestCycle.current += 1
            controllerRef.current?.abort()
        }
    }, [])

    function validate(): string | null {
        const startTimestamp = parseLocalDateTime(start)
        const endTimestamp = parseLocalDateTime(end)
        if (startTimestamp === null || endTimestamp === null) {
            return 'Укажите дату и время начала и окончания.'
        }
        if (startTimestamp <= Date.now()) {
            return 'Начало должно быть позже текущего времени.'
        }
        if (endTimestamp <= startTimestamp) {
            return 'Окончание должно быть позже начала.'
        }
        return null
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (inFlight.current) {
            return
        }

        const validationError = validate()
        if (validationError) {
            setError(validationError)
            setState('editing')
            return
        }

        const cycle = ++requestCycle.current
        const controller = new AbortController()
        controllerRef.current = controller
        inFlight.current = true
        setState('submitting')
        setError(null)
        setResponse(null)
        onSubmittingChange(true)

        try {
            const booking = await createBooking({
                itemId: item.id,
                start: serializeLocalDateTime(start),
                end: serializeLocalDateTime(end)
            }, userId, controller.signal)

            if (cycle !== requestCycle.current || controller.signal.aborted) {
                return
            }
            setResponse(booking)
            setState('success')
            onSuccess(userId)
        } catch (caught) {
            if (cycle !== requestCycle.current || controller.signal.aborted) {
                return
            }

            if (caught instanceof BookingHttpError) {
                setError(httpErrorMessage(caught.status))
                if (caught.status >= 500) {
                    onUnknownOutcome(UNKNOWN_OUTCOME_MESSAGE)
                }
            } else if (caught instanceof BookingResponseError) {
                setError(`${caught.message}. ${UNKNOWN_OUTCOME_MESSAGE}`)
            } else {
                const detail = caught instanceof Error ? caught.message : 'Сетевая ошибка'
                setError(`${detail}. ${UNKNOWN_OUTCOME_MESSAGE}`)
            }
            setState('error')
        } finally {
            if (cycle === requestCycle.current) {
                inFlight.current = false
                controllerRef.current = null
                onSubmittingChange(false)
            }
        }
    }

    function closeDialog() {
        const wasSubmitting = inFlight.current
        requestCycle.current += 1
        controllerRef.current?.abort()
        controllerRef.current = null
        inFlight.current = false
        onSubmittingChange(false)
        if (wasSubmitting) {
            onUnknownOutcome(UNKNOWN_OUTCOME_MESSAGE)
        }
        onClose()
    }

    function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key === 'Escape') {
            event.preventDefault()
            closeDialog()
            return
        }
        if (event.key !== 'Tab') {
            return
        }

        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled)'
        )
        if (!focusable?.length) {
            return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
        }
    }

    const controlsDisabled = state === 'submitting' || state === 'success'

    return (
        <div className="booking-backdrop">
            <div
                className="booking-dialog"
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="booking-dialog-title"
                onKeyDown={handleKeyDown}
            >
                <h2 id="booking-dialog-title">Бронирование вещи</h2>
                <p><strong>{item.name}</strong></p>

                <form onSubmit={handleSubmit} noValidate>
                    <label htmlFor="booking-start">Начало бронирования</label>
                    <input
                        ref={startRef}
                        id="booking-start"
                        type="datetime-local"
                        step="60"
                        value={start}
                        required
                        disabled={controlsDisabled}
                        aria-describedby={error ? 'booking-message' : undefined}
                        aria-invalid={Boolean(error)}
                        onChange={event => {
                            setStart(event.target.value)
                            setError(null)
                            setState('editing')
                        }}
                    />

                    <label htmlFor="booking-end">Окончание бронирования</label>
                    <input
                        id="booking-end"
                        type="datetime-local"
                        step="60"
                        value={end}
                        required
                        disabled={controlsDisabled}
                        aria-describedby={error ? 'booking-message' : undefined}
                        aria-invalid={Boolean(error)}
                        onChange={event => {
                            setEnd(event.target.value)
                            setError(null)
                            setState('editing')
                        }}
                    />

                    {state === 'submitting' && (
                        <p id="booking-message" role="status">Отправка бронирования...</p>
                    )}
                    {error && (
                        <p id="booking-message" className="unavailable" role="alert">{error}</p>
                    )}
                    {state === 'success' && (
                        <div id="booking-message" className="booking-success" role="status">
                            <p>Бронирование создано и ожидает решения владельца.</p>
                            <p>Статус бронирования: {response?.status ?? 'WAITING'}</p>
                            {response?.id != null && <p>Номер бронирования: {response.id}</p>}
                        </div>
                    )}

                    <div className="booking-actions">
                        <button type="submit" disabled={controlsDisabled}>Подтвердить бронирование</button>
                        <button type="button" onClick={closeDialog}>
                            {state === 'success' ? 'Закрыть' : 'Отмена'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}

export default BookingDialog
