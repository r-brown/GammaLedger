// src/calculations/reuse.ts — results used again within one redraw or report.
//
// The statistics, tables and charts of one redraw ask for the same trade again and again. While
// `reusingResults` runs, each result is worked out once. Nothing is kept afterwards, so an edit,
// a new price or a passed expiration always counts from the next redraw on. The work must be
// synchronous and must not change trades.

export interface ReuseContext {
    reusedResults?: Map<string, Map<unknown, unknown>> | null
}

export function reusingResults<T>(app: ReuseContext, work: () => T): T {
    if (app.reusedResults) return work()
    app.reusedResults = new Map()
    try {
        return work()
    } finally {
        app.reusedResults = null
    }
}

/** The result of `compute` for this trade or these legs: the earlier one inside `reusingResults`, else a new one. */
export function reused<T>(app: ReuseContext, name: string, subject: unknown, compute: () => T): T {
    if (!app.reusedResults) return compute()
    let results = app.reusedResults.get(name)
    if (!results) app.reusedResults.set(name, results = new Map())
    if (!results.has(subject)) results.set(subject, compute())
    return results.get(subject) as T
}
