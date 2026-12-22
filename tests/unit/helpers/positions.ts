// Textbook positions with their maximum loss, worked out by hand (no fees).
import type { NormalizedLeg } from '@types-gl/leg'
import { leg, shares } from './legs'

export interface WorkedPosition { name: string; legs: NormalizedLeg[]; loss: number | 'unlimited' }

const shortShares = (price: number, quantity: number) => leg('STO', 'STOCK', null, price, quantity)

export const POSITIONS: WorkedPosition[] = [
    { name: 'Cash-Secured Put', loss: 9700, legs: [leg('STO', 'PUT', 100, 3)] },
    { name: 'Bull Put Spread', loss: 350, legs: [leg('STO', 'PUT', 100, 3), leg('BTO', 'PUT', 95, 1.5)] },
    { name: 'Bull Call Spread', loss: 150, legs: [leg('BTO', 'CALL', 100, 3), leg('STO', 'CALL', 105, 1.5)] },
    { name: 'Iron Condor', loss: 850, legs: [leg('BTO', 'PUT', 85, 0.4), leg('STO', 'PUT', 95, 1.2), leg('STO', 'CALL', 105, 1.2), leg('BTO', 'CALL', 110, 0.5)] },
    { name: 'Inverse Iron Butterfly', loss: 600, legs: [leg('STO', 'PUT', 90, 1), leg('BTO', 'PUT', 100, 4), leg('BTO', 'CALL', 100, 4), leg('STO', 'CALL', 110, 1)] },
    { name: 'Put Ratio Spread', loss: 8900, legs: [leg('BTO', 'PUT', 100, 4), leg('STO', 'PUT', 95, 2.5, 2)] },
    { name: 'Bear Call Ladder', loss: 400, legs: [leg('STO', 'CALL', 100, 4), leg('BTO', 'CALL', 105, 2), leg('BTO', 'CALL', 110, 1)] },
    { name: 'Bear Put Ladder', loss: 8600, legs: [leg('BTO', 'PUT', 100, 4), leg('STO', 'PUT', 95, 2), leg('STO', 'PUT', 90, 1)] },
    { name: 'Bull Put Ladder', loss: 400, legs: [leg('STO', 'PUT', 100, 4), leg('BTO', 'PUT', 95, 2), leg('BTO', 'PUT', 90, 1)] },
    { name: 'Jade Lizard', loss: 9200, legs: [leg('STO', 'PUT', 95, 2), leg('STO', 'CALL', 105, 2), leg('BTO', 'CALL', 108, 1)] },
    { name: 'Put Broken Wing', loss: 480, legs: [leg('BTO', 'PUT', 100, 4), leg('STO', 'PUT', 95, 2.5, 2), leg('BTO', 'PUT', 85, 0.8)] },
    { name: 'Short Call Butterfly', loss: 350, legs: [leg('STO', 'CALL', 95, 6), leg('BTO', 'CALL', 100, 3, 2), leg('STO', 'CALL', 105, 1.5)] },
    { name: 'Guts', loss: 300, legs: [leg('BTO', 'CALL', 95, 6.5), leg('BTO', 'PUT', 105, 6.5)] },
    { name: 'Diagonal Call Spread', loss: 600, legs: [leg('STO', 'CALL', 100, 3, 1, '2027-01-15'), leg('BTO', 'CALL', 105, 4, 1, '2027-02-19')] },
    { name: 'Covered Call', loss: 9800, legs: [shares('BTO', 100, 100), leg('STO', 'CALL', 105, 2)] },
    { name: 'Collar', loss: 550, legs: [shares('BTO', 100, 100), leg('BTO', 'PUT', 95, 2), leg('STO', 'CALL', 105, 1.5)] },
    { name: 'Protective Put', loss: 700, legs: [shares('BTO', 100, 100), leg('BTO', 'PUT', 95, 2)] },
    { name: 'Synthetic Long Stock', loss: 10020, legs: [leg('BTO', 'CALL', 100, 3), leg('STO', 'PUT', 100, 2.8)] },
    { name: 'Synthetic Put', loss: 300, legs: [shortShares(100, 100), leg('BTO', 'CALL', 100, 3)] },
    { name: 'Covered Short Straddle', loss: 19400, legs: [shares('BTO', 100, 100), leg('STO', 'CALL', 100, 3), leg('STO', 'PUT', 100, 3)] },
    { name: 'Call Ratio Spread', loss: 'unlimited', legs: [leg('BTO', 'CALL', 100, 4), leg('STO', 'CALL', 105, 2.5, 2)] },
    { name: 'Bull Call Ladder', loss: 'unlimited', legs: [leg('BTO', 'CALL', 100, 4), leg('STO', 'CALL', 105, 2), leg('STO', 'CALL', 110, 1)] },
    { name: 'Reverse Jade Lizard', loss: 'unlimited', legs: [leg('STO', 'CALL', 105, 2), leg('STO', 'PUT', 95, 2), leg('BTO', 'PUT', 92, 1)] },
    { name: 'Short Call', loss: 'unlimited', legs: [leg('STO', 'CALL', 105, 2)] },
    { name: 'Short Strangle', loss: 'unlimited', legs: [leg('STO', 'CALL', 105, 2), leg('STO', 'PUT', 95, 2)] }
]
