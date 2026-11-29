import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import App from './App'
import type {Item} from './types/Item'
import type {User} from './types/User'

const USERS: User[] = [
    {id: 42, name: 'Борис', email: 'boris@example.com'},
    {id: 7, name: 'Анна', email: 'anna@example.com'}
]

const FIRST_ITEM: Item = {
    id: 1,
    name: 'Дрель Bosch',
    description: 'Аккумуляторная дрель',
    available: true
}

const SECOND_ITEM: Item = {
    id: 2,
    name: 'Перфоратор Makita',
    description: 'Для бетонных стен',
    available: false
}

type Deferred<T> = {
    promise: Promise<T>
    resolve: (value: T) => void
    reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((promiseResolve, promiseReject) => {
        resolve = promiseResolve
        reject = promiseReject
    })
    return {promise, resolve, reject}
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {'Content-Type': 'application/json'}
    })
}

async function flushPromises(): Promise<void> {
    await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })
}

async function renderWithUsers(users: User[] = USERS): Promise<void> {
    fetchMock.mockImplementation(input =>
        input === '/users' ? Promise.resolve(jsonResponse(users)) : Promise.resolve(jsonResponse([]))
    )
    render(<App />)
    await flushPromises()
}

function selectUser(userId = 42): void {
    fireEvent.change(screen.getByRole('combobox'), {target: {value: String(userId)}})
}

function changeSearch(value: string): void {
    fireEvent.change(screen.getByRole('searchbox'), {target: {value}})
}

async function advanceDebounce(): Promise<void> {
    await act(async () => {
        vi.advanceTimersByTime(400)
        await Promise.resolve()
        await Promise.resolve()
    })
}

async function renderBookingCatalog(
    bookingResponse: Promise<Response> = Promise.resolve(jsonResponse({
        id: 9,
        start: '2099-01-02T10:15:00',
        end: '2099-01-02T11:45:00',
        status: 'WAITING',
        booker: {id: 42},
        item: {id: FIRST_ITEM.id, name: FIRST_ITEM.name}
    })),
    items: Item[] = [FIRST_ITEM]
): Promise<void> {
    fetchMock.mockImplementation(input => {
        const url = String(input)
        if (url === '/users') {
            return Promise.resolve(jsonResponse(USERS))
        }
        if (url.startsWith('/items/search')) {
            return Promise.resolve(jsonResponse(items))
        }
        if (url === '/bookings') {
            return bookingResponse
        }
        return Promise.reject(new Error(`Неожиданный URL: ${url}`))
    })

    render(<App />)
    await flushPromises()
    selectUser()
    changeSearch('дрель')
    await advanceDebounce()
}

function openBookingDialog(itemName = FIRST_ITEM.name): HTMLElement {
    const card = screen.getByRole('heading', {name: itemName}).closest('article')
    if (!card) {
        throw new Error('ItemCard не найдена')
    }
    fireEvent.click(within(card).getByRole('button', {name: 'Забронировать'}))
    return screen.getByRole('dialog')
}

