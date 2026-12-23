/** Seeded uniform numbers in [0, 1) (mulberry32), so every run draws the same ones. */
export function seededRandom(seed: number): () => number {
    let state = seed
    return () => {
        state = (state + 0x6D2B79F5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** Standard normal numbers (Box-Muller). */
export function seededNormal(seed: number): () => number {
    const random = seededRandom(seed)
    return () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

/** Trades whose return grows by `mean` a day with daily deviation `deviation`. */
export function simulateTrades(count: number, daysOf: (index: number) => number, mean: number, deviation: number, seed: number) {
    const normal = seededNormal(seed)
    return Array.from({ length: count }, (_, index) => {
        const days = daysOf(index)
        return { r: mean * days + deviation * Math.sqrt(days) * normal(), days }
    })
}
