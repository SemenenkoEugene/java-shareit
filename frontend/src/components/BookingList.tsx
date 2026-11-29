import {useEffect, useState} from 'react'
import {getBookings} from '../api/bookingApi'
import type {BookingMode, BookingQueryState, BookingResponse, BookingStatus} from '../types/Booking'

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
type Props = {userId: number | null, active: boolean, refresh: number}

export default function BookingList({userId, active, refresh}: Props) {
    const [query, setQuery] = useState<Query>({mode: 'own', state: 'ALL', from: 0, revision: 0})
    const [seenRefresh, setSeenRefresh] = useState(refresh)
    if (seenRefresh !== refresh) {
        setSeenRefresh(refresh)
        setQuery({...query, from: 0, revision: query.revision + 1})
    }
    function change(next: Partial<Query>) {
        setQuery({...query, ...next, revision: query.revision + 1})
    }
    return (
        <section className="booking-list" hidden={!active} aria-labelledby="booking-list-title">
            <h2 id="booking-list-title">Бронирования</h2>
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
            {userId === null ? <p role="status">Выберите пользователя для просмотра бронирований</p>
                : active && <BookingResults key={`${userId}:${query.revision}`} userId={userId} query={query} onChange={change} />}
        </section>
    )
}

function BookingResults({userId, query, onChange}: {
    userId: number, query: Query, onChange: (next: Partial<Query>) => void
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
            try {
                const data = await getBookings(userId, mode, state, from, SIZE, controller.signal)
                if (isCurrent()) setRows(data)
            } catch (caught) {
                if (isCurrent()) setError(caught instanceof Error ? caught.message : 'Ошибка загрузки бронирований')
            } finally {
                if (isCurrent()) setLoading(false)
            }
        }
        void load()
        return () => {
            current = false
            controller.abort()
        }
    }, [userId, mode, state, from])

    // Each query revision mounts a fresh result, so previous identities cannot render here.
    return <>
        <p>{mode === 'own' ? 'Бронирующий' : 'Владелец вещей'}: пользователь #{userId}</p>
        <div aria-busy={loading} aria-label="Результаты бронирований">
            {loading && <p role="status">Загрузка бронирований...</p>}
            {error && <div role="alert"><p>{error}</p>
                <button type="button" onClick={() => onChange({})}>Повторить загрузку</button></div>}
            {!loading && !error && <>
                <p role="status">{rows.length ? `На странице: ${rows.length}`
                    : from > 0 ? 'На этой странице бронирований нет'
                        : `Бронирования по фильтру «${FILTERS[state]}» не найдены`}</p>
                <ul className="booking-rows">
                    {rows.map((booking, index) => <li key={index}>
                        <h3>{booking.item?.name?.trim() || (booking.item?.id != null ? `Вещь #${booking.item.id}` : 'Вещь не указана')}</h3>
                        {booking.id != null && <p>Номер бронирования: {booking.id}</p>}
                        <dl>
                            <dt>Начало</dt><dd>{displayDate(booking.start)}</dd>
                            <dt>Окончание</dt><dd>{displayDate(booking.end)}</dd>
                            <dt>Статус</dt><dd>{booking.status ? STATUSES[booking.status] : 'Не указан'}</dd>
                            <dt>Бронирующий</dt><dd>{booking.booker?.id != null ? `Пользователь #${booking.booker.id}` : 'Не указан'}</dd>
                        </dl>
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
