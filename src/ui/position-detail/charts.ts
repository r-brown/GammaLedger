// The small charts of the detail panel.

import type { EarningsSurprise } from '../../types/integrations.js'

export function buildSparklineSVG(dataPoints: number[]): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg') as SVGSVGElement
  svg.setAttribute('viewBox', '0 0 120 20')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.style.cssText = 'width:100%;height:20px;display:block'
  const pts = dataPoints.slice(-10)
  if (pts.length < 2) return svg
  const minV = Math.min(...pts)
  const maxV = Math.max(...pts)
  const range = maxV - minV || 1
  const pad = 2
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * 120
    const y = 20 - pad - ((v - minV) / range) * (20 - 2 * pad)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  const polyline = document.createElementNS(ns, 'polyline')
  polyline.setAttribute('points', coords)
  polyline.setAttribute('fill', 'none')
  polyline.setAttribute('stroke', 'rgba(33,128,141,0.7)')
  polyline.setAttribute('stroke-width', '1.5')
  polyline.setAttribute('stroke-linejoin', 'round')
  svg.appendChild(polyline)
  return svg
}

/** Estimate and result per quarter, the oldest on the left. */
export function buildEarningsDotPlot(quarters: EarningsSurprise[]): SVGSVGElement {
  const earnings = [...quarters].sort((a, b) => a.period.localeCompare(b.period))
  const ns = 'http://www.w3.org/2000/svg'
  const N = earnings.length
  const W = Math.max(240, N * 68)
  const H = 118
  const chartTop = 8
  const chartBottom = 75
  const chartH = chartBottom - chartTop

  // Y scale — all actual + estimate values
  const allVals: number[] = []
  for (const q of earnings) {
    if (q.actual !== null) allVals.push(q.actual)
    if (q.estimate !== null) allVals.push(q.estimate)
  }
  if (allVals.length === 0) allVals.push(0, 1)
  let yMin = Math.min(...allVals)
  let yMax = Math.max(...allVals)
  const yRange = yMax - yMin || Math.abs(yMax) * 0.4 || 1
  yMin -= yRange * 0.28
  yMax += yRange * 0.28

  function yPos(val: number): number {
    return chartBottom - ((val - yMin) / (yMax - yMin)) * chartH
  }

  function xPos(i: number): number {
    return N === 1 ? W / 2 : 34 + (i / (N - 1)) * (W - 68)
  }

  const svg = document.createElementNS(ns, 'svg') as SVGSVGElement
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  svg.style.cssText = 'width:100%;height:auto;display:block;overflow:visible'

  // Subtle horizontal grid lines
  for (let gi = 0; gi <= 3; gi++) {
    const gy = chartTop + (gi / 3) * chartH
    const line = document.createElementNS(ns, 'line')
    line.setAttribute('x1', '10')
    line.setAttribute('x2', String(W - 10))
    line.setAttribute('y1', gy.toFixed(1))
    line.setAttribute('y2', gy.toFixed(1))
    line.style.stroke = 'var(--color-border, #e2e8f0)'
    line.setAttribute('stroke-width', '0.8')
    svg.appendChild(line)
  }

  for (let i = 0; i < N; i++) {
    const q = earnings[i]
    const x = xPos(i)
    const surprise = q.surprisePercent ?? 0
    const fillColor = surprise > 0 ? '#16a34a' : surprise < 0 ? '#dc2626' : '#94a3b8'
    const labelColor = fillColor

    // Dashed connector between estimate and actual
    if (q.actual !== null && q.estimate !== null) {
      const yA = yPos(q.actual)
      const yE = yPos(q.estimate)
      const conn = document.createElementNS(ns, 'line')
      conn.setAttribute('x1', x.toFixed(1))
      conn.setAttribute('x2', x.toFixed(1))
      conn.setAttribute('y1', Math.min(yA, yE).toFixed(1))
      conn.setAttribute('y2', Math.max(yA, yE).toFixed(1))
      conn.setAttribute('stroke', fillColor)
      conn.setAttribute('stroke-width', '1.5')
      conn.setAttribute('stroke-dasharray', '3,2')
      conn.setAttribute('opacity', '0.45')
      svg.appendChild(conn)
    }

    // Estimate — hollow circle (draw first so actual renders on top)
    if (q.estimate !== null) {
      const yE = yPos(q.estimate)
      const circ = document.createElementNS(ns, 'circle')
      circ.setAttribute('cx', x.toFixed(1))
      circ.setAttribute('cy', yE.toFixed(1))
      circ.setAttribute('r', '4.9')
      circ.style.fill = 'var(--color-surface, #fff)'
      circ.setAttribute('stroke', '#94a3b8')
      circ.setAttribute('stroke-width', '1.5')
      svg.appendChild(circ)
    }

    // Actual — filled circle
    if (q.actual !== null) {
      const yA = yPos(q.actual)
      const circ = document.createElementNS(ns, 'circle')
      circ.setAttribute('cx', x.toFixed(1))
      circ.setAttribute('cy', yA.toFixed(1))
      circ.setAttribute('r', '5.25')
      circ.setAttribute('fill', fillColor)
      svg.appendChild(circ)
    }

    // Quarter label  e.g. "Q1'25"
    const periodLbl = document.createElementNS(ns, 'text')
    periodLbl.setAttribute('x', x.toFixed(1))
    periodLbl.setAttribute('y', String(chartBottom + 14))
    periodLbl.setAttribute('text-anchor', 'middle')
    periodLbl.setAttribute('font-size', '7.5')
    periodLbl.style.fill = 'var(--color-text-secondary, #64748b)'
    periodLbl.textContent = `Q${q.quarter}'${String(q.year).slice(-2)}`
    svg.appendChild(periodLbl)

    // Beat / Miss label
    if (q.surprisePercent !== null) {
      const bmLbl = document.createElementNS(ns, 'text')
      bmLbl.setAttribute('x', x.toFixed(1))
      bmLbl.setAttribute('y', String(chartBottom + 25))
      bmLbl.setAttribute('text-anchor', 'middle')
      bmLbl.setAttribute('font-size', '7')
      bmLbl.setAttribute('font-weight', 'bold')
      bmLbl.setAttribute('fill', labelColor)
      bmLbl.textContent = surprise > 0 ? 'Beat' : surprise < 0 ? 'Miss' : 'Met'
      svg.appendChild(bmLbl)

      // Dollar difference below beat/miss
      if (q.actual !== null && q.estimate !== null) {
        const diff = Math.round((q.actual - q.estimate) * 100) / 100
        const sign = diff > 0 ? '+' : diff < 0 ? '−' : ''
        const diffLbl = document.createElementNS(ns, 'text')
        diffLbl.setAttribute('x', x.toFixed(1))
        diffLbl.setAttribute('y', String(chartBottom + 35))
        diffLbl.setAttribute('text-anchor', 'middle')
        diffLbl.setAttribute('font-size', '6.5')
        diffLbl.setAttribute('fill', labelColor)
        diffLbl.textContent = `${sign}$${Math.abs(diff).toFixed(2)}`
        svg.appendChild(diffLbl)
      }
    }
  }

  return svg
}
