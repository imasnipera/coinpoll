const SUIT_SYMBOLS: Record<string, string> = {
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
};

export function PlayingCard({
  rank,
  suit,
}: {
  rank: string;
  suit: 'S' | 'H' | 'D' | 'C';
}) {
  if (rank === '?') {
    return (
      <div className="w-16 h-24 sm:w-20 sm:h-28 rounded-xl border-2 border-[#8B5CF6]/50 bg-gradient-to-br from-[#1E1B4B] via-[#312E81] to-[#1E3A8A] flex items-center justify-center shadow-lg select-none">
        <div className="w-10 h-16 rounded-lg border border-white/20 flex items-center justify-center text-xs font-display font-bold text-white/70">
          CP
        </div>
      </div>
    );
  }

  const isRed = suit === 'H' || suit === 'D';
  const symbol = SUIT_SYMBOLS[suit] || '♠';

  return (
    <div className="w-16 h-24 sm:w-20 sm:h-28 rounded-xl border border-slate-200 bg-white text-slate-900 p-2 flex flex-col justify-between shadow-lg select-none">
      <div className={`text-xs sm:text-sm font-mono font-bold leading-none ${isRed ? 'text-red-600' : 'text-slate-900'}`}>
        <div>{rank}</div>
        <div>{symbol}</div>
      </div>
      <div className={`text-2xl sm:text-3xl text-center leading-none ${isRed ? 'text-red-600' : 'text-slate-900'}`}>
        {symbol}
      </div>
      <div className={`text-xs sm:text-sm font-mono font-bold leading-none self-end rotate-180 ${isRed ? 'text-red-600' : 'text-slate-900'}`}>
        {rank}
      </div>
    </div>
  );
}

const EUROPEAN_WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const RED_SET = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export function RouletteWheelVisual({
  landedNumber,
  spinning,
}: {
  landedNumber: number | null;
  spinning: boolean;
}) {
  const pocketCount = EUROPEAN_WHEEL_ORDER.length;
  const sliceDeg = 360 / pocketCount;

  const targetIndex =
    landedNumber !== null ? EUROPEAN_WHEEL_ORDER.indexOf(landedNumber) : 0;
  const targetRotation =
    landedNumber !== null ? 1080 - targetIndex * sliceDeg : 0;

  const color =
    landedNumber === null
      ? 'NONE'
      : landedNumber === 0
        ? 'GREEN'
        : RED_SET.has(landedNumber)
          ? 'RED'
          : 'BLACK';

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative w-56 h-56 sm:w-64 sm:h-64 flex items-center justify-center">
        {/* Top pointer */}
        <div className="absolute -top-2 left-1/2 -translate-x-1/2 z-20 w-0 h-0 border-l-[8px] border-l-transparent border-r-[8px] border-r-transparent border-t-[14px] border-t-amber-400 drop-shadow" />

        {/* Rotating SVG Wheel */}
        <svg
          viewBox="-110 -110 220 220"
          className={`w-full h-full drop-shadow-2xl transition-transform ${
            spinning ? 'duration-[1100ms] ease-out' : 'duration-700 ease-out'
          }`}
          style={{
            transform: `rotate(${spinning ? targetRotation + 720 : targetRotation}deg)`,
          }}
        >
          <circle cx="0" cy="0" r="106" fill="#0B0D12" stroke="#334155" strokeWidth="4" />
          {EUROPEAN_WHEEL_ORDER.map((num, i) => {
            const startAngle = ((i - 0.5) * sliceDeg - 90) * (Math.PI / 180);
            const endAngle = ((i + 0.5) * sliceDeg - 90) * (Math.PI / 180);
            const rOuter = 100;
            const rInner = 58;
            const x1 = Math.cos(startAngle) * rOuter;
            const y1 = Math.sin(startAngle) * rOuter;
            const x2 = Math.cos(endAngle) * rOuter;
            const y2 = Math.sin(endAngle) * rOuter;
            const x3 = Math.cos(endAngle) * rInner;
            const y3 = Math.sin(endAngle) * rInner;
            const x4 = Math.cos(startAngle) * rInner;
            const y4 = Math.sin(startAngle) * rInner;

            const fill =
              num === 0 ? '#10B981' : RED_SET.has(num) ? '#DC2626' : '#1E293B';

            const midAngle = (i * sliceDeg - 90) * (Math.PI / 180);
            const tx = Math.cos(midAngle) * 82;
            const ty = Math.sin(midAngle) * 82;

            return (
              <g key={num}>
                <path
                  d={`M ${x1} ${y1} A ${rOuter} ${rOuter} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 0 0 ${x4} ${y4} Z`}
                  fill={fill}
                  stroke="#0F172A"
                  strokeWidth="0.9"
                />
                <text
                  x={tx}
                  y={ty}
                  fill="#F8FAFC"
                  fontSize="7"
                  fontWeight="700"
                  fontFamily="monospace"
                  textAnchor="middle"
                  dominantBaseline="central"
                  transform={`rotate(${i * sliceDeg} ${tx} ${ty})`}
                >
                  {num}
                </text>
              </g>
            );
          })}
          <circle cx="0" cy="0" r="56" fill="#151922" stroke="#475569" strokeWidth="2" />
        </svg>

        {/* Center badge */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-24 h-24 rounded-full bg-[#0B0D12] border border-slate-700 flex flex-col items-center justify-center shadow-inner">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">
              {spinning ? 'Spinning' : 'Result'}
            </span>
            <span
              className={`font-mono text-2xl font-bold ${
                color === 'GREEN'
                  ? 'text-emerald-400'
                  : color === 'RED'
                    ? 'text-red-500'
                    : 'text-white'
              }`}
            >
              {landedNumber === null ? '—' : landedNumber}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const DIE_PIPS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 26],
    [72, 26],
    [28, 50],
    [72, 50],
    [28, 74],
    [72, 74],
  ],
};

