import {useEffect, useRef, useState} from 'react'
import {createItem, getOwnerItems, ItemHttpError, updateItem} from '../api/itemApi'
import type {ItemMutationIntent, ItemRecoveryRegistry, ItemUnknownOutcome, ItemWriteRequest, ItemWriteState, OwnerItemResponse} from '../types/Item'
import ItemForm, {type ItemFormPhase} from './ItemForm'

const SIZE = 20
const UNKNOWN = 'Не удалось подтвердить результат сохранения. Сервер мог сохранить изменения. Обновите список перед новым действием; повторное создание может создать дубль.'
type Props = {
    userId: number | null
    registry: ItemRecoveryRegistry
    onWriteState: (userId: number, state: ItemWriteState) => void
}
type Query = {from: number, revision: number, manualFor: ItemUnknownOutcome[]}
type ListState = {revision: number, phase: 'loading' | 'idle' | 'ready' | 'error', rows: OwnerItemResponse[], error?: string}
type FormTarget = {item: OwnerItemResponse | null}
type FormState = {phase: ItemFormPhase, message: string | null}
type Operation = {controller: AbortController, intent: ItemMutationIntent}

function writeError(status: number, mode: ItemWriteRequest['mode']): string {
    if (status === 400) return 'Проверьте поля и параметры запроса (HTTP 400).'
    if (status === 403) return 'Изменение доступно только владельцу вещи (HTTP 403).'
    if (status === 404) return mode === 'create'
        ? 'Пользователь не найден (HTTP 404). Отмените форму и обновите список.'
        : 'Вещь не найдена (HTTP 404). Отмените форму и обновите список.'
    if (status === 409) return 'Конфликт сохранения (HTTP 409). Отмените форму и перечитайте данные перед новым действием.'
    return `Запрос отклонён (HTTP ${status}).`
}

export default function ItemManagement(props: Props) {
    return <section className="item-management" aria-labelledby="item-management-title">
        {props.userId === null ? <>
            <h2 id="item-management-title">Мои вещи</h2>
            <p role="status">Выберите пользователя для управления вещами</p>
            <button type="button" disabled>Добавить вещь</button>
        </> : <OwnerItems key={props.userId} {...props} userId={props.userId} />}
    </section>
}

