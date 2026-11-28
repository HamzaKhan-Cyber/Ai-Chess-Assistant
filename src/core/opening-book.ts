/**
 * Opening Book - Transposition-aware ECO and variation lookup for chess openings.
 * Maps normalized FEN placement strings directly to opening definitions in O(1) time.
 */

export interface OpeningInfo {
  eco: string;
  name: string;
  variation?: string;
}

/**
 * Common opening dictionary indexed by 8-rank board placement string.
 * This guarantees instant O(1) identification regardless of move order (transpositions).
 */
const OPENING_DATABASE: Record<string, OpeningInfo> = {
  // 1. e4
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'B00',
    name: "King's Pawn Opening",
  },
  // 1. e4 e5
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'C20',
    name: 'Open Game',
  },
  // 1. e4 e5 2. Nf3
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R': {
    eco: 'C40',
    name: "King's Knight Opening",
  },
  // 1. e4 e5 2. Nf3 Nc6
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R': {
    eco: 'C44',
    name: "King's Knight Game",
    variation: 'Normal Variation',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bb5 (Ruy Lopez)
  'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R': {
    eco: 'C60',
    name: 'Ruy Lopez',
    variation: 'Spanish Opening',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 (Ruy Lopez: Morphy Defense)
  'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R': {
    eco: 'C68',
    name: 'Ruy Lopez',
    variation: 'Morphy Defense',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 (Ruy Lopez: Berlin Defense)
  'r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R': {
    eco: 'C65',
    name: 'Ruy Lopez',
    variation: 'Berlin Defense',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bc4 (Italian Game)
  'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R': {
    eco: 'C50',
    name: 'Italian Game',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 (Giuoco Piano)
  'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R': {
    eco: 'C53',
    name: 'Italian Game',
    variation: 'Giuoco Piano',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 (Evans Gambit)
  'r1bqk1nr/pppp1ppp/2n5/2b1p3/1PB1P3/5N2/P1PP1PPP/RNBQK2R': {
    eco: 'C51',
    name: 'Evans Gambit',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 (Two Knights Defense)
  'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R': {
    eco: 'C55',
    name: 'Two Knights Defense',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 (Knight Attack)
  'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R': {
    eco: 'C57',
    name: 'Italian Game',
    variation: 'Knight Attack',
  },
  // 1. e4 e5 2. Nf3 Nc6 3. d4 (Scotch Game)
  'r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R': {
    eco: 'C45',
    name: 'Scotch Game',
  },
  // 1. e4 e5 2. f4 (King's Gambit)
  'rnbqkbnr/pppp1ppp/8/4p3/4PP2/8/PPPP2PP/RNBQKBNR': {
    eco: 'C30',
    name: "King's Gambit",
  },
  // 1. e4 e5 2. f4 exf4 (King's Gambit Accepted)
  'rnbqkbnr/pppp1ppp/8/8/4Pp2/8/PPPP2PP/RNBQKBNR': {
    eco: 'C33',
    name: "King's Gambit Accepted",
  },
  // 1. e4 e5 2. Nc3 (Vienna Game)
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR': {
    eco: 'C25',
    name: 'Vienna Game',
  },
  // 1. e4 e5 2. d4 exd4 3. c3 (Danish Gambit)
  'rnbqkbnr/pppp1ppp/8/8/3pP3/2P5/PP3PPP/RNBQKBNR': {
    eco: 'C21',
    name: 'Danish Gambit',
  },
  // 1. e4 c5 (Sicilian Defense)
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'B20',
    name: 'Sicilian Defense',
  },
  // 1. e4 c5 2. Nf3
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R': {
    eco: 'B27',
    name: 'Sicilian Defense',
    variation: 'Open Line',
  },
  // 1. e4 c5 2. c3 (Alapin Sicilian)
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/2P5/PP1P1PPP/RNBQKBNR': {
    eco: 'B22',
    name: 'Sicilian Defense',
    variation: 'Alapin Variation',
  },
  // 1. e4 c5 2. Nc3 (Closed Sicilian)
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/2N5/PPPP1PPP/R1BQKBNR': {
    eco: 'B23',
    name: 'Sicilian Defense',
    variation: 'Closed',
  },
  // 1. e4 e6 (French Defense)
  'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'C00',
    name: 'French Defense',
  },
  // 1. e4 e6 2. d4 d5 (French: Normal)
  'rnbqkbnr/ppp2ppp/4p3/3p4/3PP3/8/PPP2PPP/RNBQKBNR': {
    eco: 'C01',
    name: 'French Defense',
    variation: 'Main Line',
  },
  // 1. e4 c6 (Caro-Kann Defense)
  'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'B10',
    name: 'Caro-Kann Defense',
  },
  // 1. e4 c6 2. d4 d5 (Caro-Kann: Main Line)
  'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR': {
    eco: 'B12',
    name: 'Caro-Kann Defense',
    variation: 'Main Line',
  },
  // 1. e4 d5 (Scandinavian Defense)
  'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'B01',
    name: 'Scandinavian Defense',
  },
  // 1. e4 d6 (Pirc Defense)
  'rnbqkbnr/ppp1pppp/3p4/8/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'B07',
    name: 'Pirc Defense',
  },
  // 1. e4 Nf6 (Alekhine's Defense)
  'rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR': {
    eco: 'B02',
    name: "Alekhine's Defense",
  },
  // 1. d4 (Queen's Pawn Opening)
  'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR': {
    eco: 'A40',
    name: "Queen's Pawn Opening",
  },
  // 1. d4 d5 (Queen's Pawn Game)
  'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR': {
    eco: 'D00',
    name: "Queen's Pawn Game",
  },
  // 1. d4 d5 2. c4 (Queen's Gambit)
  'rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR': {
    eco: 'D06',
    name: "Queen's Gambit",
  },
  // 1. d4 d5 2. c4 dxc4 (Queen's Gambit Accepted)
  'rnbqkbnr/ppp1pppp/8/8/2pP4/8/PP2PPPP/RNBQKBNR': {
    eco: 'D20',
    name: "Queen's Gambit Accepted",
  },
  // 1. d4 d5 2. c4 e6 (Queen's Gambit Declined)
  'rnbqkbnr/ppp2ppp/4p3/3p4/2PP4/8/PP2PPPP/RNBQKBNR': {
    eco: 'D30',
    name: "Queen's Gambit Declined",
  },
  // 1. d4 d5 2. c4 c6 (Slav Defense)
  'rnbqkbnr/pp2pppp/2p5/3p4/2PP4/8/PP2PPPP/RNBQKBNR': {
    eco: 'D10',
    name: 'Slav Defense',
  },
  // 1. d4 d5 2. Bf4 (London System)
  'rnbqkbnr/ppp1pppp/8/3p4/3P1B2/8/PPP1PPPP/RN1QKBNR': {
    eco: 'D00',
    name: 'London System',
  },
  // 1. d4 Nf6 (Indian Defense)
  'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR': {
    eco: 'A45',
    name: 'Indian Defense',
  },
  // 1. d4 Nf6 2. c4 g6 (King's Indian Setup)
  'rnbqkb1r/pppppp1p/5np1/8/2PP4/8/PP2PPPP/RNBQKBNR': {
    eco: 'E60',
    name: "King's Indian Defense",
  },
  // 1. d4 Nf6 2. c4 e6 (East Indian)
  'rnbqkb1r/pppp1ppp/4pn2/8/2PP4/8/PP2PPPP/RNBQKBNR': {
    eco: 'E00',
    name: 'East Indian Defense',
  },
  // 1. d4 Nf6 2. c4 c5 3. d5 b5 (Benko Gambit)
  'rnbqkb1r/p2ppppp/5n2/1ppP4/2P5/8/PP2PPPP/RNBQKBNR': {
    eco: 'A57',
    name: 'Benko Gambit',
  },
  // 1. d4 f5 (Dutch Defense)
  'rnbqkbnr/ppppp1pp/8/5p2/3P4/8/PPP1PPPP/RNBQKBNR': {
    eco: 'A80',
    name: 'Dutch Defense',
  },
  // 1. c4 (English Opening)
  'rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR': {
    eco: 'A10',
    name: 'English Opening',
  },
  // 1. Nf3 (Réti Opening)
  'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R': {
    eco: 'A04',
    name: 'Réti Opening',
  },
  // 1. f4 (Bird's Opening)
  'rnbqkbnr/pppppppp/8/8/5P2/8/PPPPP1PP/RNBQKBNR': {
    eco: 'A02',
    name: "Bird's Opening",
  },
  // 1. b3 (Nimzo-Larsen Attack)
  'rnbqkbnr/pppppppp/8/8/8/1P6/P1PPPPPP/RNBQKBNR': {
    eco: 'A01',
    name: 'Nimzo-Larsen Attack',
  },
};

/**
 * Look up opening by board placement string.
 * Strips any full-FEN trailers (turn, castling, move numbers) to ensure match.
 */
export function getOpeningByPlacement(placement: string): OpeningInfo | null {
  if (!placement) return null;
  const normalized = placement.trim().split(/\s+/)[0];
  return OPENING_DATABASE[normalized] ?? null;
}

/**
 * Format opening information into a user-friendly label.
 * e.g. "B90 · Sicilian: Najdorf" or "C50 · Italian Game"
 */
export function formatOpeningLabel(opening: OpeningInfo | null): string | null {
  if (!opening) return null;
  if (opening.variation) {
    return `${opening.eco} · ${opening.name}: ${opening.variation}`;
  }
  return `${opening.eco} · ${opening.name}`;
}
