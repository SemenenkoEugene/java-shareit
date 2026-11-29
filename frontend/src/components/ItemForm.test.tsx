import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import ItemForm from './ItemForm'
import type {OwnerItemResponse} from '../types/Item'

afterEach(cleanup)
const snapshot = {id: 8, name: 'Дрель', description: 'Описание', available: true}
const name = () => screen.getByRole('textbox', {name: 'Название'})
const description = () => screen.getByRole('textbox', {name: 'Описание'})
const available = () => screen.getByRole('combobox', {name: 'Доступность для новых бронирований'})
const change = (element: HTMLElement, value: string) => fireEvent.change(element, {target: {value}})
function setup(item: OwnerItemResponse | null = null) {
    const submit = vi.fn(), close = vi.fn()
    const view = render(<ItemForm item={item} phase="editing" message={null} onSubmit={submit} onClose={close} />)
    return {...view, submit, close}
}

describe('ItemForm FE-ITEM-009..014/017/029..031', () => {
    it('create: controlled пустые required поля, true; заполнение не отправляет запрос', () => {
        const {submit} = setup()
        expect(name()).toHaveValue('')
        expect(name()).toHaveFocus()
        expect(description()).toHaveValue('')
        expect(name()).toBeRequired()
        expect(description()).toBeRequired()
        expect(available()).toHaveValue('true')
        expect(screen.getByRole('button', {name: 'Создать'})).toBeDisabled()
        change(name(), 'Вещь')
        change(description(), 'Текст')
        change(available(), 'false')
        expect(available()).toHaveValue('false')
        expect(submit).not.toHaveBeenCalled()
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledExactlyOnceWith({mode: 'create', body: {name: 'Вещь', description: 'Текст', available: false}})
    })

    it.each([
        ['name', '', false], ['name', ' \t\r\n\v\f ', false], ['name', '\u2003\u00a0', false],
        ['description', '', false], ['description', '\t \n', false], ['description', '\u2003', false],
        ['name', '😀'.repeat(254), true], ['name', '😀'.repeat(255), true], ['name', '😀'.repeat(256), false],
        ['description', '😀'.repeat(511), true], ['description', '😀'.repeat(512), true], ['description', '😀'.repeat(513), false]
    ].map(([field, value, valid]) => ({field: String(field), value: String(value), valid: Boolean(valid), length: Array.from(String(value)).length})))('валидация $field: $length code points, valid=$valid', ({field, value, valid}) => {
        const {submit} = setup()
        change(name(), 'Название')
        change(description(), 'Текст')
        const input = field === 'name' ? name() : description()
        change(input, value)
        fireEvent.submit(screen.getByRole('form'))
        if (valid) {
            expect(submit).toHaveBeenCalledTimes(1)
            expect(submit.mock.calls[0][0].body[field]).toBe(value)
        } else {
            expect(submit).not.toHaveBeenCalled()
            expect(input).toHaveFocus()
            expect(input).toHaveAttribute('aria-invalid', 'true')
            expect(input).toHaveAccessibleDescription(/Введите непробельный текст|Допустимо не более/)
            expect(screen.getByRole('button', {name: 'Создать'})).toBeDisabled()
        }
    })

    it('оба неверных поля: focus на первом, ошибки связаны с полями', () => {
        setup()
        description().focus()
        fireEvent.submit(screen.getByRole('form'))
        expect(name()).toHaveFocus()
        expect(name()).toHaveAccessibleDescription(/Введите непробельный текст/)
        expect(description()).toHaveAccessibleDescription(/Введите непробельный текст/)
    })

    it('не обрезает пробелы/переносы и HTML-подобный текст', () => {
        const {submit} = setup()
        change(name(), '  <b>Дрель</b>  ')
        change(description(), '  Первая\nВторая <script>alert(1)</script>  ')
        fireEvent.keyDown(description(), {key: 'Enter'})
        expect(submit).not.toHaveBeenCalled()
        fireEvent.submit(screen.getByRole('form'))
        expect(submit.mock.calls[0][0].body).toEqual({name: '  <b>Дрель</b>  ', description: '  Первая\nВторая <script>alert(1)</script>  ', available: true})
    })

    it.each([
        {name: 'Новое'}, {description: 'Новое описание'}, {available: false},
        {name: 'Новое', description: 'Новый текст', available: false}
    ])('edit dirty PATCH %j без неизменённых/null полей', body => {
        const {submit} = setup(snapshot)
        expect(name()).toHaveValue(snapshot.name)
        expect(description()).toHaveValue(snapshot.description)
        expect(available()).toHaveValue('true')
        if ('name' in body) change(name(), body.name!)
        if ('description' in body) change(description(), body.description!)
        if ('available' in body) change(available(), String(body.available))
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledExactlyOnceWith({mode: 'edit', itemId: 8, body})
    })

    it('false -> true и возврат изменений к snapshot блокирует PATCH {}', () => {
        const {submit} = setup({...snapshot, available: false})
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).not.toHaveBeenCalled()
        change(name(), 'Изменённое')
        change(name(), snapshot.name)
        change(available(), 'true')
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledExactlyOnceWith({mode: 'edit', itemId: 8, body: {available: true}})
        change(available(), 'false')
        expect(screen.getByRole('button', {name: 'Сохранить'})).toBeDisabled()
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledTimes(1)
    })

    it.each([{id: 8}, {id: 8, name: null, description: null, available: null}])('nullable snapshot %j не превращается в dirty пустые строки/false', item => {
        const {submit} = setup(item)
        expect(name()).toHaveValue('')
        expect(description()).toHaveValue('')
        expect(available()).toHaveValue('unknown')
        expect(name()).not.toBeRequired()
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).not.toHaveBeenCalled()
        change(name(), 'Новое')
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledExactlyOnceWith({mode: 'edit', itemId: 8, body: {name: 'Новое'}})
    })

    it('nullable text не валидируется при явном выборе false', () => {
        const {submit} = setup({id: 8, name: null, description: null, available: null})
        change(available(), 'false')
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledExactlyOnceWith({mode: 'edit', itemId: 8, body: {available: false}})
    })

    it('dirty blank edit блокируется; нетронутый старый длинный текст не блокирует другое поле', () => {
        const {submit} = setup({...snapshot, description: '😀'.repeat(513)})
        change(name(), ' ')
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).not.toHaveBeenCalled()
        change(name(), 'Новое')
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledExactlyOnceWith({mode: 'edit', itemId: 8, body: {name: 'Новое'}})
    })

    it.each([
        {field: 'Название', length: 255, valid: true}, {field: 'Название', length: 256, valid: false},
        {field: 'Описание', length: 512, valid: true}, {field: 'Описание', length: 513, valid: false}
    ])('edit $field: dirty Unicode $length code points, valid=$valid', ({field, length, valid}) => {
        const {submit} = setup(snapshot)
        const input = screen.getByRole('textbox', {name: field})
        change(input, '😀'.repeat(length))
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).toHaveBeenCalledTimes(valid ? 1 : 0)
        if (!valid) {
            expect(input).toHaveFocus()
            expect(input).toHaveAccessibleDescription(/Допустимо не более/)
        }
    })

    it.each(['submitting', 'success', 'unknown'] as const)('%s блокирует поля, submit и программный submit; закрытие доступно', phase => {
        const submit = vi.fn(), close = vi.fn()
        render(<ItemForm item={snapshot} phase={phase} message="Сообщение" onSubmit={submit} onClose={close} />)
        expect(name()).toBeDisabled()
        expect(description()).toBeDisabled()
        expect(available()).toBeDisabled()
        expect(screen.getByRole('button', {name: 'Сохранить'})).toBeDisabled()
        expect(screen.getByRole('form')).toHaveAttribute('aria-busy', String(phase === 'submitting'))
        fireEvent.submit(screen.getByRole('form'))
        expect(submit).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', {name: phase === 'submitting' ? 'Отмена' : 'Закрыть'}))
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('Escape отменяет, Enter textarea не submit; inline не имеет modal role/focus trap', () => {
        const {submit, close} = setup()
        description().focus()
        fireEvent.keyDown(description(), {key: 'Enter'})
        expect(submit).not.toHaveBeenCalled()
        fireEvent.keyDown(description(), {key: 'Tab', shiftKey: true})
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        fireEvent.keyDown(description(), {key: 'Escape'})
        expect(close).toHaveBeenCalledTimes(1)
    })
})
