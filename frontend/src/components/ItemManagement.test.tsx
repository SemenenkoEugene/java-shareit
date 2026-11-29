import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import ItemManagement from './ItemManagement'
import type {ItemRecoveryRegistry, ItemWriteState, OwnerItemResponse} from '../types/Item'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status})
function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (reason: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return {promise, resolve, reject}
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const item = (id = 1): OwnerItemResponse => ({id, name: `Вещь ${id}`, description: `Описание ${id}`, available: true})
const page = (start = 1) => Array.from({length: 20}, (_, index) => item(start + index))
const button = (name: string | RegExp) => screen.getByRole('button', {name})
const field = (name: string) => screen.getByRole('textbox', {name})
const change = (element: HTMLElement, value: string) => fireEvent.change(element, {target: {value}})
const mutations = () => mock.mock.calls.filter(([, init]) => ['POST', 'PATCH'].includes(init?.method ?? ''))
const gets = () => mock.mock.calls.filter(([, init]) => init?.method === 'GET')
let mock: ReturnType<typeof vi.fn<typeof fetch>>
let rows: OwnerItemResponse[]
let registry: ItemRecoveryRegistry
let onWriteState: ReturnType<typeof vi.fn<(userId: number, state: ItemWriteState) => void>>
beforeEach(() => {
    rows = [item()]
    registry = new Map()
    onWriteState = vi.fn()
    mock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(json(rows)))
    vi.stubGlobal('fetch', mock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
async function setup(userId: number | null = 42) {
    const view = render(<ItemManagement userId={userId} registry={registry} onWriteState={onWriteState} />)
    await flush()
    return view
}
function open(mode: 'POST' | 'PATCH' = 'POST') {
    fireEvent.click(button(mode === 'POST' ? 'Добавить вещь' : /Редактировать Вещь 1,/))
    if (mode === 'POST') change(field('Описание'), 'Текст')
    change(field('Название'), 'Новая вещь')
}
function submit() { fireEvent.submit(screen.getByRole('form')) }
const unknownWarning = () => screen.queryAllByRole('alert').find(node => node.textContent?.includes('Сервер мог сохранить'))

describe('список FE-ITEM-001..008/016/029/031', () => {
    it('без пользователя нет запросов/формы, создание disabled', async () => {
        await setup(null)
        expect(screen.getByRole('status')).toHaveTextContent('Выберите пользователя')
        expect(button('Добавить вещь')).toBeDisabled()
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(mock).not.toHaveBeenCalled()
    })

    it('loading -> ready сохраняет порядок и availability, не содержит book/delete', async () => {
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        render(<ItemManagement userId={42} registry={registry} onWriteState={onWriteState} />)
        expect(screen.getByRole('status')).toHaveTextContent('Загрузка вещей')
        expect(screen.getByLabelText('Список моих вещей')).toHaveAttribute('aria-busy', 'true')
        expect(button('Добавить вещь')).toBeDisabled()
        expect(screen.queryByText('У вас пока нет вещей')).not.toBeInTheDocument()
        await act(async () => pending.resolve(json([item(), {...item(2), available: false}])))
        expect(gets()).toHaveLength(1)
        expect(gets()[0]).toEqual(['/items?from=0&size=20', expect.objectContaining({headers: {'X-Sharer-User-Id': '42'}})])
        const cards = screen.getAllByRole('article')
        expect(within(cards[0]).getByRole('heading')).toHaveTextContent('Вещь 1')
        expect(within(cards[1]).getByRole('heading')).toHaveTextContent('Вещь 2')
        expect(within(cards[0]).getByText('Описание 1')).toBeInTheDocument()
        expect(within(cards[0]).getByText('Доступно')).toBeInTheDocument()
        expect(within(cards[1]).getByText('Недоступно')).toBeInTheDocument()
        expect(screen.queryByRole('button', {name: /Забронировать|Удалить/})).not.toBeInTheDocument()
    })

    it('nullable/omitted и duplicate ids: безопасные placeholders, edit только уникального id', async () => {
        rows = [{}, {id: null, name: null, description: null, available: null}, item(), item(), item(2)]
        await setup()
        expect(screen.getAllByText('Доступность неизвестна')).toHaveLength(2)
        expect(screen.getAllByText('Название не указано')).toHaveLength(2)
        expect(screen.getAllByText('Описание не указано')).toHaveLength(2)
        const edit = screen.getAllByRole('button', {name: /Редактировать/})
        expect(edit.slice(0, 4).every(node => node.hasAttribute('disabled'))).toBe(true)
        expect(edit[4]).toBeEnabled()
        edit.slice(0, 4).forEach(node => fireEvent.click(node))
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(0)
    })

    it('пустая первая страница и 20 -> 20 -> [] -> Назад, refresh from=0, без total', async () => {
        rows = []
        await setup()
        expect(screen.getByText('У вас пока нет вещей')).toBeInTheDocument()
        expect(button('Назад')).toBeDisabled()
        expect(button('Далее')).toBeDisabled()
        rows = page()
        fireEvent.click(button('Обновить'))
        await flush()
        for (const offset of [20, 40]) {
            if (offset === 40) rows = []
            fireEvent.click(button('Далее'))
            await flush()
            expect(gets().at(-1)?.[0]).toBe(`/items?from=${offset}&size=20`)
        }
        expect(screen.getByText('На этой странице нет вещей')).toBeInTheDocument()
        expect(button('Далее')).toBeDisabled()
        expect(button('Назад')).toBeEnabled()
        rows = [item(21)]
        fireEvent.click(button('Назад'))
        await flush()
        expect(gets().at(-1)?.[0]).toContain('from=20')
        expect(button('Далее')).toBeDisabled()
        fireEvent.click(button('Обновить'))
        await flush()
        expect(gets().at(-1)?.[0]).toContain('from=0')
        expect(screen.queryByText(/всего страниц/i)).not.toBeInTheDocument()
    })

    it.each(['http', 'network', 'schema'] as const)('GET %s error: нет старых строк/empty; retry текущего offset', async kind => {
        rows = page()
        await setup()
        const failed = kind === 'network' ? Promise.reject(new TypeError('Offline'))
            : Promise.resolve(kind === 'http' ? json({}, 503) : json({invalid: true}))
        mock.mockReturnValueOnce(failed)
        fireEvent.click(button('Далее'))
        await flush()
        expect(screen.getByRole('alert')).toBeInTheDocument()
        expect(screen.queryByRole('article')).not.toBeInTheDocument()
        expect(screen.queryByText(/нет вещей/)).not.toBeInTheDocument()
        rows = [item(21)]
        fireEvent.click(button('Повторить загрузку'))
        await flush()
        expect(gets().at(-1)?.[0]).toContain('from=20')
        expect(screen.getByRole('heading', {name: 'Вещь 21'})).toBeInTheDocument()
        expect(mutations()).toHaveLength(0)
    })

    it('черновик блокирует refresh/page/другую вещь; Escape/cancel сбрасывают и возвращают focus', async () => {
        rows = page()
        await setup()
        const opener = button(/Редактировать Вещь 1,/)
        fireEvent.click(opener)
        change(field('Название'), 'Черновик')
        expect(button('Далее')).toBeDisabled()
        expect(button('Обновить')).toBeDisabled()
        expect(button(/Редактировать Вещь 2,/)).toBeDisabled()
        fireEvent.click(button(/Редактировать Вещь 2,/))
        expect(field('Название')).toHaveValue('Черновик')
        fireEvent.keyDown(field('Описание'), {key: 'Escape'})
        await flush()
        expect(opener).toHaveFocus()
        fireEvent.click(button(/Редактировать Вещь 2,/))
        expect(field('Название')).toHaveValue('Вещь 2')
        fireEvent.click(button('Отмена'))
        await flush()
        fireEvent.click(button('Добавить вещь'))
        expect(field('Название')).toHaveValue('')
        fireEvent.click(button('Отмена'))
        await flush()
        expect(button('Добавить вещь')).toHaveFocus()
        expect(gets()).toHaveLength(1)
        expect(mutations()).toHaveLength(0)
    })

    it('HTML-подобные строки отображаются текстом', async () => {
        rows = [{...item(), name: '<b>Имя</b>', description: '<script>throw 1</script>\nСтрока'}]
        await setup()
        expect(screen.getByRole('heading', {name: '<b>Имя</b>'})).toBeInTheDocument()
        expect(screen.getByText(/<script>throw 1<\/script>/)).toBeInTheDocument()
        expect(screen.getByRole('article').querySelector('script, b')).toBeNull()
    })
})

describe('записи и синхронизация FE-ITEM-010..016/021..025/028', () => {
    it.each(['POST', 'PATCH'] as const)('FE-ITEM-030: закрытие после успешного %s восстанавливает focus после render', async mode => {
        await setup()
        const opener = button(mode === 'POST' ? 'Добавить вещь' : /Редактировать Вещь 1,/)
        open(mode)
        mock.mockResolvedValueOnce(json({id: 1}))
        submit()
        await flush()
        expect(screen.getByText(/Вещь создана|Изменения сохранены/)).toBeInTheDocument()
        expect(opener.isConnected).toBe(mode === 'POST')
        fireEvent.click(button('Закрыть'))
        await flush()
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        if (mode === 'POST') {
            expect(opener).toBeEnabled()
            expect(opener).toHaveFocus()
        } else {
            // Dispatch removed the original row; the refreshed edit button is a different opener.
            expect(screen.getByRole('heading', {name: 'Мои вещи'})).toHaveFocus()
        }
        expect(mutations()).toHaveLength(1)
        expect(unknownWarning()).toBeUndefined()
    })

    it.each(['POST', 'PATCH'] as const)('%s nullable 200 подтверждает запись, последующая смена user скрывает success и форму', async mode => {
        const view = await setup()
        open(mode)
        mock.mockResolvedValueOnce(json({id: null, name: null, description: null, available: null}))
        submit()
        await flush()
        expect(screen.getByText(/Вещь создана|Изменения сохранены/)).toBeInTheDocument()
        expect(unknownWarning()).toBeUndefined()
        view.rerender(<ItemManagement userId={7} registry={registry} onWriteState={onWriteState} />)
        expect(screen.queryByText(/Вещь создана|Изменения сохранены/)).not.toBeInTheDocument()
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        await flush()
        expect(button('Добавить вещь')).toBeEnabled()
    })

    it.each(['POST', 'PATCH'] as const)('%s: synchronous double submit guard, disabled, один refresh без optimistic update', async mode => {
        const pending = deferred<Response>(), refreshed = deferred<Response>()
        await setup()
        open(mode)
        mock.mockReturnValueOnce(pending.promise).mockReturnValueOnce(refreshed.promise)
        const form = screen.getByRole('form')
        act(() => { fireEvent.submit(form); fireEvent.submit(form); fireEvent.submit(form) })
        expect(mutations()).toHaveLength(1)
        expect(field('Название')).toBeDisabled()
        expect(field('Описание')).toBeDisabled()
        expect(screen.getByLabelText('Доступность для новых бронирований')).toBeDisabled()
        expect(button(mode === 'POST' ? 'Создать' : 'Сохранить')).toBeDisabled()
        expect(button('Добавить вещь')).toBeDisabled()
        expect(form).toHaveAttribute('aria-busy', 'true')
        expect(screen.queryByRole('article')).not.toBeInTheDocument()
        expect(mutations()[0][1]?.headers).toMatchObject({'X-Sharer-User-Id': '42'})
        expect(JSON.parse(String(mutations()[0][1]?.body))).toEqual(mode === 'POST'
            ? {name: 'Новая вещь', description: 'Текст', available: true} : {name: 'Новая вещь'})
        await act(async () => pending.resolve(json(mode === 'POST' ? {id: 999, name: 'Response only'} : {id: 1, name: 'Response only'})))
        expect(gets()).toHaveLength(2)
        expect(screen.queryByRole('heading', {name: 'Response only'})).not.toBeInTheDocument()
        expect(screen.getByText(mode === 'POST' ? /Вещь создана/ : 'Изменения сохранены.')).toBeInTheDocument()
        expect(button(mode === 'POST' ? 'Создать' : 'Сохранить')).toBeDisabled()
        screen.getByRole('heading', {name: 'Мои вещи'}).focus()
        await act(async () => refreshed.resolve(json([item()])))
        expect(screen.getByRole('heading', {name: 'Мои вещи'})).toHaveFocus()
        expect(screen.getByRole('heading', {name: 'Вещь 1'})).toBeInTheDocument()
        expect(screen.queryByRole('heading', {name: 'Новая вещь'})).not.toBeInTheDocument()
        submit()
        expect(mutations()).toHaveLength(1)
    })

    it.each([
        {initial: item(), body: {name: 'Другое'}},
        {initial: item(), body: {description: 'Другой текст'}},
        {initial: item(), body: {available: false}},
        {initial: {...item(), available: false}, body: {available: true}},
        {initial: {id: 1, name: null, description: null, available: null}, body: {name: 'Другое'}},
        {initial: {id: 1}, body: {available: false}},
        {initial: item(), body: {name: 'Другое', description: 'Другой текст', available: false}}
    ])('точный HTTP PATCH dirty fields $body', async ({initial, body}) => {
        rows = [initial]
        await setup()
        fireEvent.click(button(/Редактировать/))
        if ('name' in body) change(field('Название'), body.name!)
        if ('description' in body) change(field('Описание'), body.description!)
        if ('available' in body) change(screen.getByLabelText('Доступность для новых бронирований'), String(body.available))
        mock.mockResolvedValueOnce(json({id: 1}))
        rows = [{...initial, ...body}]
        submit()
        await flush()
        expect(mutations()).toHaveLength(1)
        expect(mutations()[0][0]).toBe('/items/1')
        expect(JSON.parse(String(mutations()[0][1]?.body))).toEqual(body)
        if (body.available === false) expect(screen.getByText('Недоступно', {selector: 'p'})).toBeInTheDocument()
        expect(screen.queryByText(/бронирования отменены/i)).not.toBeInTheDocument()
    })

    it('создание unavailable false, без requestId', async () => {
        await setup()
        open()
        change(screen.getByLabelText('Доступность для новых бронирований'), 'false')
        mock.mockResolvedValueOnce(json({id: 9}))
        submit()
        await flush()
        expect(JSON.parse(String(mutations()[0][1]?.body))).toEqual({name: 'Новая вещь', description: 'Текст', available: false})
    })

    it('no-op PATCH, включая изменение и возврат к snapshot, не вызывает HTTP', async () => {
        await setup()
        fireEvent.click(button(/Редактировать/))
        submit()
        change(field('Название'), 'Другой')
        change(field('Название'), 'Вещь 1')
        submit()
        expect(button('Сохранить')).toBeDisabled()
        expect(mutations()).toHaveLength(0)
    })

    it.each(['POST', 'PATCH'] as const)('%s на from=20: правильный refresh; success не теряется при GET error/retry', async mode => {
        rows = page()
        await setup()
        fireEvent.click(button('Далее'))
        await flush()
        open(mode)
        mock.mockResolvedValueOnce(json({id: mode === 'POST' ? 999 : 1})).mockResolvedValueOnce(json({}, 503))
        submit()
        await flush()
        const from = mode === 'POST' ? 0 : 20
        expect(gets().at(-1)?.[0]).toBe(`/items?from=${from}&size=20`)
        expect(screen.getByText(/Вещь создана|Изменения сохранены/)).toBeInTheDocument()
        expect(screen.getByRole('alert')).toHaveTextContent('Запись сохранена, список не удалось обновить')
        rows = []
        fireEvent.click(button('Повторить загрузку'))
        await flush()
        expect(gets().at(-1)?.[0]).toContain(`from=${from}`)
        expect(mutations()).toHaveLength(1)
        expect(screen.getByText(/Вещь создана|Изменения сохранены/)).toBeInTheDocument()
        expect(button('Назад')).toHaveProperty('disabled', mode === 'POST')
    })

    it.each([
        ['POST', 400, 'Проверьте поля'], ['PATCH', 403, 'только владельцу'],
        ['POST', 404, 'Пользователь не найден'], ['PATCH', 404, 'Вещь не найдена'],
        ['PATCH', 409, 'Конфликт сохранения'], ['POST', 422, 'Запрос отклонён']
    ] as const)('%s HTTP %s: definite rejection сохраняет draft, без retry (%s)', async (mode, status, message) => {
        await setup()
        open(mode)
        mock.mockResolvedValueOnce(new Response('<html>error</html>', {status}))
        submit()
        await flush()
        expect(screen.getByRole('alert')).toHaveTextContent(message)
        expect(screen.getByRole('alert')).not.toHaveTextContent(/занято|отменены/i)
        expect(field('Название')).toHaveValue('Новая вещь')
        expect(field('Название')).toBeEnabled()
        expect(button('Обновить')).toBeDisabled()
        expect(mutations()).toHaveLength(1)
        expect(registry.size).toBe(0)
        fireEvent.click(button('Отмена'))
        await flush()
        expect(gets()).toHaveLength(2)
    })
})

describe('unknown outcome FE-ITEM-018/024..026', () => {
    it.each([
        ['POST', 'network'], ['PATCH', 'network'], ['POST', 'abort'], ['PATCH', 'abort'],
        ['POST', '5xx'], ['PATCH', '5xx'], ['POST', '201'], ['PATCH', '204'],
        ['POST', 'bad-json'], ['PATCH', 'bad-schema'], ['PATCH', 'wrong-id']
    ] as const)('%s %s: unknown, original submit locked, нет automatic retry', async (mode, failure) => {
        await setup()
        open(mode)
        if (failure === 'network' || failure === 'abort') mock.mockRejectedValueOnce(failure === 'network'
            ? new TypeError('Offline') : new DOMException('Aborted', 'AbortError'))
        else mock.mockResolvedValueOnce(failure === 'bad-json' ? new Response('broken')
            : failure === 'bad-schema' ? json({available: 'true'})
            : failure === 'wrong-id' ? json({id: 999})
            : failure === '204' ? new Response(null, {status: 204}) : json({}, failure === '201' ? 201 : 503))
        submit()
        await flush()
        expect(unknownWarning()).toBeDefined()
        expect(screen.queryByText(/Вещь создана|Изменения сохранены/)).not.toBeInTheDocument()
        expect(button(mode === 'POST' ? 'Создать' : 'Сохранить')).toBeDisabled()
        submit()
        expect(mutations()).toHaveLength(1)
        expect(gets()).toHaveLength(1)
        expect(registry.get(42)).toEqual([{intent: mode === 'POST'
            ? {mode: 'create', userId: 42, body: {name: 'Новая вещь', description: 'Текст', available: true}}
            : {mode: 'edit', userId: 42, itemId: 1, body: {name: 'Новая вещь'}}, acknowledged: false}])
    })

    it.each([{snapshot: []}, {snapshot: [{id: 999, name: 'Новая вещь', description: 'Текст', available: true}]}])(
        'ручной GET $snapshot не доказывает исход POST; нужны успешный GET и отдельное подтверждение риска', async ({snapshot}) => {
            await setup()
            open()
            mock.mockRejectedValueOnce(new TypeError('Offline'))
            submit()
            await flush()
            const acknowledge = () => button('Понимаю риск, начать новое действие')
            expect(acknowledge()).toBeDisabled()
            expect(button('Добавить вещь')).toBeDisabled()
            mock.mockResolvedValueOnce(json({}, 503))
            fireEvent.click(button('Обновить список'))
            await flush()
            expect(acknowledge()).toBeDisabled()
            expect(unknownWarning()).toBeDefined()
            rows = snapshot
            fireEvent.click(button('Повторить загрузку'))
            await flush()
            expect(acknowledge()).toBeEnabled()
            expect(button('Создать')).toBeDisabled()
            expect(button('Добавить вещь')).toBeDisabled()
            expect(screen.queryByText(/Вещь создана/)).not.toBeInTheDocument()
            fireEvent.click(acknowledge())
            expect(screen.queryByRole('form')).not.toBeInTheDocument()
            expect(screen.getByRole('heading', {name: 'Мои вещи'})).toHaveFocus()
            expect(unknownWarning()).toBeDefined()
            expect(button('Добавить вещь')).toBeEnabled()
            fireEvent.click(button('Добавить вещь'))
            expect(field('Название')).toHaveValue('')
            expect(field('Описание')).toHaveValue('')
            expect(mutations()).toHaveLength(1)
        })

    it.each(['POST', 'PATCH'] as const)('закрытие pending %s сохраняет unknown; поздний success не снимает warning', async mode => {
        const pending = deferred<Response>()
        await setup()
        open(mode)
        mock.mockReturnValueOnce(pending.promise)
        submit()
        const signal = mutations()[0][1]?.signal
        fireEvent.click(button('Отмена'))
        await flush()
        expect(signal?.aborted).toBe(true)
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(unknownWarning()).toBeDefined()
        await act(async () => pending.resolve(json({id: 1})))
        expect(unknownWarning()).toBeDefined()
        expect(screen.queryByText(/Вещь создана|Изменения сохранены/)).not.toBeInTheDocument()
        expect(gets()).toHaveLength(1)
        expect(mutations()).toHaveLength(1)
    })

    it('FE-ITEM-030: после отмены pending create focus должен вернуться к доступному opener или heading', async () => {
        const pending = deferred<Response>()
        await setup()
        open()
        mock.mockReturnValueOnce(pending.promise)
        submit()
        fireEvent.click(button('Отмена'))
        await flush()
        // The create opener is disabled by the unknown outcome: heading is the usable fallback.
        expect(button('Добавить вещь')).toBeDisabled()
        expect(screen.getByRole('heading', {name: 'Мои вещи'})).toHaveFocus()
    })

    it('FE-ITEM-030: Escape во время pending PATCH возвращает focus к heading при исчезнувшем opener', async () => {
        const pending = deferred<Response>()
        await setup()
        const opener = button(/Редактировать Вещь 1,/)
        open('PATCH')
        mock.mockReturnValueOnce(pending.promise)
        submit()
        expect(opener.isConnected).toBe(false)
        fireEvent.keyDown(button('Отмена'), {key: 'Escape'})
        await flush()
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(screen.getByRole('heading', {name: 'Мои вещи'})).toHaveFocus()
        expect(mutations()[0][1]?.signal?.aborted).toBe(true)
        expect(unknownWarning()).toBeDefined()
        await act(async () => pending.resolve(json({id: 1})))
        expect(screen.getByRole('heading', {name: 'Мои вещи'})).toHaveFocus()
        expect(unknownWarning()).toBeDefined()
        expect(screen.queryByText('Изменения сохранены.')).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(1)
    })
})

describe('управляемые гонки FE-ITEM-008/018..020/027/031', () => {
    it('FE-ITEM-027: refresh и попытка открыть старую строку в одном batch не допускают запись во время GET', async () => {
        await setup()
        const oldEdit = button(/Редактировать/), add = button('Добавить вещь')
        const pending = deferred<Response>()
        mock.mockReturnValueOnce(pending.promise)
        act(() => { fireEvent.click(button('Обновить')); fireEvent.click(oldEdit); fireEvent.click(add) })
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(mutations()).toHaveLength(0)
        expect(screen.getByText('Загрузка вещей…')).toBeInTheDocument()
        await act(async () => pending.resolve(json([item(9)])))
        fireEvent.click(button(/Редактировать/))
        expect(field('Название')).toHaveValue('Вещь 9')
    })

    it.each(['GET', 'POST', 'PATCH'] as const)('selector reset во время %s убирает всё, поздний ответ не влияет на no-user', async method => {
        const pending = deferred<Response>()
        if (method === 'GET') mock.mockReturnValueOnce(pending.promise)
        const view = await setup()
        if (method !== 'GET') {
            open(method)
            mock.mockReturnValueOnce(pending.promise)
            submit()
        }
        const signal = mock.mock.calls.at(-1)?.[1]?.signal
        view.rerender(<ItemManagement userId={null} registry={registry} onWriteState={onWriteState} />)
        expect(signal?.aborted).toBe(true)
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        expect(screen.queryByRole('article')).not.toBeInTheDocument()
        expect(unknownWarning()).toBeUndefined()
        const count = mock.mock.calls.length
        await act(async () => pending.resolve(json(method === 'GET' ? [item()] : {id: 1})))
        expect(mock.mock.calls).toHaveLength(count)
        expect(screen.getByRole('status')).toHaveTextContent('Выберите пользователя')
        expect(button('Добавить вещь')).toBeDisabled()
    })

    it.each(['success', 'error', 'json'] as const)('GET A -> B -> A: поздний %s и finally не меняют новый loading/list', async kind => {
        const old = deferred<Response>(), body = deferred<unknown>(), latest = deferred<Response>()
        mock.mockReturnValueOnce(old.promise)
        const view = await setup()
        const signal = gets()[0][1]?.signal
        if (kind === 'json') {
            await act(async () => old.resolve({status: 200, json: () => body.promise} as Response))
        }
        view.rerender(<ItemManagement userId={7} registry={registry} onWriteState={onWriteState} />)
        await flush()
        expect(signal?.aborted).toBe(true)
        expect(gets().at(-1)?.[1]?.headers).toMatchObject({'X-Sharer-User-Id': '7'})
        mock.mockReturnValueOnce(latest.promise)
        view.rerender(<ItemManagement userId={42} registry={registry} onWriteState={onWriteState} />)
        await flush()
        await act(async () => {
            if (kind === 'error') old.reject(new Error('Старая ошибка'))
            else if (kind === 'json') body.resolve([{...item(), name: 'Старые данные'}])
            else old.resolve(json([{...item(), name: 'Старые данные'}]))
        })
        expect(screen.getByText('Загрузка вещей…')).toBeInTheDocument()
        expect(screen.queryByText(/Старые данные|Старая ошибка/)).not.toBeInTheDocument()
        await act(async () => latest.resolve(json([{...item(9), name: 'Новые данные'}])))
        expect(screen.getByRole('heading', {name: 'Новые данные'})).toBeInTheDocument()
        expect(button('Добавить вещь')).toBeEnabled()
    })

    it.each([
        ['POST', 'success'], ['PATCH', 'success'], ['POST', 'error'], ['PATCH', 'error'],
        ['POST', 'json'], ['PATCH', 'json'], ['POST', 'json-error'], ['PATCH', 'json-error']
    ] as const)('%s A -> B -> A: поздний %s/finally не снимает новый guard', async (mode, late) => {
        const old = deferred<Response>(), oldBody = deferred<unknown>(), fresh = deferred<Response>()
        const view = await setup()
        open(mode)
        mock.mockReturnValueOnce(old.promise)
        submit()
        if (late.startsWith('json')) await act(async () => old.resolve({status: 200, json: () => oldBody.promise} as Response))
        const oldSignal = mutations()[0][1]?.signal
        view.rerender(<ItemManagement userId={7} registry={registry} onWriteState={onWriteState} />)
        await flush()
        expect(oldSignal?.aborted).toBe(true)
        expect(unknownWarning()).toBeUndefined()
        expect(screen.queryByRole('form')).not.toBeInTheDocument()
        view.rerender(<ItemManagement userId={42} registry={registry} onWriteState={onWriteState} />)
        await flush()
        expect(unknownWarning()).toBeDefined()
        expect(button('Понимаю риск, начать новое действие')).toBeDisabled()
        fireEvent.click(button('Обновить список'))
        await flush()
        fireEvent.click(button('Понимаю риск, начать новое действие'))
        open(mode)
        mock.mockReturnValueOnce(fresh.promise)
        submit()
        await act(async () => {
            const response = {id: mode === 'POST' ? 100 : 1}
            if (late === 'json-error') oldBody.reject(new Error('Late JSON error'))
            else if (late === 'json') oldBody.resolve(response)
            else if (late === 'error') old.reject(new Error('Late old error'))
            else old.resolve(json(response))
        })
        expect(field('Название')).toBeDisabled()
        expect(screen.getByText('Сохранение вещи…')).toBeInTheDocument()
        expect(screen.queryByText(/Вещь создана|Изменения сохранены/)).not.toBeInTheDocument()
        submit()
        expect(mutations()).toHaveLength(2)
        expect(registry.get(42)).toHaveLength(1)
        await act(async () => fresh.resolve(json({id: mode === 'POST' ? 101 : 1})))
        expect(screen.getByText(/Вещь создана|Изменения сохранены/)).toBeInTheDocument()
        expect(unknownWarning()).toBeDefined()
    })

    it.each(['POST', 'PATCH'] as const)('%s unmount: pending сохраняется исходному user, поздний reject/finally не меняет новый контекст', async mode => {
        const old = deferred<Response>(), fresh = deferred<Response>()
        const view = await setup()
        open(mode)
        mock.mockReturnValueOnce(old.promise)
        submit()
        const signal = mutations()[0][1]?.signal
        view.unmount()
        expect(signal?.aborted).toBe(true)
        expect(registry.get(42)).toHaveLength(1)
        await setup(7)
        open()
        mock.mockReturnValueOnce(fresh.promise)
        submit()
        const count = mock.mock.calls.length
        await act(async () => old.reject(new TypeError('Late error')))
        expect(mock.mock.calls).toHaveLength(count)
        expect(field('Название')).toBeDisabled()
        expect(unknownWarning()).toBeUndefined()
        expect(screen.queryByText('Late error')).not.toBeInTheDocument()
        submit()
        expect(mutations()).toHaveLength(2)
        await act(async () => fresh.resolve(json({id: 100})))
        expect(screen.getByText(/Вещь создана/)).toBeInTheDocument()
    })

    it('GET unmount abort; поздний reject не создаёт ошибок нового раздела', async () => {
        const old = deferred<Response>()
        mock.mockReturnValueOnce(old.promise)
        const view = await setup()
        const signal = gets()[0][1]?.signal
        view.unmount()
        expect(signal?.aborted).toBe(true)
        await setup(7)
        await act(async () => old.reject(new Error('Late GET')))
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(screen.getByRole('article')).toBeInTheDocument()
    })

    it('старый GET уже выдал rows, но его поздний JSON после другого GET/POST не восстанавливает данные', async () => {
        const oldBody = deferred<unknown>()
        mock.mockResolvedValueOnce({status: 200, json: () => oldBody.promise} as Response)
        const view = await setup()
        const oldSignal = gets()[0][1]?.signal
        view.rerender(<ItemManagement userId={7} registry={registry} onWriteState={onWriteState} />)
        await flush()
        open()
        mock.mockResolvedValueOnce(json({id: 999}))
        submit()
        await flush()
        const count = mock.mock.calls.length
        await act(async () => oldBody.resolve([{...item(), name: 'Устаревшая вещь'}]))
        expect(oldSignal?.aborted).toBe(true)
        expect(screen.queryByRole('heading', {name: 'Устаревшая вещь'})).not.toBeInTheDocument()
        expect(screen.getByText(/Вещь создана/)).toBeInTheDocument()
        expect(mock.mock.calls).toHaveLength(count)
    })
})
