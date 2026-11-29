import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import App from './App'

const json = (body: unknown) => new Response(JSON.stringify(body), {status: 200})
const users = [{id: 42, name: 'Борис', email: 'b@example.com'}, {id: 7, name: 'Анна', email: 'a@example.com'}]
const item = {id: 1, name: 'Дрель', description: 'Текст', available: true}
function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return {promise, resolve, reject}
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
async function debounce() { await act(async () => { vi.advanceTimersByTime(400); await Promise.resolve() }) }
const button = (name: string | RegExp) => screen.getByRole('button', {name})
const selector = () => screen.getByRole('combobox', {name: 'Текущий пользователь (только для разработки)'})
function select(userId: number) { fireEvent.change(selector(), {target: {value: String(userId)}}) }
const writes = () => mock.mock.calls.filter(([, init]) => ['POST', 'PATCH'].includes(init?.method ?? ''))
const ownerGets = () => mock.mock.calls.filter(([input]) => String(input).startsWith('/items?'))
let mock: ReturnType<typeof vi.fn<typeof fetch>>
beforeEach(() => {
    vi.useFakeTimers()
    mock = vi.fn<typeof fetch>().mockImplementation(input => Promise.resolve(json(input === '/users' ? users : [item])))
    vi.stubGlobal('fetch', mock)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
async function start() { const view = render(<App />); await flush(); return view }
async function enter() { select(42); fireEvent.click(button('Мои вещи')); await flush() }
function open(mode: 'POST' | 'PATCH') {
    fireEvent.click(button(mode === 'POST' ? 'Добавить вещь' : /Редактировать Дрель/))
    fireEvent.change(screen.getByRole('textbox', {name: 'Название'}), {target: {value: 'Черновик A'}})
    if (mode === 'POST') fireEvent.change(screen.getByRole('textbox', {name: 'Описание'}), {target: {value: 'Текст A'}})
}

describe('App Item Management FE-ITEM-001/002/008/017..020/032', () => {
    it('соседние разделы имеют уникальные keys без пользователя и при его смене', async () => {
        // Observe React diagnostics without suppressing console output.
        const errors = vi.spyOn(console, 'error')
        try {
            await start()
            fireEvent.click(button('Мои вещи'))
            await flush()
            expect(screen.getByText('Выберите пользователя для управления вещами')).toBeInTheDocument()
            for (const userId of [42, 7, 42]) {
                select(userId)
                await flush()
                expect(screen.getByText(`Владелец: пользователь #${userId}`)).toBeInTheDocument()
            }
            const duplicateKeys = errors.mock.calls.filter(args => args.some(value =>
                typeof value === 'string' && value.includes('Encountered two children with the same key')))
            expect(duplicateKeys).toEqual([])
        } finally {
            errors.mockRestore()
        }
    })

    it('третья навигация, hidden не загружает owner list; без выбранного/готового пользователя нет операций', async () => {
        const usersPending = deferred<Response>()
        mock.mockReturnValueOnce(usersPending.promise)
        render(<App />)
        expect(screen.getByRole('navigation', {name: 'Раздел приложения'})).toBeInTheDocument()
        expect(ownerGets()).toHaveLength(0)
        fireEvent.click(button('Мои вещи'))
        expect(button('Мои вещи')).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByText('Выберите пользователя для управления вещами')).toBeInTheDocument()
        expect(button('Добавить вещь')).toBeDisabled()
        await act(async () => usersPending.resolve(json(users)))
        expect(ownerGets()).toHaveLength(0)
        select(42)
        await flush()
        expect(ownerGets()).toHaveLength(1)
        expect(ownerGets()[0][1]?.headers).toEqual({'X-Sharer-User-Id': '42'})
        fireEvent.click(button('Поиск вещей'))
        expect(screen.queryByRole('heading', {name: 'Мои вещи'})).not.toBeInTheDocument()
        expect(writes()).toHaveLength(0)
    })

    it('смена пользователя удаляет черновик/строки, focus остаётся в selector; create/edit не переносят значения', async () => {
        await start()
        await enter()
        open('POST')
        selector().focus()
        select(7)
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(screen.queryByRole('article')).not.toBeInTheDocument()
        await flush()
        expect(selector()).toHaveFocus()
        expect(ownerGets().at(-1)?.[1]?.headers).toEqual({'X-Sharer-User-Id': '7'})
        fireEvent.click(button('Добавить вещь'))
        expect(screen.getByLabelText('Название')).toHaveValue('')
        fireEvent.click(button('Отмена'))
        fireEvent.click(button(/Редактировать Дрель/))
        expect(screen.getByLabelText('Название')).toHaveValue('Дрель')
        fireEvent.click(button('Бронирования'))
        fireEvent.click(button('Мои вещи'))
        await flush()
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(writes()).toHaveLength(0)
    })

    it.each(['GET', 'POST', 'PATCH'] as const)('выход в другой раздел во время %s; поздний ответ не влияет на повторный вход', async method => {
        const pending = deferred<Response>()
        await start()
        if (method === 'GET') mock.mockReturnValueOnce(pending.promise)
        await enter()
        if (method !== 'GET') {
            open(method)
            mock.mockReturnValueOnce(pending.promise)
            fireEvent.submit(screen.getByRole('form'))
        }
        const signal = mock.mock.calls.at(-1)?.[1]?.signal
        fireEvent.click(button('Поиск вещей'))
        expect(signal?.aborted).toBe(true)
        expect(screen.queryByRole('heading', {name: 'Мои вещи'})).not.toBeInTheDocument()
        fireEvent.click(button('Мои вещи'))
        await flush()
        if (method !== 'GET') expect(screen.getByRole('alert')).toHaveTextContent('Сервер мог сохранить')
        const count = mock.mock.calls.length
        await act(async () => pending.resolve(json(method === 'GET' ? [{...item, name: 'Старый ответ'}] : {id: 1})))
        expect(mock.mock.calls).toHaveLength(count)
        expect(screen.queryByRole('heading', {name: 'Старый ответ'})).not.toBeInTheDocument()
        expect(screen.queryByText(/Вещь создана|Изменения сохранены/)).not.toBeInTheDocument()
        if (method !== 'GET') expect(screen.getByRole('alert')).toHaveTextContent('Сервер мог сохранить')
    })

    it.each(['POST', 'PATCH'] as const)('%s: unknown только исходному пользователю и восстанавливается после A -> B -> A', async method => {
        const pending = deferred<Response>()
        await start()
        await enter()
        open(method)
        mock.mockReturnValueOnce(pending.promise)
        fireEvent.submit(screen.getByRole('form'))
        selector().focus()
        select(7)
        await flush()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(screen.queryByDisplayValue('Черновик A')).not.toBeInTheDocument()
        expect(selector()).toHaveFocus()
        select(42)
        await flush()
        expect(screen.getByRole('alert')).toHaveTextContent('Сервер мог сохранить')
        expect(button('Понимаю риск, начать новое действие')).toBeDisabled()
        await act(async () => pending.reject(new Error('Поздний отказ')))
        expect(screen.getByRole('alert')).toHaveTextContent('Сервер мог сохранить')
        expect(screen.queryByText('Поздний отказ')).not.toBeInTheDocument()
        expect(writes()).toHaveLength(1)
    })

    it.each(['success', 'unknown', 'pending'] as const)('возврат к поиску после %s: очистка карточек, прежний query через 400ms, без booking write', async outcome => {
        await start()
        select(42)
        fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'дрель'}})
        await debounce()
        expect(screen.getByRole('heading', {name: 'Дрель'})).toBeInTheDocument()
        fireEvent.click(button('Мои вещи'))
        await flush()
        open('POST')
        const pending = deferred<Response>()
        if (outcome === 'pending') mock.mockReturnValueOnce(pending.promise)
        else if (outcome === 'success') mock.mockResolvedValueOnce(json({id: 999}))
        else mock.mockRejectedValueOnce(new TypeError('Offline'))
        fireEvent.submit(screen.getByRole('form'))
        await flush()
        const before = mock.mock.calls.filter(([url]) => String(url).startsWith('/items/search')).length
        const read = deferred<Response>()
        mock.mockReturnValueOnce(read.promise)
        fireEvent.click(button('Поиск вещей'))
        expect(screen.queryByRole('heading', {name: 'Дрель'})).not.toBeInTheDocument()
        expect(screen.getByRole('searchbox')).toHaveValue('дрель')
        await act(async () => { vi.advanceTimersByTime(399) })
        expect(mock.mock.calls.filter(([url]) => String(url).startsWith('/items/search'))).toHaveLength(before)
        await act(async () => { vi.advanceTimersByTime(1) })
        expect(mock.mock.calls.at(-1)?.[0]).toBe('/items/search?text=%D0%B4%D1%80%D0%B5%D0%BB%D1%8C&from=0&size=20')
        await act(async () => read.resolve(json([{...item, name: 'Актуальный каталог'}])))
        expect(screen.getByRole('heading', {name: 'Актуальный каталог'})).toBeInTheDocument()
        expect(writes()).toHaveLength(1)
        expect(writes()[0][0]).toBe('/items')
        if (outcome === 'pending') await act(async () => pending.resolve(json({id: 999})))
        expect(within(screen.getByRole('navigation')).getAllByRole('button')).toHaveLength(3)
    })
})
