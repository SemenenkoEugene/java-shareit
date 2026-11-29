import type {User} from '../types/User'

const INVALID_RESPONSE_MESSAGE = 'Некорректный ответ при загрузке пользователей'

function isNullableString(value: unknown): value is string | null {
    return typeof value === 'string' || value === null
}

function parseUsers(value: unknown): User[] {
    if (!Array.isArray(value)) {
        throw new Error(INVALID_RESPONSE_MESSAGE)
    }

    return value.map(candidate => {
        if (typeof candidate !== 'object' || candidate === null) {
            throw new Error(INVALID_RESPONSE_MESSAGE)
        }

        const {id, name, email} = candidate as Record<string, unknown>
        if (!Number.isSafeInteger(id) || !isNullableString(name) || !isNullableString(email)) {
            throw new Error(INVALID_RESPONSE_MESSAGE)
        }

        return {id: id as number, name, email}
    })
}

export async function getUsers(signal?: AbortSignal): Promise<User[]> {
    const response = await fetch('/users', {signal})

    if (!response.ok) {
        throw new Error(`Ошибка загрузки пользователей: HTTP ${response.status}`)
    }

    try {
        return parseUsers(await response.json())
    } catch (error) {
        if (error instanceof Error && error.message === INVALID_RESPONSE_MESSAGE) {
            throw error
        }
        throw new Error(INVALID_RESPONSE_MESSAGE, {cause: error})
    }
}
