import {afterEach, describe, expect, it, vi} from 'vitest'
import {BookingHttpError, BookingResponseError, createBooking, getBookings} from './bookingApi'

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
