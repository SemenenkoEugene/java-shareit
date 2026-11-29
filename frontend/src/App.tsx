import {useCallback, useEffect, useRef, useState} from 'react'
import {searchItems} from './api/itemApi'
import {getUsers} from './api/userApi'
import BookingDialog from './components/BookingDialog'
import BookingList from './components/BookingList'
import ItemCard from './components/ItemCard'
import ItemManagement from './components/ItemManagement'
import UserSelector, {type UsersStatus} from './components/UserSelector'
import type {Item, ItemRecoveryRegistry, ItemWriteState} from './types/Item'
import type {User} from './types/User'
import type {BookingDecisionRegistry} from './types/Booking'
import './App.css'

function App() {
    const [view, setView] = useState<'search' | 'bookings' | 'items'>('search')
    const [bookingsRefresh, setBookingsRefresh] = useState(0)
    const [search, setSearch] = useState('')
    const [items, setItems] = useState<Item[]>([])
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [users, setUsers] = useState<User[]>([])
    const [usersStatus, setUsersStatus] = useState<UsersStatus>('loading')
    const [usersError, setUsersError] = useState<string | null>(null)
    const [selectedUserId, setSelectedUserId] = useState<number | null>(null)
    const [usersRequest, setUsersRequest] = useState(0)
    const [bookingItem, setBookingItem] = useState<Item | null>(null)
    const [bookingSubmitting, setBookingSubmitting] = useState(false)
    const [bookingNotice, setBookingNotice] = useState<string | null>(null)
    const searchCycle = useRef(0)
    const bookingOpener = useRef<HTMLButtonElement | null>(null)
    const [bookingDecisions] = useState<BookingDecisionRegistry>(() => new Map())
    const [itemRecovery] = useState<ItemRecoveryRegistry>(() => new Map())
    const dirtyCatalogUsers = useRef(new Set<number>())
    const pendingItemUsers = useRef(new Set<number>())
    const [searchRefresh, setSearchRefresh] = useState(0)
    const searchInput = useRef<HTMLInputElement>(null)

    useEffect(() => {
        const controller = new AbortController()
        let isCurrent = true

        getUsers(controller.signal)
            .then(data => {
                if (!isCurrent || controller.signal.aborted) {
                    return
                }
                setUsers(data)
                setUsersStatus(data.length === 0 ? 'empty' : 'ready')
            })
            .catch(err => {
                if (!isCurrent || controller.signal.aborted) {
                    return
                }
                setUsers([])
                setSelectedUserId(null)
                setUsersStatus('error')
                setUsersError(err instanceof Error
                    ? err.message
                    : 'Ошибка загрузки пользователей'
                )
            })

        return () => {
            isCurrent = false
            controller.abort()
        }
    }, [usersRequest])

    useEffect(() => {
        const query = search.trim()
        const controller = new AbortController()
        const cycle = ++searchCycle.current

        if (!query || selectedUserId === null) {
            return () => {
                controller.abort()
            }
        }

        const timeoutId = window.setTimeout(async () => {
            try {
                const data = await searchItems(query, selectedUserId, controller.signal)

                if (cycle === searchCycle.current && !controller.signal.aborted) {
                    setItems(data)
                }
            } catch (err) {
                if (cycle === searchCycle.current && !controller.signal.aborted) {
                    setError(err instanceof Error
                        ? err.message
                        : 'Неизвестная ошибка'
                    )
                }
            } finally {
                if (cycle === searchCycle.current && !controller.signal.aborted) {
                    setLoading(false)
                }
            }
        }, 400)

        return () => {
            window.clearTimeout(timeoutId)
            controller.abort()
        }
    }, [search, selectedUserId, searchRefresh])

    const handleItemWriteState = useCallback((userId: number, state: ItemWriteState) => {
        if (state === 'pending') pendingItemUsers.current.add(userId)
        else pendingItemUsers.current.delete(userId)
        if (state === 'changed') dirtyCatalogUsers.current.add(userId)
    }, [])

    function changeView(next: typeof view) {
        if (next === 'search' && view !== 'search' && selectedUserId !== null
            && (pendingItemUsers.current.has(selectedUserId) || dirtyCatalogUsers.current.has(selectedUserId))) {
            // Clear before exposing the catalog, including a write whose wait is aborted on exit.
            searchCycle.current += 1
            dirtyCatalogUsers.current.delete(selectedUserId)
            setItems([])
            setError(null)
            setLoading(search.trim().length > 0)
            setSearchRefresh(value => value + 1)
        }
        setView(next)
    }

    function handleSearchChange(value: string) {
        setSearch(value)
        setItems([])
        setError(null)
        setLoading(selectedUserId !== null && value.trim().length > 0)
    }

    function handleUserSelect(userId: number) {
        if (bookingSubmitting) {
            setBookingNotice('Ожидание ответа отменено из-за смены пользователя. Бронирование могло быть создано; повторная отправка может создать дубль.')
        }
        setBookingItem(null)
        setBookingSubmitting(false)
        bookingOpener.current = null
        setSelectedUserId(userId)
        setItems([])
        setError(null)
        setLoading(search.trim().length > 0)
    }

    function retryUsers() {
        if (bookingSubmitting) {
            setBookingNotice('Ожидание ответа отменено. Бронирование могло быть создано; повторная отправка может создать дубль.')
        }
        setBookingItem(null)
        setBookingSubmitting(false)
        bookingOpener.current = null
        setUsers([])
        setSelectedUserId(null)
        setItems([])
        setError(null)
        setLoading(false)
        setUsersError(null)
        setUsersStatus('loading')
        setUsersRequest(value => value + 1)
    }

    function openBooking(item: Item, trigger: HTMLButtonElement) {
        if (selectedUserId === null || !item.available || bookingSubmitting) {
            return
        }
        bookingOpener.current = trigger
        setBookingNotice(null)
        setBookingItem(item)
    }

    function closeBooking() {
        setBookingItem(null)
        setBookingSubmitting(false)
        const target = bookingOpener.current?.isConnected
            ? bookingOpener.current
            : searchInput.current
        bookingOpener.current = null
        queueMicrotask(() => target?.focus())
    }

    return (
        <main className="app">
            <header className="header">
                <h1>ShareIt</h1>
            </header>

            <section className="user-selection" aria-label="Выбор пользователя">
                <UserSelector
                    users={users}
                    status={usersStatus}
                    error={usersError}
                    selectedUserId={selectedUserId}
                    onSelect={handleUserSelect}
                    onRetry={retryUsers}
                />
            </section>

            <nav className="view-controls" aria-label="Раздел приложения">
                <button type="button" aria-pressed={view === 'search'} onClick={() => changeView('search')}>Поиск вещей</button>
                <button type="button" aria-pressed={view === 'bookings'} onClick={() => changeView('bookings')}>Бронирования</button>
                <button type="button" aria-pressed={view === 'items'} onClick={() => changeView('items')}>Мои вещи</button>
            </nav>

            <section className="catalog" hidden={view !== 'search'}>
                <h2>Каталог вещей</h2>

                <input
                    ref={searchInput}
                    className="search-input"
                    type="search"
                    placeholder="Поиск вещей..."
                    value={search}
                    disabled={usersStatus !== 'ready' || selectedUserId === null}
                    onChange={event =>
                        handleSearchChange(event.target.value)
                    }
                />

                {loading && <p>Загрузка вещей...</p>}

                {error && (
                    <p className="unavailable">{error}</p>
                )}

                {selectedUserId !== null && !loading && !error && (
                    <>
                        <div className="items-grid">
                            {items.map(item => (
                                <ItemCard
                                    key={item.id}
                                    item={item}
                                    bookingDisabled={selectedUserId === null || bookingSubmitting}
                                    onBook={openBooking}
                                />
                            ))}
                        </div>

                        {search.trim() && items.length === 0 && (
                            <p>По вашему запросу ничего не найдено</p>
                        )}

                        {!search.trim() && (
                            <p>Введите название вещи для поиска</p>
                        )}
                    </>
                )}
            </section>

            <BookingList key={`bookings:${selectedUserId ?? 'none'}`} userId={selectedUserId}
                active={view === 'bookings'} refresh={bookingsRefresh} registry={bookingDecisions} />

            {view === 'items' && <ItemManagement key={`items:${selectedUserId ?? 'none'}`}
                userId={usersStatus === 'ready' ? selectedUserId : null}
                registry={itemRecovery} onWriteState={handleItemWriteState} />}

            {bookingNotice && (
                <p className="booking-notice" role="alert">
                    {bookingNotice}
                </p>
            )}

            {bookingItem && selectedUserId !== null && (
                <BookingDialog
                    key={`${selectedUserId}:${bookingItem.id}`}
                    item={bookingItem}
                    userId={selectedUserId}
                    onClose={closeBooking}
                    onSubmittingChange={setBookingSubmitting}
                    onUnknownOutcome={setBookingNotice}
                    onSuccess={userId => {
                        if (userId === selectedUserId) setBookingsRefresh(value => value + 1)
                    }}
                />
            )}
        </main>
    )
}

export default App
