// src/calculations/monte-carlo.ts — projection by resampling daily returns (see trade-returns.ts).
// generateMonteCarloProjection is pure (no this refs).

export interface MonteCarloOptions {
    periods?: number
    simulations?: number
    /** Uniform numbers in [0, 1); tests pass a seeded source. */
    random?: () => number
}

export interface MonteCarloPercentiles {
    p10: number[]
    p25: number[]
    p50: number[]
    p75: number[]
    p90: number[]
}

export interface MonteCarloResult {
    labels: string[]
    percentiles: MonteCarloPercentiles
}

export function generateMonteCarloProjection(
    dailyReturns: number[] = [],
    { periods = 60, simulations = 400, random = Math.random }: MonteCarloOptions = {}
): MonteCarloResult | null {
    const returns = dailyReturns.filter(value => Number.isFinite(value));
    if (!returns.length || simulations < 1) return null;

    // One day at a time: every simulated account earns the return of a randomly drawn trade day.
    const equity = new Array<number>(simulations).fill(1);
    const percentilesList = [0.1, 0.25, 0.5, 0.75, 0.9] as const;
    const percentileSeries: number[][] = percentilesList.map(() => []);
    for (let day = 0; day < periods; day += 1) {
        for (let index = 0; index < simulations; index += 1) {
            const drawn = returns[Math.floor(random() * returns.length)];
            equity[index] *= 1 + Math.max(-0.95, Math.min(drawn, 5));
        }
        const sorted = [...equity].sort((a, b) => a - b);
        percentilesList.forEach((percentile, index) => {
            const target = (sorted.length - 1) * percentile;
            const lower = sorted[Math.floor(target)];
            const upper = sorted[Math.ceil(target)];
            percentileSeries[index].push(Number((lower + (upper - lower) * (target % 1)).toFixed(6)));
        });
    }

    return {
        labels: Array.from({ length: periods }, (_, idx) => `Day ${idx + 1}`),
        percentiles: {
            p10: percentileSeries[0],
            p25: percentileSeries[1],
            p50: percentileSeries[2],
            p75: percentileSeries[3],
            p90: percentileSeries[4]
        }
    };
}
