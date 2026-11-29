import type { Item } from '../types/Item'

interface ItemCardProps {
    item: Item
    bookingDisabled: boolean
    onBook: (item: Item, trigger: HTMLButtonElement) => void
}

function ItemCard({item, bookingDisabled, onBook}: ItemCardProps) {
    return (
        <article className="item-card">
            <h3>{item.name}</h3>
            <p>{item.description}</p>

            <p className={item.available ? 'available' : 'unavailable'}>
                {item.available ? 'Доступно' : 'Недоступно'}
            </p>

            <button
                className="booking-button"
                disabled={bookingDisabled || !item.available}
                onClick={event => onBook(item, event.currentTarget)}
            >
                Забронировать
            </button>
        </article>
    )
}

export default ItemCard
