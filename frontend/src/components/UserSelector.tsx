import type {User} from '../types/User'

export type UsersStatus = 'loading' | 'empty' | 'error' | 'ready'

interface UserSelectorProps {
    users: User[]
    status: UsersStatus
    error: string | null
    selectedUserId: number | null
    onSelect: (userId: number) => void
    onRetry: () => void
}

function primaryLabel(user: User): string {
    return user.name?.trim() || user.email?.trim() || `Пользователь #${user.id}`
}

function displayLabel(user: User): string {
    const primary = primaryLabel(user)
    const email = user.email?.trim()
    return email && email !== primary ? `${primary} — ${email}` : primary
}

function UserSelector({
    users,
    status,
    error,
    selectedUserId,
    onSelect,
    onRetry
}: UserSelectorProps) {
    if (status === 'loading') {
        return <p>Загрузка пользователей...</p>
    }

    if (status === 'empty') {
        return <p>Пользователи не найдены</p>
    }

    if (status === 'error') {
        return (
            <div>
                <p className="unavailable">{error}</p>
                <button type="button" onClick={onRetry}>Повторить загрузку</button>
            </div>
        )
    }

    const sortedUsers = [...users].sort((left, right) =>
        primaryLabel(left).localeCompare(primaryLabel(right), 'ru') || left.id - right.id
    )

    return (
        <div className="user-selector">
            <label htmlFor="current-user">Текущий пользователь (только для разработки)</label>
            <select
                id="current-user"
                value={selectedUserId ?? ''}
                onChange={event => onSelect(Number(event.target.value))}
            >
                <option value="" disabled>Выберите пользователя</option>
                {sortedUsers.map(user => (
                    <option key={user.id} value={user.id}>{displayLabel(user)}</option>
                ))}
            </select>
            {selectedUserId === null && <p>Выберите пользователя для поиска</p>}
        </div>
    )
}

export default UserSelector
