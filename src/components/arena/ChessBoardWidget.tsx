import { useMemo, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { Flag, Handshake } from 'lucide-react';
import type { ArenaMatchItem } from '../../types/coinpoll';

interface ChessBoardWidgetProps {
  match: ArenaMatchItem;
  currentUserId: number;
  submitting: boolean;
  onMove: (from: string, to: string, promotion?: string) => void;
  onResign: () => void;
  onOfferDraw: () => void;
}

const PIECE_UNICODE: Record<string, string> = {
  wp: '♙',
  wn: '♘',
  wb: '♗',
  wr: '♖',
  wq: '♕',
  wk: '♔',
  bp: '♟',
  bn: '♞',
  bb: '♝',
  br: '♜',
  bq: '♛',
  bk: '♚',
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

export function ChessBoardWidget({
  match,
  currentUserId,
  submitting,
  onMove,
  onResign,
  onOfferDraw,
}: ChessBoardWidgetProps) {
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const fen: string = match.state?.fen || new Chess().fen();

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const myColor: 'w' | 'b' =
    match.mode === 'BOT'
      ? match.state?.playerColor === 'b'
        ? 'b'
        : 'w'
      : match.creator?.id === currentUserId
        ? 'w'
        : 'b';

  const isParticipant =
    match.creator?.id === currentUserId || match.opponent?.id === currentUserId;
  const isMyTurn = match.status === 'ACTIVE' && isParticipant && chess.turn() === myColor;

  const legalTargets = useMemo(() => {
    if (!selectedSquare || !isMyTurn) return new Set<string>();
    const moves = chess.moves({ square: selectedSquare, verbose: true });
    return new Set(moves.map((m) => m.to));
  }, [chess, selectedSquare, isMyTurn]);

  const displayRanks = myColor === 'b' ? [...RANKS].reverse() : RANKS;
  const displayFiles = myColor === 'b' ? [...FILES].reverse() : FILES;

  const lastMove = match.state?.lastMove as
    | { from: string; to: string; san: string }
    | null
    | undefined;
  const history: string[] = Array.isArray(match.state?.history) ? match.state.history : [];
  const drawOfferBy: number | null = match.state?.drawOfferBy ?? null;

  function handleSquareClick(sq: Square) {
    if (!isMyTurn || submitting) return;

    if (selectedSquare && legalTargets.has(sq)) {
      const piece = chess.get(selectedSquare);
      const isPromo =
        piece?.type === 'p' && ((piece.color === 'w' && sq[1] === '8') || (piece.color === 'b' && sq[1] === '1'));
      setSelectedSquare(null);
      onMove(selectedSquare, sq, isPromo ? 'q' : undefined);
      return;
    }

    const piece = chess.get(sq);
    if (piece && piece.color === myColor) {
      setSelectedSquare(sq === selectedSquare ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      {/* 8x8 Interactive Board */}
      <div className="lg:col-span-7 flex flex-col items-center">
        <div className="w-full max-w-[440px] aspect-square rounded-2xl overflow-hidden border-2 border-slate-700/80 shadow-2xl grid grid-cols-8 grid-rows-8 select-none">
          {displayRanks.map((rank, rIdx) =>
            displayFiles.map((file, fIdx) => {
              const sq = `${file}${rank}` as Square;
              const isLight = (rIdx + fIdx) % 2 === 0;
              const piece = chess.get(sq);
              const isSelected = selectedSquare === sq;
              const isLegal = legalTargets.has(sq);
              const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
              const isCheckedKing =
                chess.inCheck() && piece?.type === 'k' && piece.color === chess.turn();

              let bgClass = isLight
                ? 'bg-[#CBD5E1] dark:bg-[#2A3142]'
                : 'bg-[#64748B] dark:bg-[#171B26]';
              if (isLast) {
                bgClass = isLight ? 'bg-amber-300/60 dark:bg-amber-500/25' : 'bg-amber-400/50 dark:bg-amber-500/35';
              }
              if (isSelected) {
                bgClass = 'bg-[#8B5CF6]/70';
              }
              if (isCheckedKing) {
                bgClass = 'bg-red-500/75';
              }

              const glyph = piece ? PIECE_UNICODE[`${piece.color}${piece.type}`] : '';

              return (
                <button
                  key={sq}
                  type="button"
                  onClick={() => handleSquareClick(sq)}
                  className={`relative flex items-center justify-center text-3xl sm:text-4xl transition-colors ${bgClass} ${
                    isMyTurn ? 'cursor-pointer' : 'cursor-default'
                  }`}
                  aria-label={`Square ${sq}`}
                >
                  {glyph && (
                    <span
                      className={`leading-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.65)] ${
                        piece?.color === 'w' ? 'text-white' : 'text-slate-950 dark:text-[#090B10]'
                      }`}
                    >
                      {glyph}
                    </span>
                  )}

                  {isLegal && !piece && (
                    <span className="w-3 h-3 rounded-full bg-[#8B5CF6]/80 ring-2 ring-white/40" />
                  )}
                  {isLegal && piece && (
                    <span className="absolute inset-1 rounded-full border-2 border-[#8B5CF6] pointer-events-none" />
                  )}

                  {fIdx === 0 && (
                    <span className="absolute top-0.5 left-1 text-[9px] font-mono opacity-50">
                      {rank}
                    </span>
                  )}
                  {rIdx === 7 && (
                    <span className="absolute bottom-0.5 right-1 text-[9px] font-mono opacity-50">
                      {file}
                    </span>
                  )}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {/* Match Sidebar */}
      <div className="lg:col-span-5 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs text-slate-400">Your Side</div>
            <div className="font-display font-bold text-base text-slate-900 dark:text-white">
              {myColor === 'w' ? 'White (Moves First)' : 'Black'}
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-400">Turn Status</div>
            <div
              className={`text-xs font-semibold ${
                match.status !== 'ACTIVE'
                  ? 'text-slate-400'
                  : isMyTurn
                    ? 'text-emerald-500'
                    : 'text-amber-400'
              }`}
            >
              {match.status === 'WAITING'
                ? 'Waiting for opponent'
                : match.status !== 'ACTIVE'
                  ? 'Match Finished'
                  : isMyTurn
                    ? 'Your Turn'
                    : match.mode === 'BOT'
                      ? 'Bot thinking...'
                      : 'Opponent Turn'}
            </div>
          </div>
        </div>

        {chess.inCheck() && match.status === 'ACTIVE' && (
          <div className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/40 text-red-400 text-xs font-semibold">
            Check! Protect your King.
          </div>
        )}

        {drawOfferBy && drawOfferBy !== currentUserId && match.status === 'ACTIVE' && (
          <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 space-y-2">
            <div className="text-xs font-semibold text-amber-300">
              Your opponent offered a mutual draw (refunds both stakes).
            </div>
            <button
              type="button"
              onClick={onOfferDraw}
              disabled={submitting}
              className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Accept Draw &amp; Refund
            </button>
          </div>
        )}

        <div>
          <div className="text-xs font-medium text-slate-400 mb-2">Move History</div>
          <div className="h-36 overflow-y-auto p-3 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-mono space-y-1">
            {history.length === 0 ? (
              <span className="text-slate-400">No moves played yet.</span>
            ) : (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                {history.map((san, idx) => (
                  <div key={idx} className="text-slate-700 dark:text-slate-200">
                    <span className="text-slate-400 mr-1.5">
                      {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}.` : '...'}
                    </span>
                    {san}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {match.status === 'ACTIVE' && isParticipant && (
          <div className="flex flex-wrap gap-2 pt-1">
            {match.mode === 'PVP' && (
              <button
                type="button"
                disabled={submitting || drawOfferBy === currentUserId}
                onClick={onOfferDraw}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Handshake className="w-3.5 h-3.5" />
                {drawOfferBy === currentUserId ? 'Draw Offered' : 'Offer Draw'}
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={onResign}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
              Resign
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
