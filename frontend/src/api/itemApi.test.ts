import {afterEach, describe, expect, it, vi} from 'vitest'
import {createItem, getOwnerItems, ItemHttpError, searchItems, updateItem} from './itemApi'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status})
const request = {name: '  Дрель  ', description: 'Строка\n<script>text</script>', available: false}
afterEach(() => vi.unstubAllGlobals())

describe('Item Management API: FE-ITEM-002/005/006/010/012/025', () => {
    it('GET сохраняет точный offset, size, user header и AbortSignal', async () => {
        const mock = vi.fn<typeof fetch>().mockResolvedValue(json([{id: 1}, {}]))
        vi.stubGlobal('fetch', mock)
        const {signal} = new AbortController()
        await expect(getOwnerItems(42, 3, 2, signal)).resolves.toEqual([{id: 1}, {}])
        expect(mock).toHaveBeenCalledExactlyOnceWith('/items?from=3&size=2', {
            method: 'GET', headers: {'X-Sharer-User-Id': '42'}, signal
        })
    })

    it('POST сохраняет false и текст, исключает requestId/id/enrichment', async () => {
        const mock = vi.fn<typeof fetch>().mockResolvedValue(json({id: 8}))
        vi.stubGlobal('fetch', mock)
        const {signal} = new AbortController()
        const extended = {...request, id: 99, requestId: 5, comments: []}
        await expect(createItem(extended, 42, signal)).resolves.toEqual({id: 8})
        expect(mock).toHaveBeenCalledExactlyOnceWith('/items', {
            method: 'POST', headers: {'Content-Type': 'application/json', 'X-Sharer-User-Id': '42'},
            body: JSON.stringify(request), signal
        })
    })

    it('PATCH сериализует заданные поля, false и signal, исключает undefined и чужие DTO поля', async () => {
        const mock = vi.fn<typeof fetch>().mockResolvedValue(json({id: 8, available: false}))
        vi.stubGlobal('fetch', mock)
        const {signal} = new AbortController()
        await updateItem(8, {name: undefined, available: false, requestId: 3} as {available: boolean}, 7, signal)
        expect(mock).toHaveBeenCalledExactlyOnceWith('/items/8', {
            method: 'PATCH', headers: {'Content-Type': 'application/json', 'X-Sharer-User-Id': '7'},
            body: '{"available":false}', signal
        })
    })

    it('PATCH {} отвергается до fetch; сравнение snapshot проверяется на уровне формы', async () => {
        const mock = vi.fn<typeof fetch>()
        vi.stubGlobal('fetch', mock)
        await expect(updateItem(8, {}, 42)).rejects.toThrow('Нет изменений')
        expect(mock).not.toHaveBeenCalled()
    })

    it.each([{}, {id: null, name: null, description: null, available: null}, {comments: [{arbitrary: true}]}])(
        '200 nullable DTO %j принимается GET/POST/PATCH', async body => {
            const mock = vi.fn<typeof fetch>().mockImplementation(input => Promise.resolve(json(String(input).includes('?') ? [body] : body)))
            vi.stubGlobal('fetch', mock)
            await expect(getOwnerItems(42, 0, 20)).resolves.toEqual([body])
            await expect(createItem(request, 42)).resolves.toEqual(body)
            await expect(updateItem(8, {available: false}, 42)).resolves.toEqual(body)
        })

    it.each([null, [], 3, {id: '8'}, {id: 1.5}, {id: Number.MAX_SAFE_INTEGER + 1},
        {name: 1}, {description: []}, {available: 'false'}])('отвергает DTO %j на всех owner endpoints', async body => {
        const mock = vi.fn<typeof fetch>().mockImplementation(input => Promise.resolve(json(String(input).includes('?') ? [body] : body)))
        vi.stubGlobal('fetch', mock)
        await expect(getOwnerItems(42, 0, 20)).rejects.toThrow('Некорректный ответ')
        await expect(createItem(request, 42)).rejects.toThrow('проверить ответ')
        await expect(updateItem(8, {name: 'Текст'}, 42)).rejects.toThrow('проверить ответ')
        expect(mock).toHaveBeenCalledTimes(3)
    })

    it.each([null, {}, 4, 'array'])('GET отвергает не-массив %j', async body => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(json(body)))
        await expect(getOwnerItems(42, 0, 20)).rejects.toThrow('Некорректный ответ')
    })

    it('PATCH отвергает несовпадающий id', async () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(json({id: 9})))
        await expect(updateItem(8, {available: true}, 42)).rejects.toThrow('другую вещь')
    })

    it.each([400, 403, 404, 409, 422, 500, 503, 201, 204])('status %s независим от error body; нет повторов', async status => {
        const mock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(
            new Response(status === 204 ? null : '<html>error</html>', {status})))
        vi.stubGlobal('fetch', mock)
        for (const invoke of [() => getOwnerItems(42, 0, 20), () => createItem(request, 42), () => updateItem(8, {available: true}, 42)]) {
            await expect(invoke()).rejects.toBeInstanceOf(ItemHttpError)
        }
        expect(mock).toHaveBeenCalledTimes(3)
    })

    it.each(['', '{"errors":["bad"]}', '{"error":"bad"}', 'plain error'])('4xx body %s не разбирается', async body => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(body, {status: 403})))
        await expect(updateItem(8, {name: 'Новое'}, 42)).rejects.toMatchObject({status: 403})
    })

    it.each([new TypeError('Offline'), new DOMException('Aborted', 'AbortError')])('network/abort %s не повторяются', async error => {
        const mock = vi.fn<typeof fetch>().mockRejectedValue(error)
        vi.stubGlobal('fetch', mock)
        await expect(getOwnerItems(42, 0, 20)).rejects.toBe(error)
        await expect(createItem(request, 42)).rejects.toBe(error)
        await expect(updateItem(8, {name: 'Новое'}, 42)).rejects.toBe(error)
        expect(mock).toHaveBeenCalledTimes(3)
    })

    it('malformed JSON на каждом endpoint не вызывает retry', async () => {
        const mock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(new Response('bad JSON')))
        vi.stubGlobal('fetch', mock)
        await expect(getOwnerItems(42, 0, 20)).rejects.toThrow('Некорректный ответ')
        await expect(createItem(request, 42)).rejects.toThrow('проверить ответ')
        await expect(updateItem(8, {name: 'Новое'}, 42)).rejects.toThrow('проверить ответ')
        expect(mock).toHaveBeenCalledTimes(3)
    })
})

describe('searchItems regression FE-ITEM-032', () => {
    it('сохраняет URL encoding, from/size, заголовок, signal и результат поиска', async () => {
        const rows = [{id: 1, name: 'Дрель', description: 'Текст', available: true}]
        const mock = vi.fn<typeof fetch>().mockResolvedValue(json(rows))
        vi.stubGlobal('fetch', mock)
        const {signal} = new AbortController()
        await expect(searchItems('дрель & шуруп', 7, signal)).resolves.toEqual(rows)
        expect(mock).toHaveBeenCalledExactlyOnceWith('/items/search?text=%D0%B4%D1%80%D0%B5%D0%BB%D1%8C+%26+%D1%88%D1%83%D1%80%D1%83%D0%BF&from=0&size=20', {
            headers: {'X-Sharer-User-Id': '7'}, signal
        })
    })
    it('сохраняет HTTP error поиска', async () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(json({}, 500)))
        await expect(searchItems('дрель', 7)).rejects.toThrow('Ошибка загрузки вещей: HTTP 500')
    })
})
