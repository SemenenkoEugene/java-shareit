import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import BookingList from './BookingList'
import App from '../App'
import type {BookingDecisionRegistry} from '../types/Booking'

function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), {status}) }
function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return {promise, resolve, reject}
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const waiting = (id = 9) => ({id, status: 'WAITING', item: {name: `Вещь ${id}`}})
const approve = (id = 9) => screen.getByRole('button', {name: `Подтвердить бронирование #${id}`})
const reject = (id = 9) => screen.getByRole('button', {name: `Отклонить бронирование #${id}`})
let mock: ReturnType<typeof vi.fn<typeof fetch>>
let rows: unknown[]
beforeEach(() => {
    rows = [waiting()]
    mock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(json(rows)))
    vi.stubGlobal('fetch', mock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
async function owner() {
    const view = render(<BookingList userId={42} active refresh={0} />)
    fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
    await flush()
    return view
}
function mutations() { return mock.mock.calls.filter(([, init]) => init?.method === 'PATCH') }

describe('owner booking decisions', () => {
    it('FE-BAPP-001..003: только owner WAITING с пригодным id, без запретов по датам', async () => {
        rows = [waiting(), {id: 10, status: 'APPROVED'}, {id: 11, status: 'REJECTED'},
            {id: 12, status: 'CANCELED'}, {id: 13, status: null}, {status: 'WAITING'},
            {id: null, status: 'WAITING'}, {id: 14}]
        render(<BookingList userId={42} active refresh={0} />)
        await flush()
        expect(screen.queryByRole('button', {name: /Подтвердить бронирование/})).not.toBeInTheDocument()
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        expect(screen.getAllByRole('button', {name: /Подтвердить бронирование/})).toHaveLength(1)
        expect(approve()).toBeEnabled()
        expect(mutations()).toHaveLength(0)
    })

    it.each([true, false])('FE-BAPP-004..010: решение %s, guard до render и refetch WAITING', async approved => {
        const pending = deferred<Response>()
        const view = await owner()
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        await flush()
        mock.mockReturnValueOnce(pending.promise)
        const yes = approve(), no = reject()
        yes.focus()
        act(() => {
            fireEvent.click(approved ? yes : no)
            fireEvent.click(yes)
            fireEvent.click(no)
        })
        expect(mutations()).toHaveLength(1)
        expect(yes).toBeDisabled()
        expect(no).toBeDisabled()
        expect(yes.closest('li')).toHaveAttribute('aria-busy', 'true')
        rows = []
        await act(async () => pending.resolve(json({id: 9, status: approved ? 'APPROVED' : 'REJECTED'})))
        expect(mock.mock.calls.at(-1)?.[0]).toBe('/bookings/owner?state=WAITING&from=0&size=20')
        expect(screen.getByText(/Бронирование #9 (подтверждено|отклонено)/)).toBeInTheDocument()
        expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
        expect(screen.getByText(/Бронирования по фильтру/)).toBeInTheDocument()
        expect(screen.getByRole('button', {name: 'Далее'})).toBeDisabled()
        expect(screen.getByRole('heading', {name: 'Бронирования'})).toHaveFocus()
        view.unmount()
    })

    it('FE-BAPP-008/027: независимые PATCH, поздний GET не восстанавливает старые строки', async () => {
        rows = [waiting(9), waiting(10)]
        await owner()
        const first = deferred<Response>(), second = deferred<Response>(), stale = deferred<Response>()
        mock.mockImplementation((input, init) => {
            if (init?.method === 'PATCH') return String(input).includes('/9?') ? first.promise : second.promise
            return stale.promise
        })
        fireEvent.click(approve(9))
        expect(approve(10)).toBeEnabled()
        fireEvent.click(reject(10))
        await act(async () => first.resolve(json({id: 9, status: 'APPROVED'})))
        const staleSignal = mock.mock.calls.at(-1)?.[1]?.signal
        mock.mockImplementation(() => Promise.resolve(json([{id: 9, status: 'APPROVED'}, {id: 10, status: 'REJECTED'}])))
        await act(async () => second.resolve(json({id: 10, status: 'REJECTED'})))
        expect(staleSignal?.aborted).toBe(true)
        await act(async () => stale.resolve(json([waiting(9), waiting(10)])))
        expect(screen.getByText('Одобрено')).toBeInTheDocument()
        expect(screen.getByText('Отклонено')).toBeInTheDocument()
        expect(screen.queryByRole('button', {name: /Подтвердить бронирование/})).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(2)
    })

    it('pending другой строки переживает refresh и remount результатов', async () => {
        rows = [waiting(9), waiting(10)]
        await owner()
        const pending = deferred<Response>()
        mock.mockResolvedValueOnce(json({id: 9, status: 'APPROVED'}))
            .mockReturnValueOnce(pending.promise)
        act(() => { fireEvent.click(approve(9)); fireEvent.click(reject(10)) })
        await flush()
        expect(approve(10)).toBeDisabled()
        expect(reject(10)).toBeDisabled()
        fireEvent.click(approve(10))
        expect(mutations()).toHaveLength(2)
        rows = [{id: 9, status: 'APPROVED'}, {id: 10, status: 'REJECTED'}]
        await act(async () => pending.resolve(json({id: 10, status: 'REJECTED'})))
        expect(screen.getByText('Отклонено')).toBeInTheDocument()
    })

    it('повторяющиеся bookingId используют один guard', async () => {
        rows = [waiting(), waiting()]
        await owner()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        const buttons = screen.getAllByRole('button', {name: 'Подтвердить бронирование #9'})
        act(() => { fireEvent.click(buttons[0]); fireEvent.click(buttons[1]) })
        expect(mutations()).toHaveLength(1)
        expect(buttons.every(button => button.hasAttribute('disabled'))).toBe(true)
        await act(async () => pending.resolve(json({id: 9, status: 'APPROVED'})))
    })

    it.each(['success', 'error'])('старый list GET %s после другого решения не меняет актуальный список', async outcome => {
        rows = [waiting(9), waiting(10)]
        await owner()
        const first = deferred<Response>(), second = deferred<Response>(), oldRead = deferred<Response>()
        mock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
        act(() => { fireEvent.click(approve(9)); fireEvent.click(approve(10)) })
        mock.mockReturnValueOnce(oldRead.promise)
        await act(async () => first.resolve(json({id: 9, status: 'APPROVED'})))
        rows = [{id: 9, status: 'APPROVED'}, {id: 10, status: 'APPROVED'}]
        await act(async () => second.resolve(json({id: 10, status: 'APPROVED'})))
        await act(async () => {
            if (outcome === 'error') oldRead.reject(new Error('Старая ошибка GET'))
            else oldRead.resolve(json([waiting(9), waiting(10)]))
        })
        expect(screen.getAllByText('Одобрено')).toHaveLength(2)
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('nullable success DTO вызывает refetch и не подменяет status', async () => {
        await owner()
        mock.mockResolvedValueOnce(json({id: null, status: null})).mockResolvedValueOnce(json([{id: 9, status: 'APPROVED'}]))
        fireEvent.click(approve())
        await flush()
        expect(screen.getByText('Одобрено')).toBeInTheDocument()
        expect(mutations()).toHaveLength(1)
    })

    it('завершение PATCH не перехватывает focus с фильтра', async () => {
        await owner()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.click(approve())
        const filter = screen.getByLabelText('Фильтр бронирований')
        filter.focus()
        rows = []
        await act(async () => pending.resolve(json({id: 9, status: 'APPROVED'})))
        expect(filter).toHaveFocus()
    })

    it('FE-BAPP-011: последняя запись offset=20 исчезает, сохраняются контекст и Назад', async () => {
        mock.mockImplementation(input => Promise.resolve(json(String(input).includes('from=20') ? [waiting()]
            : Array.from({length: 20}, (_, id) => waiting(id)))))
        await owner()
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        await flush()
        fireEvent.click(screen.getByRole('button', {name: 'Далее'}))
        await flush()
        mock.mockResolvedValueOnce(json({id: 9, status: 'APPROVED'})).mockResolvedValueOnce(json([]))
        fireEvent.click(approve())
        await flush()
        expect(mock.mock.calls.at(-1)?.[0]).toContain('state=WAITING&from=20&size=20')
        expect(screen.getByText('На этой странице бронирований нет')).toBeInTheDocument()
        expect(screen.getByRole('button', {name: 'Назад'})).toBeEnabled()
        const count = mock.mock.calls.length
        await flush()
        expect(mock).toHaveBeenCalledTimes(count)
    })

    it.each([400, 404])('FE-BAPP-013/014/022: HTTP %s, GET уточняет чужое решение', async status => {
        await owner()
        mock.mockResolvedValueOnce(new Response('не JSON', {status}))
            .mockResolvedValueOnce(json({id: 9, status: 'REJECTED'}))
            .mockResolvedValueOnce(json([{id: 9, status: 'REJECTED'}]))
        fireEvent.click(approve())
        await flush()
        expect(screen.getByRole('alert')).toHaveTextContent(`HTTP ${status}`)
        expect(screen.getByRole('alert')).toHaveTextContent('Актуальный статус: Отклонено')
        expect(mock.mock.calls.some(([input]) => input === '/bookings/9')).toBe(true)
        expect(screen.queryByRole('button', {name: /Подтвердить бронирование/})).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(1)
    })

    it('400 с GET WAITING допускает только новое явное решение', async () => {
        await owner()
        mock.mockResolvedValueOnce(json({}, 400)).mockResolvedValueOnce(json(waiting()))
        fireEvent.click(approve())
        await flush()
        expect(approve()).toBeEnabled()
        expect(mutations()).toHaveLength(1)
        mock.mockResolvedValueOnce(json({id: 9, status: 'REJECTED'})).mockResolvedValueOnce(json([]))
        fireEvent.click(reject())
        await flush()
        expect(mutations()).toHaveLength(2)
    })

    it.each(['network', '500', 'json', 'mismatch'])('FE-BAPP-015/016/024: unknown %s уточняется GET, без retry PATCH', async failure => {
        await owner()
        if (failure === 'network') mock.mockRejectedValueOnce(new TypeError('Offline'))
        else if (failure === '500') mock.mockResolvedValueOnce(new Response('proxy', {status: 500}))
        else if (failure === 'json') mock.mockResolvedValueOnce(new Response('bad JSON'))
        else mock.mockResolvedValueOnce(json({id: 9, status: 'REJECTED'}))
        mock.mockResolvedValueOnce(json({id: 9, status: 'REJECTED'}))
            .mockResolvedValueOnce(json([{id: 9, status: 'REJECTED'}]))
        fireEvent.click(approve())
        await flush()
        expect(screen.getByRole('alert')).toHaveTextContent('Актуальный статус: Отклонено')
        expect(screen.getByRole('alert')).not.toHaveTextContent('Бронирование #9 подтверждено')
        expect(mutations()).toHaveLength(1)
    })

    it.each(['WAITING', 'null', 'failure', '404'])('FE-BAPP-017: уточняющий GET %s не повторяет мутацию', async result => {
        await owner()
        mock.mockRejectedValueOnce(new TypeError('Offline'))
        if (result === 'failure') mock.mockRejectedValueOnce(new TypeError('Offline GET'))
        else if (result === '404') mock.mockResolvedValueOnce(new Response('', {status: 404}))
        else mock.mockResolvedValueOnce(json({id: 9, status: result === 'null' ? null : result}))
        fireEvent.click(approve())
        await flush()
        expect(approve()).toBeDisabled()
        expect(reject()).toBeDisabled()
        expect(mutations()).toHaveLength(1)
        const count = mock.mock.calls.length
        await flush()
        expect(mock).toHaveBeenCalledTimes(count)
        if (result !== '404') {
            mock.mockResolvedValueOnce(json({id: 9, status: 'APPROVED'}))
                .mockResolvedValueOnce(json([{id: 9, status: 'APPROVED'}]))
            fireEvent.click(screen.getByRole('button', {name: 'Проверить состояние #9'}))
            await flush()
            expect(screen.getByRole('alert')).toHaveTextContent('Актуальный статус: Одобрено')
            expect(mutations()).toHaveLength(1)
        }
    })

    it('FE-BAPP-023: success PATCH и failure GET сохраняют успех; retry только GET', async () => {
        await owner()
        mock.mockResolvedValueOnce(json({id: 9, status: 'APPROVED'}))
            .mockRejectedValueOnce(new Error('Ошибка чтения'))
        fireEvent.click(approve())
        await flush()
        expect(screen.getByRole('status')).toHaveTextContent('Бронирование #9 подтверждено')
        expect(screen.getByRole('alert')).toHaveTextContent('Решение сохранено, список не удалось обновить')
        mock.mockResolvedValueOnce(json([{id: 9, status: 'APPROVED'}]))
        fireEvent.click(screen.getByRole('button', {name: 'Повторить загрузку'}))
        await flush()
        expect(screen.getByText('Одобрено')).toBeInTheDocument()
        expect(mutations()).toHaveLength(1)
    })

    it.each(['filter', 'mode', 'view'])('FE-BAPP-019: смена %s сохраняет guard, без чужого success', async change => {
        const view = await owner()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.click(approve())
        const signal = mutations()[0][1]?.signal
        if (change === 'filter') fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        else if (change === 'mode') fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'own'}})
        else view.rerender(<BookingList userId={42} active={false} refresh={0} />)
        await flush()
        expect(signal?.aborted).toBe(false)
        await act(async () => pending.resolve(json({id: 9, status: 'APPROVED'})))
        if (change !== 'view') expect(screen.queryByText(/Бронирование #9 подтверждено/)).not.toBeInTheDocument()
        if (change === 'filter') expect(approve()).toBeDisabled()
        else if (change === 'mode') expect(screen.queryByRole('button', {name: /Подтвердить бронирование/})).not.toBeInTheDocument()
        else {
            view.rerender(<BookingList userId={42} active refresh={0} />)
            await flush()
            expect(approve()).toBeDisabled()
        }
        expect(mutations()).toHaveLength(1)
    })

    it.each(['success', 'error'])('FE-BAPP-018/020: A -> B -> A, abort и поздний %s не затрагивают новый цикл', async outcome => {
        const registry: BookingDecisionRegistry = new Map()
        const view = render(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.click(approve())
        const signal = mutations()[0][1]?.signal
        view.rerender(<BookingList key={7} userId={7} active refresh={0} registry={registry} />)
        await flush()
        expect(signal?.aborted).toBe(true)
        expect(screen.queryByText(/Статус мог измениться/)).not.toBeInTheDocument()
        view.rerender(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        mock.mockImplementation(input => Promise.resolve(json(input === '/bookings/9' ? waiting() : [waiting()])))
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        await act(async () => {
            if (outcome === 'success') pending.resolve(json({id: 9, status: 'APPROVED'}))
            else pending.reject(new Error('Старый PATCH'))
        })
        expect(approve()).toBeDisabled()
        expect(screen.queryByText(/Бронирование #9 подтверждено/)).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(1)
        expect(mutations()[0][1]?.headers).toEqual({'X-Sharer-User-Id': '42'})
    })

    it('поздний PATCH JSON после A -> B не применяется', async () => {
        const registry: BookingDecisionRegistry = new Map()
        const view = render(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        const body = deferred<unknown>()
        mock.mockResolvedValueOnce({status: 200, json: () => body.promise} as Response)
        fireEvent.click(approve())
        await flush()
        view.rerender(<BookingList key={7} userId={7} active refresh={0} registry={registry} />)
        await flush()
        const count = mock.mock.calls.length
        await act(async () => body.resolve({id: 9, status: 'APPROVED'}))
        expect(mock).toHaveBeenCalledTimes(count)
        expect(screen.queryByText(/подтверждено/)).not.toBeInTheDocument()
    })

    it('поздний finally A не снимает pending B для того же bookingId', async () => {
        const registry: BookingDecisionRegistry = new Map()
        const view = render(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        const old = deferred<Response>(), current = deferred<Response>()
        mock.mockReturnValueOnce(old.promise)
        fireEvent.click(approve())
        view.rerender(<BookingList key={7} userId={7} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        expect(approve()).toBeEnabled()
        mock.mockReturnValueOnce(current.promise)
        fireEvent.click(reject())
        await act(async () => old.resolve(json({id: 9, status: 'APPROVED'})))
        expect(approve()).toBeDisabled()
        expect(reject()).toBeDisabled()
        expect(screen.queryByText(/подтверждено/)).not.toBeInTheDocument()
        rows = [{id: 9, status: 'REJECTED'}]
        await act(async () => current.resolve(json({id: 9, status: 'REJECTED'})))
        expect(screen.getByText('Отклонено')).toBeInTheDocument()
        expect(mutations()[1][1]?.headers).toEqual({'X-Sharer-User-Id': '7'})
    })

    it('проверка по id отменяется при смене пользователя', async () => {
        const registry: BookingDecisionRegistry = new Map()
        const view = render(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        const read = deferred<Response>()
        mock.mockRejectedValueOnce(new Error('Offline')).mockReturnValueOnce(read.promise)
        fireEvent.click(approve())
        await flush()
        const signal = mock.mock.calls.at(-1)?.[1]?.signal
        expect(mock.mock.calls.at(-1)?.[0]).toBe('/bookings/9')
        view.rerender(<BookingList key={7} userId={7} active refresh={0} registry={registry} />)
        await flush()
        expect(signal?.aborted).toBe(true)
        await act(async () => read.resolve(json({id: 9, status: 'APPROVED'})))
        expect(screen.queryByText(/Актуальный статус/)).not.toBeInTheDocument()
    })

    it('abort уточняющего GET не превращает определённый HTTP 400 в неизвестный PATCH', async () => {
        const registry: BookingDecisionRegistry = new Map()
        const view = render(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        const oldRead = deferred<Response>()
        mock.mockResolvedValueOnce(json({}, 400)).mockReturnValueOnce(oldRead.promise)
        fireEvent.click(approve())
        await flush()
        view.rerender(<BookingList key={7} userId={7} active refresh={0} registry={registry} />)
        await flush()
        mock.mockImplementation(input => Promise.resolve(json(input === '/bookings/9' ? waiting() : rows)))
        view.rerender(<BookingList key={42} userId={42} active refresh={0} registry={registry} />)
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        expect(approve()).toBeEnabled()
        expect(screen.getByRole('alert')).toHaveTextContent('HTTP 400')
        await act(async () => oldRead.resolve(json({id: 9, status: 'APPROVED'})))
        expect(approve()).toBeEnabled()
        expect(mutations()).toHaveLength(1)
    })

    it('unknown другой страницы доступен для ручного GET, без нового PATCH', async () => {
        await owner()
        mock.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(json(waiting()))
        fireEvent.click(approve())
        await flush()
        fireEvent.change(screen.getByLabelText('Фильтр бронирований'), {target: {value: 'WAITING'}})
        mock.mockImplementation(input => Promise.resolve(json(input === '/bookings/9' ? waiting() : rows)))
        await flush()
        expect(approve()).toBeDisabled()
        expect(screen.getByRole('button', {name: 'Проверить состояние #9'})).toBeEnabled()
        expect(mutations()).toHaveLength(1)
    })

    it('FE-BAPP-021: unmount abort PATCH, поздний ответ не запускает GET', async () => {
        const view = await owner()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.click(approve())
        const signal = mutations()[0][1]?.signal
        const count = mock.mock.calls.length
        view.unmount()
        expect(signal?.aborted).toBe(true)
        await act(async () => pending.resolve(json({id: 9, status: 'APPROVED'})))
        expect(mock).toHaveBeenCalledTimes(count)
    })

    it('FE-BAPP-025: native actions, accessible names, focus и busy/error linkage', async () => {
        await owner()
        const row = approve().closest('li')!
        expect(within(row).getByRole('button', {name: 'Отклонить бронирование #9'})).toHaveAttribute('type', 'button')
        approve().focus()
        expect(approve()).toHaveFocus()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.click(approve())
        expect(row).toHaveAttribute('aria-busy', 'true')
        expect(approve().parentElement).toHaveAttribute('aria-describedby', 'decision-9')
        expect(screen.getByText(/Подтверждение…/)).toHaveAttribute('role', 'status')
        expect(screen.getByText(/Подтверждение…/).parentElement).toHaveAttribute('aria-busy', 'true')
        await act(async () => pending.resolve(json({id: 9, status: 'APPROVED'})))
    })

    it('FE-BAPP-026: App передаёт registry сквозь смену пользователя и не отправляет PATCH при просмотре', async () => {
        mock.mockImplementation(input => Promise.resolve(json(input === '/users'
            ? [{id: 42, name: 'A', email: null}, {id: 7, name: 'B', email: null}] : rows)))
        render(<App />)
        await flush()
        fireEvent.change(screen.getByLabelText('Текущий пользователь (только для разработки)'), {target: {value: '42'}})
        fireEvent.click(screen.getByRole('button', {name: 'Бронирования'}))
        await flush()
        fireEvent.change(screen.getByLabelText('Раздел бронирований'), {target: {value: 'owner'}})
        await flush()
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.click(approve())
        const signal = mutations()[0][1]?.signal
        fireEvent.change(screen.getByLabelText('Текущий пользователь (только для разработки)'), {target: {value: '7'}})
        await flush()
        expect(signal?.aborted).toBe(true)
        expect(screen.queryByText(/Статус мог измениться/)).not.toBeInTheDocument()
        await act(async () => pending.resolve(json({id: 9, status: 'APPROVED'})))
        expect(screen.queryByText(/подтверждено/)).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(1)
    })
})