function fillBookingDates(
    start = '2099-01-02T10:15',
    end = '2099-01-02T11:45'
): void {
    fireEvent.change(screen.getByLabelText('Начало бронирования'), {target: {value: start}})
    fireEvent.change(screen.getByLabelText('Окончание бронирования'), {target: {value: end}})
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

describe('dev-only выбор пользователя и поиск вещей', () => {
    it('ошибка POST не сбрасывает страницу списка и не повторяет POST', async () => {
        await renderBookingCatalog(Promise.resolve(jsonResponse({}, 400)))
        fetchMock.mockImplementation(input => {
            const url = String(input)
            if (url.startsWith('/bookings?')) return Promise.resolve(jsonResponse(Array.from({length: 20}, () => ({}))))
            if (url === '/bookings') return Promise.resolve(jsonResponse({}, 400))
            return Promise.resolve(jsonResponse([FIRST_ITEM]))
        })
        fireEvent.click(screen.getByRole('button', {name: 'Бронирования'}))
        await flushPromises()
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flushPromises()
        fireEvent.click(screen.getByRole('button', {name: 'Поиск вещей'}))
        const dialog = openBookingDialog()
        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        await flushPromises()
        expect(within(dialog).getByRole('alert')).toHaveTextContent('HTTP 400')
        fireEvent.click(within(dialog).getByRole('button', {name: 'Отмена'}))
        fireEvent.click(screen.getByRole('button', {name: 'Бронирования'}))
        await flushPromises()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('from=20')
        expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    })

    it('переключает поиск и бронирования; после POST success обновляет с from=0, сохраняя фильтр', async () => {
        await renderBookingCatalog(Promise.resolve(jsonResponse({})))
        fireEvent.click(screen.getByRole('button', {name: 'Бронирования'}))
        fetchMock.mockImplementation(input => {
            const url = String(input)
            if (url.startsWith('/bookings?')) return Promise.resolve(jsonResponse(Array.from({length: 20}, () => ({}))))
            if (url === '/bookings') return Promise.resolve(jsonResponse({}))
            if (url.startsWith('/items/search')) return Promise.resolve(jsonResponse([FIRST_ITEM]))
            return Promise.resolve(jsonResponse(USERS))
        })
        // First open used the earlier mock; select a filter to start a fresh request.
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        await flushPromises()
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flushPromises()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('from=20')
        fireEvent.click(screen.getByRole('button', {name: 'Поиск вещей'}))
        const dialog = openBookingDialog()
        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        await flushPromises()
        expect(within(dialog).getByText('Бронирование создано и ожидает решения владельца.')).toBeInTheDocument()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Закрыть'}))
        const before = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/bookings?')).length
        fireEvent.click(screen.getByRole('button', {name: 'Бронирования'}))
        await flushPromises()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/bookings?state=WAITING&from=0&size=20')
        expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/bookings?'))).toHaveLength(before + 1)
        expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    })

    it('при смене пользователя в списке сбрасывает раздел/фильтр/offset и немедленно убирает чужие данные', async () => {
        await renderWithUsers()
        selectUser()
        const old = deferred<Response>()
        fetchMock.mockImplementation(() => old.promise)
        fireEvent.click(screen.getByRole('button', {name: 'Бронирования'}))
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'REJECTED'}})
        const oldSignal = fetchMock.mock.calls.at(-1)?.[1]?.signal
        const current = deferred<Response>()
        fetchMock.mockImplementation(() => current.promise)
        fireEvent.change(screen.getByLabelText('Текущий пользователь (только для разработки)'), {target: {value: '7'}})
        expect(oldSignal?.aborted).toBe(true)
        expect(screen.getByLabelText('Раздел бронирований')).toHaveValue('own')
        expect(screen.getByLabelText('Фильтр бронирований')).toHaveValue('ALL')
        expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/bookings?state=ALL&from=0&size=20')
        expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toEqual({'X-Sharer-User-Id': '7'})
        await act(async () => old.resolve(jsonResponse([{item: {name: 'Чужая вещь'}}])))
        expect(screen.queryByText('Чужая вещь')).not.toBeInTheDocument()
        expect(screen.getByText('Загрузка бронирований...')).toBeInTheDocument()
        await act(async () => current.resolve(jsonResponse([])))
    })

    beforeEach(() => {
        vi.useFakeTimers()
        fetchMock = vi.fn<typeof fetch>()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        cleanup()
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it('загружает пользователей без заголовка и не выбирает пользователя автоматически', async () => {
        const usersResponse = deferred<Response>()
        fetchMock.mockReturnValue(usersResponse.promise)
        render(<App />)

        expect(screen.getByText('Загрузка пользователей...')).toBeInTheDocument()
        expect(screen.getByRole('searchbox')).toBeDisabled()
        expect(fetchMock).toHaveBeenCalledWith('/users', {signal: expect.any(AbortSignal)})

        await act(async () => usersResponse.resolve(jsonResponse([
            {id: 3, name: null, email: 'fallback@example.com'},
            {id: 2, name: '  ', email: null},
            {id: 1, name: 'Анна', email: 'anna@example.com'}
        ])))

        const selector = screen.getByRole('combobox')
        expect(selector).toHaveValue('')
        expect(screen.getByRole('option', {name: 'Анна — anna@example.com'})).toBeInTheDocument()
        expect(screen.getByRole('option', {name: 'fallback@example.com'})).toBeInTheDocument()
        expect(screen.getByRole('option', {name: 'Пользователь #2'})).toBeInTheDocument()
        expect(screen.getByRole('searchbox')).toBeDisabled()
    })

    it('показывает empty при отсутствии пользователей', async () => {
        await renderWithUsers([])
        expect(screen.getByText('Пользователи не найдены')).toBeInTheDocument()
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
        expect(screen.getByRole('searchbox')).toBeDisabled()
    })

    it('показывает ошибку загрузки пользователей и позволяет повторить запрос', async () => {
        fetchMock
            .mockResolvedValueOnce(jsonResponse({}, 503))
            .mockResolvedValueOnce(jsonResponse(USERS))
        render(<App />)
        await flushPromises()

        expect(screen.getByText('Ошибка загрузки пользователей: HTTP 503')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', {name: 'Повторить загрузку'}))
        expect(screen.getByText('Загрузка пользователей...')).toBeInTheDocument()
        await flushPromises()

        expect(screen.getByRole('combobox')).toHaveValue('')
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it.each([
        ['не-массив', {id: 1}],
        ['невалидный id', [{id: null, name: 'Анна', email: null}]],
        ['невалидный name', [{id: 1, name: 10, email: null}]],
        ['невалидный email', [{id: 1, name: null, email: false}]]
    ])('отклоняет ответ /users: %s', async (_caseName, body) => {
        fetchMock.mockResolvedValue(jsonResponse(body))
        render(<App />)
        await flushPromises()

        expect(screen.getByText('Некорректный ответ при загрузке пользователей')).toBeInTheDocument()
        expect(screen.getByRole('searchbox')).toBeDisabled()
    })

    it('не запускает поиск до явного выбора пользователя', async () => {
        await renderWithUsers()
        expect(screen.getByText('Выберите пользователя для поиска')).toBeInTheDocument()
        expect(screen.getByRole('searchbox')).toBeDisabled()
        act(() => vi.advanceTimersByTime(400))
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('отправляет выбранный X-Sharer-User-Id после debounce 400 мс', async () => {
        await renderWithUsers()
        selectUser(42)
        changeSearch('д')
        changeSearch('др')
        changeSearch('  дрель  ')
        act(() => vi.advanceTimersByTime(399))
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await advanceDebounce()

        expect(fetchMock).toHaveBeenCalledTimes(2)
        const [url, options] = fetchMock.mock.calls[1]
        expect(url).toBe('/items/search?text=%D0%B4%D1%80%D0%B5%D0%BB%D1%8C&from=0&size=20')
        expect(options?.headers).toEqual({'X-Sharer-User-Id': '42'})
        expect(options?.signal).toBeInstanceOf(AbortSignal)
    })

    it('отменяет debounce старого пользователя и ищет для нового', async () => {
        await renderWithUsers()
        selectUser(42)
        changeSearch('дрель')
        act(() => vi.advanceTimersByTime(200))
        selectUser(7)
        act(() => vi.advanceTimersByTime(200))
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await advanceDebounce()

        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock.mock.calls[1][1]?.headers).toEqual({'X-Sharer-User-Id': '7'})
    })

    it('отменяет активный HTTP-запрос при смене пользователя', async () => {
        const searchResponse = deferred<Response>()
        fetchMock.mockImplementation(input =>
            input === '/users' ? Promise.resolve(jsonResponse(USERS)) : searchResponse.promise
        )
        render(<App />)
        await flushPromises()
        selectUser(42)
        changeSearch('дрель')
        await advanceDebounce()
        const oldSignal = fetchMock.mock.calls[1][1]?.signal

        selectUser(7)

        expect(oldSignal?.aborted).toBe(true)
        expect(screen.getByText('Загрузка вещей...')).toBeInTheDocument()
    })

    it('игнорирует устаревшие success, error и finally старого пользователя', async () => {
        const staleSearch = deferred<Response>()
        const currentSearch = deferred<Response>()
        let itemRequest = 0
        fetchMock.mockImplementation(input => {
            if (input === '/users') return Promise.resolve(jsonResponse(USERS))
            return ++itemRequest === 1 ? staleSearch.promise : currentSearch.promise
        })
        render(<App />)
        await flushPromises()
        selectUser(42)
        changeSearch('дрель')
        await advanceDebounce()
        selectUser(7)
        await advanceDebounce()

        await act(async () => staleSearch.reject(new Error('Устаревшая ошибка')))
        expect(screen.queryByText('Устаревшая ошибка')).not.toBeInTheDocument()
        expect(screen.getByText('Загрузка вещей...')).toBeInTheDocument()

        await act(async () => currentSearch.resolve(jsonResponse([SECOND_ITEM])))
        expect(screen.getByText(SECOND_ITEM.name)).toBeInTheDocument()
        expect(screen.queryByText('Загрузка вещей...')).not.toBeInTheDocument()
    })

    it('повторно ищет ту же строку и завершает только актуальный цикл', async () => {
        const searches = [deferred<Response>(), deferred<Response>(), deferred<Response>()]
        let itemRequest = 0
        fetchMock.mockImplementation(input =>
            input === '/users' ? Promise.resolve(jsonResponse(USERS)) : searches[itemRequest++].promise
        )
        render(<App />)
        await flushPromises()
        selectUser()

        changeSearch('дрель')
        await advanceDebounce()
        changeSearch('пила')
        await advanceDebounce()
        changeSearch('дрель')
        await advanceDebounce()

        await act(async () => searches[0].resolve(jsonResponse([FIRST_ITEM])))
        expect(screen.getByText('Загрузка вещей...')).toBeInTheDocument()
        expect(screen.queryByText(FIRST_ITEM.name)).not.toBeInTheDocument()

        await act(async () => searches[2].resolve(jsonResponse([SECOND_ITEM])))
        expect(screen.getByText(SECOND_ITEM.name)).toBeInTheDocument()
    })

    it('сбрасывает выбор после remount', async () => {
        fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(USERS)))
        const firstMount = render(<App />)
        await flushPromises()
        selectUser()
        expect(screen.getByRole('searchbox')).toBeEnabled()

        firstMount.unmount()
        render(<App />)
        await flushPromises()

        expect(screen.getByRole('combobox')).toHaveValue('')
        expect(screen.getByRole('searchbox')).toBeDisabled()
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('отменяет загрузку пользователей при unmount', () => {
        fetchMock.mockReturnValue(new Promise(() => undefined))
        const view = render(<App />)
        const signal = fetchMock.mock.calls[0][1]?.signal
        view.unmount()
        expect(signal?.aborted).toBe(true)
    })

    it('сохраняет сценарии успешного, пустого и ошибочного поиска', async () => {
        const itemResponses = [
            jsonResponse([FIRST_ITEM, SECOND_ITEM]),
            jsonResponse([]),
            jsonResponse({}, 503)
        ]
        let itemRequest = 0
        fetchMock.mockImplementation(input =>
            input === '/users'
                ? Promise.resolve(jsonResponse(USERS))
                : Promise.resolve(itemResponses[itemRequest++])
        )
        render(<App />)
        await flushPromises()
        selectUser()

        changeSearch('инструмент')
        await advanceDebounce()
        expect(screen.getByRole('heading', {name: FIRST_ITEM.name})).toBeInTheDocument()
        expect(screen.getByText('Доступно')).toBeInTheDocument()
        expect(screen.getByText('Недоступно')).toBeInTheDocument()
        expect(screen.getAllByRole('button', {name: 'Забронировать'})).toHaveLength(2)
        expect(screen.getAllByRole('button', {name: 'Забронировать'})[0]).toBeEnabled()
        expect(screen.getAllByRole('button', {name: 'Забронировать'})[1]).toBeDisabled()

        changeSearch('нет результата')
        await advanceDebounce()
        expect(screen.getByText('По вашему запросу ничего не найдено')).toBeInTheDocument()

        changeSearch('ошибка')
        await advanceDebounce()
        expect(screen.getByText('Ошибка загрузки вещей: HTTP 503')).toBeInTheDocument()
    })

    it('очищает результаты и не отправляет запрос для пустой строки', async () => {
        await renderWithUsers()
        selectUser()
        changeSearch('дрель')
        await advanceDebounce()
        changeSearch('   ')
        act(() => vi.advanceTimersByTime(400))

        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(screen.getByText('Введите название вещи для поиска')).toBeInTheDocument()
        expect(screen.queryByText('Загрузка вещей...')).not.toBeInTheDocument()
    })

    it('создаёт бронирование с выбранными itemId, userId и локальным временем', async () => {
        await renderBookingCatalog()
        const opener = screen.getByRole('button', {name: 'Забронировать'})
        const dialog = openBookingDialog()

        expect(dialog).toHaveAccessibleName('Бронирование вещи')
        expect(screen.getByLabelText('Начало бронирования')).toHaveFocus()
        expect(within(dialog).getByText(FIRST_ITEM.name)).toBeInTheDocument()

        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        await flushPromises()

        const bookingCall = fetchMock.mock.calls.find(([input]) => input === '/bookings')
        expect(bookingCall).toBeDefined()
        expect(bookingCall?.[1]).toMatchObject({
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Sharer-User-Id': '42'
            },
            body: JSON.stringify({
                start: '2099-01-02T10:15:00',
                end: '2099-01-02T11:45:00',
                itemId: FIRST_ITEM.id
            })
        })
        expect(bookingCall?.[1]?.signal).toBeInstanceOf(AbortSignal)
        expect(screen.getByText('Статус бронирования: WAITING')).toBeInTheDocument()
        expect(screen.getByText('Номер бронирования: 9')).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', {name: 'Закрыть'}))
        await flushPromises()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(opener).toHaveFocus()
    })

    it.each([
        ['', '', 'Укажите дату и время начала и окончания.'],
        ['2000-01-02T10:15', '2099-01-02T11:45', 'Начало должно быть позже текущего времени.'],
        ['2099-01-02T10:15', '2099-01-02T10:15', 'Окончание должно быть позже начала.'],
        ['2099-01-02T10:15', '2099-01-02T09:15', 'Окончание должно быть позже начала.']
    ])('не отправляет невалидный интервал %s — %s', async (start, end, message) => {
        await renderBookingCatalog()
        const dialog = openBookingDialog()
        fillBookingDates(start, end)

        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))

        expect(screen.getByRole('alert')).toHaveTextContent(message)
        expect(fetchMock.mock.calls.filter(([input]) => input === '/bookings')).toHaveLength(0)
    })

    it('показывает HTTP-ошибку и позволяет исправить поля', async () => {
        await renderBookingCatalog(Promise.resolve(jsonResponse({error: 'любая форма'}, 400)))
        const dialog = openBookingDialog()
        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        await flushPromises()

        expect(screen.getByRole('alert')).toHaveTextContent('HTTP 400')
        expect(screen.getByLabelText('Начало бронирования')).toHaveValue('2099-01-02T10:15')
        expect(screen.getByLabelText('Окончание бронирования')).toHaveValue('2099-01-02T11:45')

        fireEvent.change(screen.getByLabelText('Окончание бронирования'), {
            target: {value: '2099-01-02T12:00'}
        })
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('показывает неизвестный исход при сетевой ошибке и не повторяет POST автоматически', async () => {
        const bookingResponse = deferred<Response>()
        await renderBookingCatalog(bookingResponse.promise)
        const dialog = openBookingDialog()
        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        await act(async () => bookingResponse.reject(new Error('Соединение потеряно')))

        expect(screen.getByRole('alert')).toHaveTextContent('Бронирование могло быть создано')
        expect(fetchMock.mock.calls.filter(([input]) => input === '/bookings')).toHaveLength(1)
        expect(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'})).toBeEnabled()
    })

    it('защищает pending-запрос от повторного submit', async () => {
        const bookingResponse = deferred<Response>()
        await renderBookingCatalog(bookingResponse.promise)
        const dialog = openBookingDialog()
        fillBookingDates()
        const submit = within(dialog).getByRole('button', {name: 'Подтвердить бронирование'})

        fireEvent.click(submit)
        fireEvent.submit(submit.closest('form') as HTMLFormElement)

        expect(fetchMock.mock.calls.filter(([input]) => input === '/bookings')).toHaveLength(1)
        expect(submit).toBeDisabled()
        expect(screen.getByText('Отправка бронирования...')).toBeInTheDocument()
    })

    it('сбрасывает editing-форму при смене пользователя', async () => {
        await renderBookingCatalog()
        openBookingDialog()
        fillBookingDates()

        selectUser(7)

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(fetchMock.mock.calls.filter(([input]) => input === '/bookings')).toHaveLength(0)
    })

    it('сбрасывает форму при выборе другой вещи', async () => {
        const otherItem = {...SECOND_ITEM, available: true}
        await renderBookingCatalog(undefined, [FIRST_ITEM, otherItem])
        openBookingDialog()
        fillBookingDates()
        const otherCard = screen.getByRole('heading', {name: otherItem.name}).closest('article')
        if (!otherCard) {
            throw new Error('Вторая ItemCard не найдена')
        }

        fireEvent.click(within(otherCard).getByRole('button', {name: 'Забронировать'}))

        const dialog = screen.getByRole('dialog')
        expect(within(dialog).getByText(otherItem.name)).toBeInTheDocument()
        expect(screen.getByLabelText('Начало бронирования')).toHaveValue('')
        expect(screen.getByLabelText('Окончание бронирования')).toHaveValue('')
    })

    it('отменяет pending-ожидание при смене пользователя и игнорирует поздний success', async () => {
        const bookingResponse = deferred<Response>()
        await renderBookingCatalog(bookingResponse.promise)
        const dialog = openBookingDialog()
        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        const bookingCall = fetchMock.mock.calls.find(([input]) => input === '/bookings')

        selectUser(7)

        expect(bookingCall?.[1]?.signal?.aborted).toBe(true)
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByRole('alert')).toHaveTextContent('Бронирование могло быть создано')

        await act(async () => bookingResponse.resolve(jsonResponse({id: 99, status: 'WAITING'})))
        expect(screen.queryByText('Номер бронирования: 99')).not.toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('закрывает pending-форму, abort-ит ожидание и игнорирует позднюю ошибку/finally', async () => {
        const bookingResponse = deferred<Response>()
        await renderBookingCatalog(bookingResponse.promise)
        const opener = screen.getByRole('button', {name: 'Забронировать'})
        const dialog = openBookingDialog()
        fillBookingDates()
        fireEvent.click(within(dialog).getByRole('button', {name: 'Подтвердить бронирование'}))
        const bookingCall = fetchMock.mock.calls.find(([input]) => input === '/bookings')

        fireEvent.click(within(dialog).getByRole('button', {name: 'Отмена'}))
        await flushPromises()

        expect(bookingCall?.[1]?.signal?.aborted).toBe(true)
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByRole('alert')).toHaveTextContent('повторная отправка может создать дубль')
        expect(opener).toHaveFocus()

        await act(async () => bookingResponse.reject(new Error('Поздняя ошибка')))
        expect(screen.queryByText('Поздняя ошибка')).not.toBeInTheDocument()
        expect(opener).toBeEnabled()
    })

    it('Escape закрывает editing-форму и возвращает focus', async () => {
        await renderBookingCatalog()
        const opener = screen.getByRole('button', {name: 'Забронировать'})
        const dialog = openBookingDialog()

        fireEvent.keyDown(dialog, {key: 'Escape'})
        await flushPromises()

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(opener).toHaveFocus()
    })
})
