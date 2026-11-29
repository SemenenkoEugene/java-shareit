import type {Item} from '../types/Item'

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
