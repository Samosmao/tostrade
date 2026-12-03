/**
 * How each AI model's vote compared with what the market then did.
 *
 * Only published signals are scored: a signal exists only when at least two models agreed, so a setup
 * every model turned down leaves no row and cannot be judged here.
 */
export interface ModelStats {
  label: string;
  /** Model id of the most recent vote that recorded one. */
  model: string | null;
  /** Closed signals where this model voted with the signal. */
  agreed: number;
  agreedWins: number;
  agreedLosses: number;
  /** Wins as a share of the signals it agreed with. */
  winRate: number | null;
  /** Closed signals where it voted WAIT or the other way. */
  disagreed: number;
  /** Of those, the ones that then hit the stop: it was right to hold back. */
  disagreedRight: number;
  /** Closed signals where it gave no answer (error or timeout). */
  noAnswer: number;
}

export interface ClosedSignalVotes {
  direction: string;
  /** TP1 / TP2 are wins, SL is a loss. Anything else is ignored. */
  status: string;
  votesJson: string;
}

type StoredVote = { label?: unknown; model?: unknown; vote?: unknown };

/** Rows may arrive in any order; pass newest first so `model` shows the one in use now. */
export function modelStats(rows: readonly ClosedSignalVotes[]): ModelStats[] {
  const byLabel = new Map<string, ModelStats>();
  for (const row of rows) {
    const won = row.status === 'TP1' || row.status === 'TP2';
    const lost = row.status === 'SL';
    if (!won && !lost) continue;
    let votes: StoredVote[] = [];
    try { const parsed = JSON.parse(row.votesJson) as unknown; if (Array.isArray(parsed)) votes = parsed as StoredVote[]; } catch { /* a broken row scores nothing */ }
    for (const v of votes) {
      const label = typeof v.label === 'string' && v.label.trim() ? v.label.trim() : null;
      if (!label) continue;
      let s = byLabel.get(label);
      if (!s) { s = { label, model: null, agreed: 0, agreedWins: 0, agreedLosses: 0, winRate: null, disagreed: 0, disagreedRight: 0, noAnswer: 0 }; byLabel.set(label, s); }
      if (s.model === null && typeof v.model === 'string' && v.model) s.model = v.model;
      if (v.vote === row.direction) { s.agreed++; if (won) s.agreedWins++; else s.agreedLosses++; }
      else if (v.vote === 'BUY' || v.vote === 'SELL' || v.vote === 'WAIT') { s.disagreed++; if (lost) s.disagreedRight++; }
      else s.noAnswer++;
    }
  }
  return [...byLabel.values()]
    .map((s) => ({ ...s, winRate: s.agreed ? Math.round((s.agreedWins / s.agreed) * 100) : null }))
    .sort((a, b) => b.agreed + b.disagreed - (a.agreed + a.disagreed) || a.label.localeCompare(b.label));
}
