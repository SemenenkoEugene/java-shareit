import {afterEach, describe, expect, it, vi} from 'vitest'
import {BookingHttpError, BookingResponseError, createBooking, decideBooking, getBookingById, getBookings} from './bookingApi'

const REQUEST = {
    start: '2099-01-02T10:15:00',
    end: '2099-01-02T11:45:00',
    itemId: 7
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {'Content-Type': 'application/json'}
    })
}

describe('bookingApi', () => {
    it.each([true, false])('PATCH approved=%s: точный контракт, пустое body и signal', async approved => {
        const mock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({id: 9, status: approved ? 'APPROVED' : 'REJECTED'}))
        vi.stubGlobal('fetch', mock)
        const controller = new AbortController()
        await decideBooking(9, approved, 42, controller.signal)
        expect(mock).toHaveBeenCalledExactlyOnceWith(`/bookings/9?approved=${approved}`, {
            method: 'PATCH', headers: {'X-Sharer-User-Id': '42'}, signal: controller.signal
        })
        expect(mock.mock.calls[0][1]).not.toHaveProperty('body')
    })

    it('GET по id передаёт user snapshot и signal', async () => {
        const mock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({id: 9, status: 'APPROVED'}))
        vi.stubGlobal('fetch', mock)
        const controller = new AbortController()
        await expect(getBookingById(9, 42, controller.signal)).resolves.toMatchObject({id: 9})
        expect(mock).toHaveBeenCalledExactlyOnceWith('/bookings/9', {
            method: 'GET', headers: {'X-Sharer-User-Id': '42'}, signal: controller.signal
        })
    })

    it.each([400, 404, 500, 503])('PATCH/GET HTTP %s не разбирает неоднородное error body и не повторяется', async status => {
        const mock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(new Response('не JSON', {status})))
        vi.stubGlobal('fetch', mock)
        await expect(decideBooking(9, true, 42)).rejects.toMatchObject({status})
        await expect(getBookingById(9, 42)).rejects.toMatchObject({status})
        expect(mock).toHaveBeenCalledTimes(2)
    })

    it.each([{}, {id: null, status: null, booker: null, item: null}])('PATCH принимает nullable DTO %j', async body => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(body)))
        await expect(decideBooking(9, false, 42)).resolves.toEqual(body)
    })

    it.each([{id: 8}, {id: '9'}, {status: 'WAITING'}, {status: 'REJECTED'}, {status: 'UNKNOWN'}, []])(
        'PATCH отклоняет повреждённый/противоречивый DTO %j', async body => {
            vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(body)))
            await expect(decideBooking(9, true, 42)).rejects.toThrow('проверить ответ')
        })

    it('PATCH malformed JSON и network/abort не повторяются; GET отклоняет другой id', async () => {
        const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('не JSON'))
            .mockRejectedValueOnce(new TypeError('Offline'))
            .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
            .mockResolvedValueOnce(jsonResponse({id: 8}))
        vi.stubGlobal('fetch', mock)
        await expect(decideBooking(9, true, 42)).rejects.toThrow('проверить ответ')
        await expect(decideBooking(9, true, 42)).rejects.toThrow('Offline')
        await expect(decideBooking(9, true, 42)).rejects.toMatchObject({name: 'AbortError'})
        await expect(getBookingById(9, 42)).rejects.toThrow('Некорректный ответ')
        expect(mock).toHaveBeenCalledTimes(4)
    })
    it.each(['own', 'owner'] as const)('GET %s передаёт некратный offset без преобразования', async mode => {
        const mock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{}, {item: null, booker: {id: null}}]))
        vi.stubGlobal('fetch', mock)
        const controller = new AbortController()
        await expect(getBookings(42, mode, 'ALL', 3, 2, controller.signal)).resolves.toHaveLength(2)
        expect(mock).toHaveBeenCalledWith(`${mode === 'owner' ? '/bookings/owner' : '/bookings'}?state=ALL&from=3&size=2`, {
            method: 'GET', headers: {'X-Sharer-User-Id': '42'}, signal: controller.signal
        })
    })

    it.each([null, {}, [null], [{id: 1.2}], [{id: Number.MAX_SAFE_INTEGER + 1}],
        [{status: 'UNKNOWN'}], [{booker: []}], [{item: {name: 7}}], [{start: 123}]])('отклоняет некорректный GET response %j', async data => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(data)))
        await expect(getBookings(42, 'own', 'ALL', 0, 20)).rejects.toThrow('Некорректный ответ при загрузке')
    })

    it.each([400, 404, 500])('GET HTTP %s не зависит от error body', async status => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('не JSON', {status})))
        await expect(getBookings(42, 'owner', 'ALL', 0, 20)).rejects.toThrow(`HTTP ${status}`)
    })

    it('GET обрабатывает ошибку сети и неразбираемый JSON', async () => {
        const mock = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('Нет сети'))
            .mockResolvedValueOnce(new Response('не JSON', {status: 200}))
        vi.stubGlobal('fetch', mock)
        await expect(getBookings(42, 'own', 'ALL', 0, 20)).rejects.toThrow('Нет сети')
        await expect(getBookings(42, 'own', 'ALL', 0, 20)).rejects.toThrow('Некорректный ответ при загрузке')
    })
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('принимает nullable и отсутствующие поля BookingResponse', async () => {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
            id: null,
            status: null,
            booker: null
        }))
        vi.stubGlobal('fetch', fetchMock)

        await expect(createBooking(REQUEST, 42)).resolves.toEqual({
            id: null,
            status: null,
            booker: null
        })
    })

    it('отклоняет несовместимый success response', async () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
            id: '9',
            status: 'UNKNOWN'
        })))

        await expect(createBooking(REQUEST, 42)).rejects.toBeInstanceOf(BookingResponseError)
    })

    it('возвращает HTTP status без зависимости от error body', async () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('не JSON', {status: 404})))

        const error = await createBooking(REQUEST, 42).catch(caught => caught)
        expect(error).toBeInstanceOf(BookingHttpError)
        expect((error as BookingHttpError).status).toBe(404)
    })
})