export function DiceFaceSvg({
  value,
  accent = 'purple',
}: {
  value: number;
  accent?: 'purple' | 'blue' | 'emerald';
}) {
  const pips = DIE_PIPS[value] || DIE_PIPS[1];
  const borderCls =
    accent === 'emerald'
      ? 'border-emerald-400'
      : accent === 'blue'
        ? 'border-[#3B82F6]'
        : 'border-[#8B5CF6]';
  return (
    <div
      className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white text-slate-900 border-2 ${borderCls} shadow-lg flex items-center justify-center`}
    >
      <svg viewBox="0 0 100 100" className="w-full h-full">
        {pips.map(([cx, cy], idx) => (
          <circle key={idx} cx={cx} cy={cy} r="9" fill="#0F172A" />
        ))}
      </svg>
    </div>
  );
}

export function MinesGridWidget({
  revealed,
  mines,
  explodedTile,
  disabled,
  onPick,
}: {
  revealed: number[];
  mines?: number[];
  explodedTile: number | null;
  disabled: boolean;
  onPick: (tileIndex: number) => void;
}) {
  const revealedSet = new Set(revealed);
  const mineSet = new Set(mines || []);

  return (
    <div className="grid grid-cols-5 gap-2 sm:gap-2.5 max-w-sm mx-auto">
      {Array.from({ length: 25 }, (_, idx) => {
        const isSafe = revealedSet.has(idx);
        const isExploded = explodedTile === idx;
        const isMine = mineSet.has(idx);

        return (
          <button
            key={idx}
            type="button"
            disabled={disabled || isSafe || isMine || isExploded}
            onClick={() => onPick(idx)}
            className={`aspect-square rounded-xl border font-bold text-lg flex items-center justify-center transition-all select-none ${
              isExploded
                ? 'bg-red-600/30 border-red-500 text-red-400 scale-95'
                : isMine
                  ? 'bg-red-500/15 border-red-500/50 text-red-400'
                  : isSafe
                    ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400 shadow-inner'
                    : disabled
                      ? 'bg-slate-100 dark:bg-[#0B0D12] border-slate-200 dark:border-slate-800 opacity-70'
                      : 'bg-slate-100 dark:bg-[#0B0D12] border-slate-300 dark:border-slate-700 hover:border-[#8B5CF6] hover:bg-[#8B5CF6]/10 cursor-pointer active:scale-95'
            }`}
          >
            {isExploded || isMine ? '💣' : isSafe ? '💎' : ''}
          </button>
        );
      })}
    </div>
  );
}
