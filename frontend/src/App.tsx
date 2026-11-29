function App() {
  const name: string = 'Велосипед'
  const description: string = 'Горный велосипед'
  const available: boolean = false

  return (
      <main>
        <h1>ShareIt</h1>
        <h2>Каталог вещей</h2>

        <article>
          <h3>{name}</h3>
          <p>{description}</p>
          <p>{available ? 'Доступно' : 'Недоступно'}</p>

          <button disabled={!available}>
            Забронировать
          </button>
        </article>
      </main>
  )
}

export default App