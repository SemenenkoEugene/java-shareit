import type {CreateItemRequest, Item, OwnerItemResponse, UpdateItemRequest} from '../types/Item'

export async function searchItems(text: string, userId: number, signal?: AbortSignal): Promise<Item[]> {
    const params = new URLSearchParams({
        text,
        from: '0',
        size: '20'
    })

    const response = await fetch(`/items/search?${params.toString()}`, {
        headers: {
            'X-Sharer-User-Id': String(userId)
        },
        signal
    })

    if (!response.ok) {
        throw new Error(`Ошибка загрузки вещей: HTTP ${response.status}`)
    }

    return await response.json() as Item[]
}

export class ItemHttpError extends Error {
    readonly status: number

    constructor(status: number) {
        super(`Запрос вещей завершился с HTTP ${status}.`)
        this.name = 'ItemHttpError'
        this.status = status
    }
}

function parseOwnerItem(value: unknown): OwnerItemResponse {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('Ожидался объект вещи')
    }
    const item = value as Record<string, unknown>
    if ((Object.hasOwn(item, 'id') && item.id !== null && !Number.isSafeInteger(item.id))
        || (Object.hasOwn(item, 'name') && item.name !== null && typeof item.name !== 'string')
        || (Object.hasOwn(item, 'description') && item.description !== null && typeof item.description !== 'string')
        || (Object.hasOwn(item, 'available') && item.available !== null && typeof item.available !== 'boolean')) {
        throw new Error('Некорректные поля вещи')
    }
    return item as OwnerItemResponse
}

export async function getOwnerItems(userId: number, from: number, size: number,
    signal?: AbortSignal): Promise<OwnerItemResponse[]> {
    const query = new URLSearchParams({from: String(from), size: String(size)})
    const response = await fetch(`/items?${query}`, {
        method: 'GET', headers: {'X-Sharer-User-Id': String(userId)}, signal
    })
    if (response.status !== 200) throw new ItemHttpError(response.status)
    try {
        const data: unknown = await response.json()
        if (!Array.isArray(data)) throw new Error('Ожидался массив вещей')
        return data.map(parseOwnerItem)
    } catch (cause) {
        throw new Error('Некорректный ответ при загрузке вещей.', {cause})
    }
}

export async function createItem(request: CreateItemRequest, userId: number,
    signal?: AbortSignal): Promise<OwnerItemResponse> {
    return writeItem('/items', 'POST', {
        name: request.name, description: request.description, available: request.available
    }, userId, signal)
}

export async function updateItem(itemId: number, request: UpdateItemRequest, userId: number,
    signal?: AbortSignal): Promise<OwnerItemResponse> {
    const body: UpdateItemRequest = {}
    if (request.name !== undefined) body.name = request.name
    if (request.description !== undefined) body.description = request.description
    if (request.available !== undefined) body.available = request.available
    if (Object.keys(body).length === 0) throw new Error('Нет изменений для сохранения')
    const item = await writeItem(`/items/${itemId}`, 'PATCH', body, userId, signal)
    if (item.id != null && item.id !== itemId) throw new Error('Ответ содержит другую вещь')
    return item
}

async function writeItem(path: string, method: 'POST' | 'PATCH', body: UpdateItemRequest,
    userId: number, signal?: AbortSignal): Promise<OwnerItemResponse> {
    const response = await fetch(path, {
        method, headers: {'Content-Type': 'application/json', 'X-Sharer-User-Id': String(userId)},
        body: JSON.stringify(body), signal
    })
    if (response.status !== 200) throw new ItemHttpError(response.status)
    try {
        return parseOwnerItem(await response.json())
    } catch (cause) {
        throw new Error('Не удалось проверить ответ сохранения вещи.', {cause})
    }
}
