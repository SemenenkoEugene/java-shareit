import {type FormEvent, useEffect, useRef, useState} from 'react'
import type {ItemWriteRequest, OwnerItemResponse, UpdateItemRequest} from '../types/Item'

export type ItemFormPhase = 'editing' | 'submitting' | 'success' | 'error' | 'unknown'

interface Props {
    item: OwnerItemResponse | null
    phase: ItemFormPhase
    message: string | null
    onSubmit: (request: ItemWriteRequest) => void
    onClose: () => void
}

function textError(value: string, limit: number): string | null {
    // Java Pattern's ASCII whitespace and the stricter UI Unicode whitespace policy.
    if (!/[^\t\n\v\f\r ]/.test(value) || !value.trim()) return 'Введите непробельный текст.'
    if (Array.from(value).length > limit) return `Допустимо не более ${limit} символов.`
    return null
}

export default function ItemForm({item, phase, message, onSubmit, onClose}: Props) {
    const [name, setName] = useState(item?.name ?? '')
    const [description, setDescription] = useState(item?.description ?? '')
    const [available, setAvailable] = useState(item === null ? 'true'
        : item.available == null ? 'unknown' : String(item.available))
    const [touched, setTouched] = useState({name: false, description: false})
    const nameInput = useRef<HTMLInputElement>(null)
    const descriptionInput = useRef<HTMLTextAreaElement>(null)
    const locked = phase === 'submitting' || phase === 'success' || phase === 'unknown'
    const body: UpdateItemRequest = {}
    if (item === null || name !== (item.name ?? '')) body.name = name
    if (item === null || description !== (item.description ?? '')) body.description = description
    if (available !== 'unknown' && (item === null || (available === 'true') !== item.available)) {
        body.available = available === 'true'
    }
    const nameError = body.name !== undefined ? textError(name, 255) : null
    const descriptionError = body.description !== undefined ? textError(description, 512) : null
    const changed = Object.keys(body).length > 0

    useEffect(() => { nameInput.current?.focus() }, [])

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (locked || !changed) return
        if (nameError || descriptionError) {
            setTouched({name: true, description: true})
            if (nameError) nameInput.current?.focus()
            else descriptionInput.current?.focus()
            return
        }
        if (item === null) {
            onSubmit({mode: 'create', body: {name, description, available: available === 'true'}})
        } else if (item.id != null && Number.isSafeInteger(item.id)) {
            onSubmit({mode: 'edit', itemId: item.id, body})
        }
    }

    return <form className="item-form" aria-labelledby="item-form-title" aria-busy={phase === 'submitting'}
        onSubmit={submit} noValidate onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); onClose() }
        }}>
        <h3 id="item-form-title">{item === null ? 'Добавить вещь' : `Редактировать вещь #${item.id}`}</h3>
        <label htmlFor="item-name">Название</label>
        <input id="item-name" ref={nameInput} value={name} disabled={locked} required={item === null || body.name !== undefined}
            aria-invalid={touched.name && !!nameError}
            aria-describedby={`item-name-help${touched.name && nameError ? ' item-name-error' : ''}`}
            onBlur={() => setTouched(previous => ({...previous, name: true}))}
            onChange={event => setName(event.target.value)} />
        <p id="item-name-help">До 255 символов.</p>
        {touched.name && nameError && <p id="item-name-error" role="alert">{nameError}</p>}
        <label htmlFor="item-description">Описание</label>
        <textarea id="item-description" ref={descriptionInput} rows={4} value={description} disabled={locked}
            required={item === null || body.description !== undefined}
            aria-invalid={touched.description && !!descriptionError}
            aria-describedby={`item-description-help${touched.description && descriptionError ? ' item-description-error' : ''}`}
            onBlur={() => setTouched(previous => ({...previous, description: true}))}
            onChange={event => setDescription(event.target.value)} />
        <p id="item-description-help">До 512 символов; переносы строк сохраняются.</p>
        {touched.description && descriptionError && <p id="item-description-error" role="alert">{descriptionError}</p>}
        <label htmlFor="item-available">Доступность для новых бронирований</label>
        <select id="item-available" value={available} disabled={locked} required={item === null}
            onChange={event => setAvailable(event.target.value)}>
            {item !== null && item.available == null && <option value="unknown">Неизвестно (не менять)</option>}
            <option value="true">Доступно</option>
            <option value="false">Недоступно</option>
        </select>
        <p>Изменение доступности не отменяет существующие бронирования.</p>
        {message && <p role={phase === 'error' || phase === 'unknown' ? 'alert' : 'status'}>{message}</p>}
        <div className="item-controls">
            <button type="submit" disabled={locked || !changed || !!nameError || !!descriptionError}>
                {item === null ? 'Создать' : 'Сохранить'}
            </button>
            <button type="button" onClick={onClose}>{phase === 'success' || phase === 'unknown' ? 'Закрыть' : 'Отмена'}</button>
        </div>
    </form>
}
