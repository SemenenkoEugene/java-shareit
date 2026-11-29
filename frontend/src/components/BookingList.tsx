import {useEffect, useRef, useState} from 'react'
import {BookingHttpError, decideBooking, getBookingById, getBookings} from '../api/bookingApi'
import type {BookingDecision, BookingDecisionRegistry, BookingMode, BookingQueryState, BookingResponse, BookingStatus} from '../types/Booking'

const SIZE = 20
const FILTERS: Record<BookingQueryState, string> = {
    ALL: 'Все', CURRENT: 'Текущие', PAST: 'Завершившиеся по времени',
    FUTURE: 'Будущие', WAITING: 'Ожидают решения', REJECTED: 'Отклонённые'
}
const STATUSES: Record<BookingStatus, string> = {
    WAITING: 'Ожидает решения', APPROVED: 'Одобрено', REJECTED: 'Отклонено', CANCELED: 'Отменено'
}

// Format wall-clock components directly: Date parsing would introduce a timezone.
function displayDate(value?: string | null): string {
    const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/)
    if (!match) return 'Не указано'
    const [, year, month, day, hour, minute, second = '00'] = match
    const [y, m, d, h, min, s] = [year, month, day, hour, minute, second].map(Number)
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if (m < 1 || m > 12 || d < 1 || d > days[m - 1] || h > 23 || min > 59 || s > 59) return 'Не указано'
    return `${day}.${month}.${year} ${hour}:${minute}:${second}`
}

type Query = {mode: BookingMode, state: BookingQueryState, from: number, revision: number}
type Props = {userId: number | null, active: boolean, refresh: number, registry?: BookingDecisionRegistry}
const UNKNOWN = 'Не удалось подтвердить результат. Статус мог измениться на сервере; проверьте состояние.'
function decisionError(status: number): string {
    if (status === 400) return 'Бронирование уже могло быть обработано или запрос некорректен (HTTP 400).'
    if (status === 404) return 'Бронирование или пользователь не найдены либо решение недоступно (HTTP 404).'
    return `Не удалось изменить статус (HTTP ${status}).`
}