function OwnerItems({userId, registry, onWriteState}: Props & {userId: number}) {
    const [query, setQuery] = useState<Query>({from: 0, revision: 0, manualFor: []})
    const [list, setList] = useState<ListState>({revision: 0, phase: 'loading', rows: []})
    const [form, setForm] = useState<FormTarget | null>(null)
    const activeForm = useRef<FormTarget | null>(null)
    const [formState, setFormState] = useState<FormState>({phase: 'editing', message: null})
    const [savedNotice, setSavedNotice] = useState<string | null>(null)
    const formPhase = useRef<FormState['phase']>('editing')
    const [unknowns, setUnknowns] = useState(() => registry.get(userId) ?? [])
    const unknownsRef = useRef(unknowns)
    const [checkedUnknowns, setCheckedUnknowns] = useState<ItemUnknownOutcome[]>([])
    const operation = useRef<Operation | null>(null)
    const getRequest = useRef<AbortController | null>(null)
    const listReady = useRef(false)
    const mounted = useRef(false)
    const heading = useRef<HTMLHeadingElement>(null)
    const opener = useRef<HTMLButtonElement | null>(null)
    const restoreFocus = useRef(false)

    const loading = list.revision !== query.revision || list.phase === 'loading'
    const ready = !loading && list.phase === 'ready'
    const rows = ready ? list.rows : []
    const unresolved = unknowns.filter(entry => !entry.acknowledged)
    const formBlocksNavigation = form !== null && !['success', 'unknown'].includes(formState.phase)
    const canStart = ready && form === null && unresolved.length === 0
    const canAcknowledge = ready && unresolved.length > 0
        && unresolved.every(entry => checkedUnknowns.includes(entry))
    const idCounts = new Map<number, number>()
    for (const row of rows) if (row.id != null) idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1)

    useEffect(() => {
        if (form !== null || !restoreFocus.current) return
        restoreFocus.current = false
        // Check availability after the close render updates disabled controls and removes the form.
        const target = opener.current?.isConnected && !opener.current.disabled
            ? opener.current : heading.current
        opener.current = null
        target?.focus()
    }, [form])

    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
            listReady.current = false
            getRequest.current?.abort()
            const pending = operation.current
            operation.current = null
            if (pending) {
                pending.controller.abort()
                registry.set(userId, [...(registry.get(userId) ?? []), {intent: pending.intent, acknowledged: false}])
                onWriteState(userId, 'changed')
            }
        }
        // One keyed owner's activation owns the operation lifetime, independently of GET revisions.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    useEffect(() => {
        const controller = new AbortController()
        getRequest.current = controller
        const current = () => mounted.current && getRequest.current === controller && !controller.signal.aborted
        async function load() {
            try {
                const data = await getOwnerItems(userId, query.from, SIZE, controller.signal)
                if (!current()) return
                listReady.current = true
                setList({revision: query.revision, phase: 'ready', rows: data})
                setCheckedUnknowns(query.manualFor)
            } catch (caught) {
                if (!current()) return
                listReady.current = false
                const message = caught instanceof ItemHttpError
                    ? `Не удалось загрузить вещи (HTTP ${caught.status}).`
                    : caught instanceof Error ? caught.message : 'Не удалось загрузить вещи.'
                setList({revision: query.revision, phase: 'error', rows: [], error: message})
            }
        }
        void load()
        return () => {
            controller.abort()
            if (getRequest.current === controller) getRequest.current = null
        }
    }, [userId, query])

    function changeList(from: number, manual = false) {
        if (activeForm.current !== null && !['success', 'unknown'].includes(formPhase.current)) return
        listReady.current = false
        getRequest.current?.abort()
        getRequest.current = null
        setQuery(previous => ({from, revision: previous.revision + 1,
            manualFor: manual ? [...unknownsRef.current] : []}))
    }

    function changeFormState(phase: FormState['phase'], message: string | null = null) {
        formPhase.current = phase
        setFormState({phase, message})
    }

    function rememberUnknown(intent: ItemMutationIntent) {
        const next = [...unknownsRef.current, {intent, acknowledged: false}]
        unknownsRef.current = next
        registry.set(userId, next)
        setUnknowns(next)
        onWriteState(userId, 'changed')
    }

    function openForm(item: OwnerItemResponse | null, trigger: HTMLButtonElement) {
        if (!canStart || !listReady.current || activeForm.current !== null || operation.current) return
        if (item !== null && (item.id == null || !Number.isSafeInteger(item.id) || idCounts.get(item.id) !== 1)) return
        const target = {item}
        activeForm.current = target
        opener.current = trigger
        changeFormState('editing')
        setForm(target)
    }

    function closeForm() {
        if (!mounted.current || activeForm.current === null) return
        const pending = operation.current
        operation.current = null
        if (pending) {
            pending.controller.abort()
            rememberUnknown(pending.intent)
        }
        activeForm.current = null
        restoreFocus.current = true
        setForm(null)
        changeFormState('editing')
        // A definite rejection cleared the old list at dispatch. Closing it allows a fresh read.
        if (!pending && list.phase === 'idle' && !unknownsRef.current.some(entry => !entry.acknowledged)) {
            changeList(query.from)
        }
    }

    async function submit(request: ItemWriteRequest, target: FormTarget) {
        if (!mounted.current || activeForm.current !== target || operation.current
            || !['editing', 'error'].includes(formPhase.current)
            || unknownsRef.current.some(entry => !entry.acknowledged)) return
        if (request.mode === 'edit' && (target.item?.id !== request.itemId || Object.keys(request.body).length === 0)) return
        const intent: ItemMutationIntent = {...request, userId}
        const pending = {controller: new AbortController(), intent}
        operation.current = pending // Synchronous guard, before React renders or any await.
        onWriteState(userId, 'pending')
        listReady.current = false
        getRequest.current?.abort()
        getRequest.current = null
        setList({revision: query.revision, phase: 'idle', rows: []})
        setSavedNotice(null)
        changeFormState('submitting', 'Сохранение вещи…')
        const current = () => mounted.current && operation.current === pending && !pending.controller.signal.aborted
        try {
            if (intent.mode === 'create') await createItem(intent.body, userId, pending.controller.signal)
            else await updateItem(intent.itemId, intent.body, userId, pending.controller.signal)
            if (!current()) return
            changeFormState('success')
            setSavedNotice(intent.mode === 'create'
                ? 'Вещь создана. Она может находиться на другой странице списка.' : 'Изменения сохранены.')
            onWriteState(userId, 'changed')
            changeList(intent.mode === 'create' ? 0 : query.from)
        } catch (caught) {
            if (!current()) return
            if (caught instanceof ItemHttpError && caught.status >= 400 && caught.status < 500) {
                changeFormState('error', writeError(caught.status, intent.mode))
            } else {
                rememberUnknown(intent)
                changeFormState('unknown', UNKNOWN)
            }
        } finally {
            if (current()) {
                operation.current = null
                onWriteState(userId, 'settled')
            }
        }
    }

    function acknowledgeRisk() {
        if (!canAcknowledge || !listReady.current || operation.current) return
        const next = unknownsRef.current.map(entry => ({...entry, acknowledged: true}))
        unknownsRef.current = next
        registry.set(userId, next)
        setUnknowns(next)
        activeForm.current = null
        setForm(null)
        changeFormState('editing')
        heading.current?.focus()
    }

    return <>
        <h2 id="item-management-title" tabIndex={-1} ref={heading}>Мои вещи</h2>
        <p>Владелец: пользователь #{userId}</p>
        {savedNotice && <p role="status">{savedNotice}</p>}
        {unknowns.length > 0 && <div className="item-recovery" aria-label="Неопределённые результаты сохранения">
            <p role="alert">{UNKNOWN}</p>
            <ul>{unknowns.map((entry, index) => <li key={index}>
                {entry.intent.mode === 'create' ? 'Создание вещи' : `Редактирование вещи #${entry.intent.itemId}`}:
                {' '}{entry.acknowledged ? 'риск нового действия подтверждён; исход прежней записи всё ещё неизвестен.' : 'исход неизвестен.'}
            </li>)}</ul>
            {unresolved.length > 0 && <>
                <p>Сначала вручную обновите список. Текущий снимок не доказывает завершения прежней транзакции.</p>
                <button type="button" disabled={loading || formBlocksNavigation}
                    onClick={() => changeList(0, true)}>Обновить список</button>
                <button type="button" disabled={!canAcknowledge || formBlocksNavigation}
                    onClick={acknowledgeRisk}>Понимаю риск, начать новое действие</button>
            </>}
        </div>}
        <div className="item-controls">
            <button type="button" disabled={!canStart}
                onClick={event => openForm(null, event.currentTarget)}>Добавить вещь</button>
        </div>
        {form && <ItemForm item={form.item} phase={formState.phase} message={formState.message}
            onSubmit={request => void submit(request, form)} onClose={closeForm} />}
        <div aria-busy={loading} aria-label="Список моих вещей">
            {loading && <p role="status">Загрузка вещей…</p>}
            {!loading && list.phase === 'error' && <div role="alert">
                <p>{list.error}</p>
                {savedNotice && <p>Запись сохранена, список не удалось обновить.</p>}
                <button type="button" disabled={formBlocksNavigation}
                    onClick={() => changeList(query.from, true)}>Повторить загрузку</button>
            </div>}
            {ready && <>
                <p role="status">{rows.length ? `На странице: ${rows.length}`
                    : query.from > 0 ? 'На этой странице нет вещей' : 'У вас пока нет вещей'}</p>
                <div className="items-grid">
                    {rows.map((item, index) => <article className="item-card owner-item" key={index}>
                        <h3>{item.name ?? 'Название не указано'}</h3>
                        {item.id != null && <p>Номер вещи: {item.id}</p>}
                        <p>{item.description ?? 'Описание не указано'}</p>
                        <p className={item.available === true ? 'available' : item.available === false ? 'unavailable' : undefined}>
                            {item.available === true ? 'Доступно' : item.available === false ? 'Недоступно' : 'Доступность неизвестна'}
                        </p>
                        <button type="button" disabled={!canStart || item.id == null || idCounts.get(item.id) !== 1}
                            aria-label={`Редактировать ${item.name ?? 'вещь'}, позиция ${query.from + index + 1}`}
                            onClick={event => openForm(item, event.currentTarget)}>Редактировать</button>
                    </article>)}
                </div>
            </>}
        </div>
        <div className="item-controls" aria-label="Страницы моих вещей">
            <button type="button" disabled={!ready || query.from === 0 || formBlocksNavigation}
                onClick={() => changeList(Math.max(0, query.from - SIZE))}>Назад</button>
            <button type="button" disabled={!ready || rows.length !== SIZE || formBlocksNavigation || query.from > 2147483647 - SIZE}
                onClick={() => changeList(query.from + SIZE)}>Далее</button>
            <button type="button" disabled={loading || formBlocksNavigation}
                onClick={() => changeList(0, true)}>Обновить</button>
        </div>
    </>
}
