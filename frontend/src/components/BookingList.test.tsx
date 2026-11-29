import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import BookingList from './BookingList'

function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), {status})
}
function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return {promise, resolve, reject}
}
async function flush() { await act(async () => { await Promise.resolve() }) }
const fullPage = Array.from({length: 20}, (_, id) => ({id, item: {name: `Вещь ${id}`}}))
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(json([])))
    vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('BookingList', () => {
    it.each(['success', 'error'])('поздний %s после нового success не меняет строки/error/loading', async outcome => {
        const stale = deferred<Response>()
        fetchMock.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(json([{item: {name: 'Актуальная запись'}}]))
        render(<BookingList userId={42} active refresh={0} />)
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'PAST'}})
        await flush()
        await act(async () => {
            if (outcome === 'error') stale.reject(new Error('Старая ошибка'))
            else stale.resolve(json([{item: {name: 'Старая запись'}}]))
        })
        expect(screen.getByText('Актуальная запись')).toBeInTheDocument()
        expect(screen.queryByText('Старая запись')).not.toBeInTheDocument()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(screen.queryByText('Загрузка бронирований...')).not.toBeInTheDocument()
    })

    it('не загружает без пользователя и в скрытом разделе', () => {
        const view = render(<BookingList userId={null} active refresh={0} />)
        expect(screen.getByText('Выберите пользователя для просмотра бронирований')).toBeInTheDocument()
        expect(screen.getByLabelText('Фильтр бронирований')).toBeDisabled()
        view.rerender(<BookingList userId={42} active={false} refresh={0} />)
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('отправляет header и серверные фильтры, переключает оба endpoint', async () => {
        render(<BookingList userId={42} active refresh={0} />)
        await flush()
        expect(fetchMock).toHaveBeenLastCalledWith('/bookings?state=ALL&from=0&size=20', expect.objectContaining({
            method: 'GET', headers: {'X-Sharer-User-Id': '42'}, signal: expect.any(AbortSignal)
        }))
        expect(screen.getByLabelText('Фильтр бронирований').querySelectorAll('option')).toHaveLength(6)
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('state=WAITING')
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/bookings/owner?state=ALL&from=0&size=20')
    })

    it.each(['own', 'owner'])('пагинация %s использует offset, пустая следующая страница сохраняет Назад', async mode => {
        fetchMock.mockImplementation(input => Promise.resolve(json(String(input).includes('from=0') ? fullPage : [])))
        render(<BookingList userId={42} active refresh={0} />)
        if (mode === 'owner') fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: mode}})
        await flush()
        expect(screen.getByRole('button', {name: 'Назад'})).toBeDisabled()
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('from=20&size=20')
        expect(screen.getByText('На этой странице бронирований нет')).toBeInTheDocument()
        expect(screen.getByRole('button', {name: 'Далее'})).toBeDisabled()
        fireEvent.click(screen.getByRole('button', {name: 'Назад'}))
        await flush()
        expect(screen.getAllByRole('listitem')).toHaveLength(20)
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flush()
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'PAST'}})
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('state=PAST&from=0')
    })

    it('безопасно отображает nullable поля, статусы и локальные даты без сдвига', async () => {
        fetchMock.mockResolvedValue(json([
            {}, {id: null, item: null, booker: null, status: null},
            {id: 5, item: {id: 7, name: ' '}, status: 'APPROVED', booker: {id: 8},
                start: '2030-01-02T10:15:30.123456789', end: '2030-02-30T12:00:00'},
            {id: 5, status: 'CANCELED'}
        ]))
        render(<BookingList userId={42} active refresh={0} />)
        await flush()
        expect(screen.getAllByRole('listitem')).toHaveLength(4)
        expect(screen.getByText('Вещь #7')).toBeInTheDocument()
        expect(screen.getByText('Одобрено')).toBeInTheDocument()
        expect(screen.getByText('Отменено')).toBeInTheDocument()
        expect(screen.getByText('02.01.2030 10:15:30')).toBeInTheDocument()
        expect(screen.queryByText(/30.02.2030/)).not.toBeInTheDocument()
        expect(screen.getByText('Пользователь #8')).toBeInTheDocument()
    })

    it('retry сохраняет offset, refresh сбрасывает его и сохраняет фильтр', async () => {
        fetchMock.mockImplementation(() => Promise.resolve(json(fullPage)))
        render(<BookingList userId={42} active refresh={0} />)
        await flush()
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'FUTURE'}})
        await flush()
        fetchMock.mockResolvedValueOnce(new Response('не JSON', {status: 404}))
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flush()
        expect(screen.getByRole('alert')).toHaveTextContent('Пользователь не найден')
        fireEvent.click(screen.getByRole('button', {name: 'Повторить загрузку'}))
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('state=FUTURE&from=20')
        fireEvent.click(screen.getByRole('button', {name: 'Обновить'}))
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('state=FUTURE&from=0')
    })

    it.each(['success', 'error', 'json'])('игнорирует устаревший %s и finally при A -> B -> A', async outcome => {
        const old = deferred<Response>()
        const oldJson = deferred<unknown>()
        const current = deferred<Response>()
        fetchMock.mockReturnValueOnce(old.promise).mockResolvedValueOnce(json([])).mockReturnValueOnce(current.promise)
        const view = render(<BookingList userId={42} active refresh={0} />)
        const signal = fetchMock.mock.calls[0][1]?.signal
        if (outcome === 'json') {
            await act(async () => old.resolve({ok: true, json: () => oldJson.promise} as Response))
        }
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        await flush()
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'ALL'}})
        expect(signal?.aborted).toBe(true)
        await act(async () => {
            if (outcome === 'error') old.reject(new Error('Старая ошибка'))
            else if (outcome === 'json') oldJson.resolve([{item: {name: 'Старые данные'}}])
            else old.resolve(json([{item: {name: 'Старые данные'}}]))
        })
        expect(screen.getByText('Загрузка бронирований...')).toBeInTheDocument()
        expect(screen.queryByText('Старые данные')).not.toBeInTheDocument()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        await act(async () => current.resolve(json([{item: {name: 'Новые данные'}}])))
        expect(screen.getByText('Новые данные')).toBeInTheDocument()
        view.unmount()
        expect(fetchMock.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true)
    })

    it('смена userId сразу скрывает предыдущие строки, отменяет GET и меняет header', async () => {
        fetchMock.mockResolvedValueOnce(json([{item: {name: 'Пользователь A'}}]))
        const view = render(<BookingList key={42} userId={42} active refresh={0} />)
        await flush()
        const signal = fetchMock.mock.calls[0][1]?.signal
        const pending = deferred<Response>()
        fetchMock.mockReturnValueOnce(pending.promise)
        view.rerender(<BookingList key={7} userId={7} active refresh={0} />)
        expect(screen.queryByText('Пользователь A')).not.toBeInTheDocument()
        expect(signal?.aborted).toBe(true)
        expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toEqual({'X-Sharer-User-Id': '7'})
        view.rerender(<BookingList key="none" userId={null} active refresh={0} />)
        await act(async () => pending.resolve(json([{item: {name: 'Поздняя запись'}}])))
        expect(screen.queryByText('Поздняя запись')).not.toBeInTheDocument()
    })

    it('refresh после создания сохраняет раздел/фильтр и сбрасывает offset; скрытие отменяет GET', async () => {
        fetchMock.mockImplementation(() => Promise.resolve(json(fullPage)))
        const view = render(<BookingList userId={42} active refresh={0} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'REJECTED'}})
        await flush()
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flush()
        const signal = fetchMock.mock.calls.at(-1)?.[1]?.signal
        view.rerender(<BookingList userId={42} active={false} refresh={0} />)
        expect(signal?.aborted).toBe(true)
        const count = fetchMock.mock.calls.length
        view.rerender(<BookingList userId={42} active={false} refresh={1} />)
        expect(fetchMock).toHaveBeenCalledTimes(count)
        view.rerender(<BookingList userId={42} active refresh={1} />)
        await flush()
        expect(fetchMock.mock.calls.at(-1)?.[0]).toBe('/bookings/owner?state=REJECTED&from=0&size=20')
    })
})