export default function BookingList({userId, active, refresh, registry}: Props) {
    const [localRegistry] = useState<BookingDecisionRegistry>(() => new Map())
    const recovery = registry ?? localRegistry
    const [operations, setOperations] = useState(() => new Map(userId === null ? [] : recovery.get(userId)))
    const operationsRef = useRef(operations)
    const requests = useRef(new Map<number, AbortController>())
    const mounted = useRef(false)
    const heading = useRef<HTMLHeadingElement>(null)
    const restoreFocus = useRef(false)
    const [query, setQuery] = useState<Query>({mode: 'own', state: 'ALL', from: 0, revision: 0})
    const presentation = useRef({active, context: 'own:ALL:0'})
    const [seenRefresh, setSeenRefresh] = useState(refresh)
    if (seenRefresh !== refresh) {
        setSeenRefresh(refresh)
        setQuery({...query, from: 0, revision: query.revision + 1})
    }
    function change(next: Partial<Query>) {
        setQuery(previous => ({...previous, ...next, revision: previous.revision + 1}))
    }
    function update(id: number, operation: BookingDecision) {
        const next = new Map(operationsRef.current).set(id, operation)
        operationsRef.current = next
        if (userId !== null) recovery.set(userId, next)
        setOperations(next)
    }
    function refreshList() {
        if (document.activeElement?.closest('.booking-rows li')) restoreFocus.current = true
        change({})
    }
    function loaded(savedAtStart: Map<number, BookingDecision> | null) {
        if (savedAtStart) for (const [id, operation] of savedAtStart) {
            if (operation.phase === 'saved' && operationsRef.current.get(id) === operation) {
                update(id, {...operation, phase: 'settled'})
            }
        }
        if (restoreFocus.current) {
            restoreFocus.current = false
            queueMicrotask(() => {
                if (mounted.current && document.activeElement === document.body) heading.current?.focus()
            })
        }
    }
    async function reconcile(id: number) {
        const operation = operationsRef.current.get(id)
        if (!mounted.current || userId === null || !operation || operation.checking || requests.current.has(id)
            || !presentation.current.active || !presentation.current.context.startsWith('owner:')) return
        const controller = new AbortController()
        requests.current.set(id, controller)
        const current = () => mounted.current && !controller.signal.aborted && requests.current.get(id) === controller
        update(id, {...operation, checking: true})
        try {
            const booking = await getBookingById(id, userId, controller.signal)
            if (!current()) return
            const terminal = booking.status != null && booking.status !== 'WAITING'
            const retryable = operation.phase === 'rejected' && booking.status === 'WAITING'
            update(id, {...operation, checking: false,
                phase: terminal ? 'settled' : retryable ? 'retryable' : operation.phase === 'saved' ? 'saved' : 'unknown',
                resolution: terminal ? `Актуальный статус: ${STATUSES[booking.status!]}.`
                    : retryable ? 'Сейчас WAITING; доступно новое явное решение.'
                        : booking.status === 'WAITING' ? 'Сейчас WAITING; прежний запрос ещё мог выполняться.' : 'Статус не указан.'})
        } catch (caught) {
            if (!current()) return
            const missing = caught instanceof BookingHttpError && caught.status === 404
            update(id, {...operation, checking: false, phase: missing ? 'settled' : operation.phase,
                resolution: missing ? 'Бронирование отсутствует или недоступно (HTTP 404).'
                    : 'Не удалось проверить состояние; можно повторить GET.'})
        } finally {
            if (current()) {
                requests.current.delete(id)
                refreshList()
            }
        }
    }
    async function decide(booking: BookingResponse, approved: boolean) {
        const id = booking.id
        if (!mounted.current || !active || userId === null || query.mode !== 'owner'
            || booking.status !== 'WAITING' || id == null || !Number.isSafeInteger(id)
            || !presentation.current.active || presentation.current.context !== `${query.mode}:${query.state}:${query.from}`) return
        const previous = operationsRef.current.get(id)
        if (previous && previous.phase !== 'retryable') return
        const controller = new AbortController()
        requests.current.set(id, controller)
        const operation: BookingDecision = {phase: 'submitting', approved, checking: false, error: false,
            context: `${query.mode}:${query.state}:${query.from}`, message: approved ? 'Подтверждение…' : 'Отклонение…'}
        update(id, operation) // Ref guard is set before the next React render.
        const current = () => mounted.current && !controller.signal.aborted && requests.current.get(id) === controller
        let needsCheck = false
        try {
            await decideBooking(id, approved, userId, controller.signal)
            if (!current()) return
            update(id, {...operation, phase: 'saved', message: `Бронирование #${id} ${approved ? 'подтверждено' : 'отклонено'}.`})
            refreshList()
        } catch (caught) {
            if (!current()) return
            const definite = caught instanceof BookingHttpError && [400, 404].includes(caught.status)
            update(id, {...operation, phase: definite ? 'rejected' : 'unknown', error: true,
                message: caught instanceof BookingHttpError ? `${decisionError(caught.status)}${definite ? '' : ` ${UNKNOWN}`}` : UNKNOWN})
            needsCheck = true
        } finally {
            if (current()) requests.current.delete(id)
        }
        if (needsCheck && mounted.current && !controller.signal.aborted) await reconcile(id)
    }
    useEffect(() => {
        mounted.current = true
        const liveRequests = requests.current
        return () => {
            mounted.current = false
            for (const controller of liveRequests.values()) controller.abort()
            liveRequests.clear()
            if (userId !== null) {
                recovery.set(userId, new Map([...operationsRef.current].map(([id, operation]) => [id,
                    operation.phase === 'submitting'
                        ? {...operation, phase: 'unknown', checking: false, error: true, message: UNKNOWN}
                        : {...operation, checking: false}])))
            }
        }
        // This keyed component owns one user's request lifetime; filter changes do not cancel PATCH.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    useEffect(() => {
        presentation.current = {active, context: `${query.mode}:${query.state}:${query.from}`}
        // One check when returning to a context, not when a check or list refresh finishes.
        void Promise.resolve().then(() => {
            if (mounted.current && active) for (const [id, operation] of operationsRef.current) {
                if (['unknown', 'rejected'].includes(operation.phase)) void reconcile(id)
            }
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, query.mode, query.state, query.from])
    return (
        <section className="booking-list" hidden={!active} aria-labelledby="booking-list-title">
            <h2 id="booking-list-title" tabIndex={-1} ref={heading}>Бронирования</h2>
            <div className="booking-list-controls">
                <label htmlFor="booking-mode">Раздел бронирований</label>
                <select id="booking-mode" disabled={userId === null} value={query.mode}
                    onChange={event => change({mode: event.target.value as BookingMode, state: 'ALL', from: 0})}>
                    <option value="own">Мои бронирования</option>
                    <option value="owner">Заявки на мои вещи</option>
                </select>
                <label htmlFor="booking-filter">Фильтр бронирований</label>
                <select id="booking-filter" disabled={userId === null} value={query.state}
                    onChange={event => change({state: event.target.value as BookingQueryState, from: 0})}>
                    {Object.entries(FILTERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
            </div>
            {active && query.mode === 'owner' && [...operations].map(([id, operation]) =>
                (operation.context === `${query.mode}:${query.state}:${query.from}` || operation.phase === 'unknown') && <div key={id} id={`decision-${id}`}
                    className="booking-decision" aria-busy={operation.phase === 'submitting' || operation.checking}>
                    <p role={operation.error ? 'alert' : 'status'}>#{id}: {operation.message} {operation.resolution}</p>
                    {['unknown', 'rejected'].includes(operation.phase) && <button type="button"
                        disabled={operation.checking} onClick={() => void reconcile(id)}>
                        {operation.checking ? 'Проверка состояния…' : `Проверить состояние #${id}`}</button>}
                </div>)}
            {userId === null ? <p role="status">Выберите пользователя для просмотра бронирований</p>
                : active && <BookingResults key={`${userId}:${query.revision}`} userId={userId} query={query} onChange={change}
                    operations={operations} onDecide={decide} onLoaded={loaded} />}
        </section>
    )
}

function BookingResults({userId, query, onChange, operations, onDecide, onLoaded}: {
    userId: number, query: Query, onChange: (next: Partial<Query>) => void
    operations: Map<number, BookingDecision>, onDecide: (booking: BookingResponse, approved: boolean) => void,
    onLoaded: (savedAtStart: Map<number, BookingDecision> | null) => void
}) {
    const [rows, setRows] = useState<BookingResponse[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const {mode, state, from} = query
    useEffect(() => {
        const controller = new AbortController()
        let current = true
        const isCurrent = () => current && !controller.signal.aborted
        async function load() {
            let succeeded = false
            try {
                const data = await getBookings(userId, mode, state, from, SIZE, controller.signal)
                if (isCurrent()) { setRows(data); succeeded = true }
            } catch (caught) {
                if (isCurrent()) setError(caught instanceof Error ? caught.message : 'Ошибка загрузки бронирований')
            } finally {
                if (isCurrent()) { setLoading(false); onLoaded(succeeded ? operations : null) }
            }
        }
        void load()
        return () => {
            current = false
            controller.abort()
        }
        // Parent callbacks do not change this keyed GET's identity.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, mode, state, from])

    // Each query revision mounts a fresh result, so previous identities cannot render here.
    return <>
        <p>{mode === 'own' ? 'Бронирующий' : 'Владелец вещей'}: пользователь #{userId}</p>
        <div aria-busy={loading} aria-label="Результаты бронирований">
            {loading && <p role="status">Загрузка бронирований...</p>}
            {error && <div role="alert"><p>{error}</p>
                {[...operations.values()].some(operation => operation.phase === 'saved'
                    && operation.context === `${mode}:${state}:${from}`)
                    && <p>Решение сохранено, список не удалось обновить.</p>}
                <button type="button" onClick={() => onChange({})}>Повторить загрузку</button></div>}
            {!loading && !error && <>
                <p role="status">{rows.length ? `На странице: ${rows.length}`
                    : from > 0 ? 'На этой странице бронирований нет'
                        : `Бронирования по фильтру «${FILTERS[state]}» не найдены`}</p>
                <ul className="booking-rows">
                    {rows.map((booking, index) => <li key={index}
                        aria-busy={booking.id != null && operations.get(booking.id)?.phase === 'submitting'}>
                        <h3>{booking.item?.name?.trim() || (booking.item?.id != null ? `Вещь #${booking.item.id}` : 'Вещь не указана')}</h3>
                        {booking.id != null && <p>Номер бронирования: {booking.id}</p>}
                        <dl>
                            <dt>Начало</dt><dd>{displayDate(booking.start)}</dd>
                            <dt>Окончание</dt><dd>{displayDate(booking.end)}</dd>
                            <dt>Статус</dt><dd>{booking.status ? STATUSES[booking.status] : 'Не указан'}</dd>
                            <dt>Бронирующий</dt><dd>{booking.booker?.id != null ? `Пользователь #${booking.booker.id}` : 'Не указан'}</dd>
                        </dl>
                        {mode === 'owner' && booking.status === 'WAITING' && booking.id != null
                            && Number.isSafeInteger(booking.id) && <div className="booking-actions" role="group"
                                aria-label={`Решение по бронированию #${booking.id}`}
                                aria-describedby={operations.get(booking.id)?.context === `${mode}:${state}:${from}`
                                    || operations.get(booking.id)?.phase === 'unknown' ? `decision-${booking.id}` : undefined}>
                                <button type="button" aria-label={`Подтвердить бронирование #${booking.id}`}
                                    disabled={operations.has(booking.id) && operations.get(booking.id)?.phase !== 'retryable'}
                                    onClick={() => onDecide(booking, true)}>Подтвердить</button>
                                <button type="button" aria-label={`Отклонить бронирование #${booking.id}`}
                                    disabled={operations.has(booking.id) && operations.get(booking.id)?.phase !== 'retryable'}
                                    onClick={() => onDecide(booking, false)}>Отклонить</button>
                            </div>}
                    </li>)}
                </ul>
            </>}
        </div>
        <div className="booking-list-controls">
            <button type="button" disabled={loading || from === 0} onClick={() => onChange({from: Math.max(0, from - SIZE)})}>Назад</button>
            <button type="button" disabled={loading || !!error || rows.length !== SIZE || from > 2147483647 - SIZE}
                onClick={() => onChange({from: from + SIZE})}>Далее</button>
            <button type="button" disabled={loading} onClick={() => onChange({from: 0})}>Обновить</button>
        </div>
    </>
}
