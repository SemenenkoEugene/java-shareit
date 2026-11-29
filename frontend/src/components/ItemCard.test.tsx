import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import ItemCard from './ItemCard'

const ITEM = {
    id: 7,
    name: 'Дрель',
    description: 'Аккумуляторная',
    available: true
}

describe('ItemCard booking action', () => {
    afterEach(cleanup)

    it('не позволяет бронирование без выбранного пользователя', () => {
        const onBook = vi.fn()
        render(<ItemCard item={ITEM} bookingDisabled onBook={onBook} />)

        const button = screen.getByRole('button', {name: 'Забронировать'})
        expect(button).toBeDisabled()
        fireEvent.click(button)
        expect(onBook).not.toHaveBeenCalled()
    })

    it('передаёт доступную вещь и кнопку при разрешённом действии', () => {
        const onBook = vi.fn()
        render(<ItemCard item={ITEM} bookingDisabled={false} onBook={onBook} />)

        const button = screen.getByRole('button', {name: 'Забронировать'})
        fireEvent.click(button)
        expect(onBook).toHaveBeenCalledWith(ITEM, button)
    })
})
