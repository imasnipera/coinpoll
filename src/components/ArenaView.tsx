import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Bomb,
  Bot,
  CheckCircle2,
  Coins,
  Crown,
  Dice5,
  Dices,
  Flame,
  Hand,
  Lock,
  Radio,
  RefreshCw,
  ShieldAlert,
  Spade,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, getSessionToken } from '../lib/api';
import { formatCoins, formatDateTime } from '../lib/format';
import type {
  ArenaGameType,
  ArenaMatchItem,
  ArenaMode,
  AuthUser,
  WalletSummary,
} from '../types/coinpoll';
import { CoinIcon, UserAvatar } from './BrandMark';
import {
  DiceFaceSvg,
  MinesGridWidget,
  PlayingCard,
  RouletteWheelVisual,
} from './arena/ArenaGameVisuals';
import { ChessBoardWidget } from './arena/ChessBoardWidget';

interface ArenaViewProps {
  currentUser: AuthUser;
  onWalletUpdate: (wallet: WalletSummary) => void;
  onRefreshCurrentUser: () => void;
  onBackHome: () => void;
}

const STAKE_PRESETS = ['1000', '5000', '25000', '100000', '250000', '500000', '1000000', '5000000'];

const GAME_TABS: Array<{ id: ArenaGameType; label: string; subtitle: string }> = [
  { id: 'ROULETTE', label: 'Roulette', subtitle: '2x · 36x' },
  { id: 'BLACKJACK', label: 'Blackjack', subtitle: '2x · 2.5x' },
  { id: 'CHESS', label: 'Chess', subtitle: '2x Duel' },
  { id: 'MINES', label: 'Mines', subtitle: '1.1x – 25x+' },
  { id: 'DICE', label: 'Dice Duel', subtitle: '2x · 5x' },
  { id: 'HILO', label: 'Hi-Lo Card', subtitle: '2x Card' },
  { id: 'RPS', label: 'Rock Paper Scissors', subtitle: '2x Throw' },
  { id: 'COINFLIP', label: 'Coin Flip', subtitle: '2x 50/50' },
];

export function ArenaView({
  currentUser,
  onWalletUpdate,
  onRefreshCurrentUser,
  onBackHome,
}: ArenaViewProps) {
  const [game, setGame] = useState<ArenaGameType>('ROULETTE');
  const [mode, setMode] = useState<ArenaMode>('BOT');
  const [stake, setStake] = useState('25000');

  // Game-specific choices
  const [rouletteBet, setRouletteBet] = useState<'RED' | 'BLACK' | 'EVEN' | 'ODD' | 'LOW' | 'HIGH' | 'GREEN'>('RED');
  const [pvpRouletteSide, setPvpRouletteSide] = useState<'RED' | 'BLACK'>('RED');
  const [coinChoice, setCoinChoice] = useState<'HEADS' | 'TAILS'>('HEADS');
  const [chessColor, setChessColor] = useState<'w' | 'b'>('w');
  const [minesCount, setMinesCount] = useState<3 | 5 | 10>(3);
  const [diceBet, setDiceBet] = useState<'UNDER7' | 'OVER7' | 'LUCKY7'>('OVER7');
  const [hiloGuess, setHiloGuess] = useState<'LOW' | 'HIGH'>('HIGH');
  const [rpsChoice, setRpsChoice] = useState<'ROCK' | 'PAPER' | 'SCISSORS'>('ROCK');

  // Lobby & live match state
  const [onlineCount, setOnlineCount] = useState(1);
  const [wsConnected, setWsConnected] = useState(false);
  const [openRooms, setOpenRooms] = useState<ArenaMatchItem[]>([]);
  const [myMatches, setMyMatches] = useState<ArenaMatchItem[]>([]);
  const [recentResults, setRecentResults] = useState<ArenaMatchItem[]>([]);
  const [activeMatch, setActiveMatch] = useState<ArenaMatchItem | null>(null);
  const [rouletteSpinning, setRouletteSpinning] = useState(false);

  const [loadingLobby, setLoadingLobby] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeMatchIdRef = useRef<number | null>(null);
  activeMatchIdRef.current = activeMatch?.id ?? null;

  const isAllowed = currentUser.emailVerified && currentUser.isAdult18Plus;

  const loadLobby = useCallback(async () => {
    if (!isAllowed) return;
    try {
      const data = await apiFetch<{
        onlineCount: number;
        openRooms: ArenaMatchItem[];
        myMatches: ArenaMatchItem[];
        recentResults: ArenaMatchItem[];
      }>('/api/arena/lobby');
      setOnlineCount(data.onlineCount);
      setOpenRooms(data.openRooms);
      setMyMatches(data.myMatches);
      setRecentResults(data.recentResults);
    } catch {
      // ignore transient errors
    } finally {
      setLoadingLobby(false);
    }
  }, [isAllowed]);

  useEffect(() => {
    if (!isAllowed) {
      setLoadingLobby(false);
      return;
    }
    loadLobby();
  }, [isAllowed, loadLobby]);

  // Real-time WebSocket connection for IRL multiplayer & presence
  useEffect(() => {
    if (!isAllowed) return;
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connectWs() {
      const token = getSessionToken();
      if (!token || closedByUnmount) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/arena`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'auth:ok') {
            setWsConnected(true);
            setOnlineCount(msg.onlineCount || 1);
            if (activeMatchIdRef.current) {
              ws.send(JSON.stringify({ type: 'subscribe', matchId: activeMatchIdRef.current }));
            }
          } else if (msg.type === 'arena:presence') {
            setOnlineCount(msg.onlineCount || 1);
          } else if (msg.type === 'arena:lobby_update') {
            setOnlineCount(msg.onlineCount || 1);
            loadLobby();
          } else if (msg.type === 'arena:match_update' && msg.match) {
            setActiveMatch((curr) => (curr && curr.id === msg.matchId ? msg.match : curr));
            loadLobby();
            onRefreshCurrentUser();
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        wsRef.current = null;
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connectWs, 2500);
        }
      };
    }

    connectWs();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isAllowed, loadLobby, onRefreshCurrentUser]);

  // Subscribe to active match updates over WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && wsConnected) {
      ws.send(JSON.stringify({ type: 'subscribe', matchId: activeMatch?.id ?? null }));
    }
  }, [activeMatch?.id, wsConnected]);

  // ======================== ACCESS GATE (13+ Platform Rules) ========================
  if (!currentUser.isAdult18Plus) {
    return (
      <div className="max-w-xl mx-auto bg-white dark:bg-[#151922] border border-red-500/35 rounded-2xl p-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/35 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-7 h-7 text-red-500" />
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-500/15 text-red-400 text-xs font-bold">
          AGE RESTRICTED (13+)
        </div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Coin Arena Access
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
          Based on your registered date of birth, your account is currently under 13 years old.
          You must be at least 13 years old to use CoinPoll.
        </p>
        <button
          type="button"
          onClick={onBackHome}
          className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
        >
          Return to Polls
        </button>
      </div>
    );
  }

  const cleanStake = stake.replace(/[\s,._]/g, '');

  // ======================== HANDLERS ========================
  async function handlePlayRouletteBot() {
    setFeedback(null);
    setSubmitting(true);
    setRouletteSpinning(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/roulette/bot',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, betType: rouletteBet }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setTimeout(() => {
        setRouletteSpinning(false);
        setFeedback({
          type: data.match.winnerId === currentUser.id ? 'ok' : 'err',
          text: data.match.resultSummary,
        });
        loadLobby();
      }, 950);
    } catch (err: any) {
      setRouletteSpinning(false);
      setFeedback({ type: 'err', text: err.message || 'Unable to spin wheel.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePlayCoinFlipBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/coinflip/bot',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, choice: coinChoice }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({
        type: data.match.winnerId === currentUser.id ? 'ok' : 'err',
        text: data.match.resultSummary,
      });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Coin flip failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartBlackjackBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/blackjack/bot/start',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      if (data.match.status === 'FINISHED') {
        setFeedback({
          type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
          text: data.match.resultSummary,
        });
      }
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to deal Blackjack.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBlackjackAction(action: 'HIT' | 'STAND' | 'DOUBLE') {
    if (!activeMatch) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/blackjack/${activeMatch.id}/action`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      if (data.match.status === 'FINISHED') {
        setFeedback({
          type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
          text: data.match.resultSummary,
        });
      }
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Action failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartChessBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/chess/bot/start',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, playerColor: chessColor }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to start Chess match.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChessMove(from: string, to: string, promotion?: string) {
    if (!activeMatch) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/chess/${activeMatch.id}/move`,
        {
          method: 'POST',
          body: JSON.stringify({ from, to, promotion }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      if (data.match.status === 'FINISHED') {
        setFeedback({
          type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
          text: data.match.resultSummary,
        });
      }
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Invalid move.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChessResign() {
    if (!activeMatch) return;
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/chess/${activeMatch.id}/resign`,
        { method: 'POST' },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({ type: 'err', text: data.match.resultSummary });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChessDraw() {
    if (!activeMatch) return;
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/chess/${activeMatch.id}/draw`,
        { method: 'POST' },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      if (data.match.status === 'FINISHED') {
        setFeedback({ type: 'ok', text: data.match.resultSummary });
      } else {
        setFeedback({ type: 'ok', text: 'Draw offer sent to your opponent.' });
      }
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePlayDiceBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/dice/bot',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, betType: diceBet }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({
        type: data.match.winnerId === currentUser.id ? 'ok' : 'err',
        text: data.match.resultSummary,
      });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to roll dice.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePlayHiloBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/hilo/bot',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, guess: hiloGuess }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({
        type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
        text: data.match.resultSummary,
      });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to draw card.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePlayRpsBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/rps/bot',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, choice: rpsChoice }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({
        type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
        text: data.match.resultSummary,
      });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to play RPS.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartMinesBot() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/mines/bot/start',
        {
          method: 'POST',
          body: JSON.stringify({ stake: cleanStake, mineCount: minesCount }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to start Mines.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePickMineTile(tileIndex: number) {
    if (!activeMatch) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/mines/${activeMatch.id}/pick`,
        {
          method: 'POST',
          body: JSON.stringify({ tileIndex }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      if (data.match.status === 'FINISHED') {
        setFeedback({
          type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
          text: data.match.resultSummary,
        });
      }
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to pick tile.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCashoutMines() {
    if (!activeMatch) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/mines/${activeMatch.id}/cashout`,
        { method: 'POST' },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({ type: 'ok', text: data.match.resultSummary });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to cash out.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePvpRoom() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const side =
        game === 'COINFLIP'
          ? coinChoice
          : game === 'ROULETTE'
            ? pvpRouletteSide
            : game === 'RPS'
              ? rpsChoice
              : undefined;
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        '/api/arena/matches',
        {
          method: 'POST',
          body: JSON.stringify({
            gameType: game,
            stake: cleanStake,
            side,
            mineCount: game === 'MINES' ? minesCount : undefined,
          }),
        },
      );
      onWalletUpdate(data.wallet);
      setActiveMatch(data.match);
      setFeedback({
        type: 'ok',
        text: `Live ${game} room #${data.match.id} created! Waiting for an IRL opponent...`,
      });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to create IRL room.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJoinPvpRoom(roomId: number, joinSide?: string) {
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/matches/${roomId}/join`,
        {
          method: 'POST',
          body: JSON.stringify(joinSide ? { side: joinSide } : {}),
        },
      );
      onWalletUpdate(data.wallet);
      setGame(data.match.gameType);
      setMode('PVP');
      setActiveMatch(data.match);
      if (data.match.status === 'FINISHED') {
        setFeedback({
          type: data.match.winnerId === currentUser.id || data.match.isDraw ? 'ok' : 'err',
          text: data.match.resultSummary,
        });
      }
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to join room.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelRoom(roomId: number) {
    setSubmitting(true);
    try {
      const data = await apiFetch<{ match: ArenaMatchItem; wallet: WalletSummary }>(
        `/api/arena/matches/${roomId}/cancel`,
        { method: 'POST' },
      );
      onWalletUpdate(data.wallet);
      if (activeMatch?.id === roomId) setActiveMatch(null);
      setFeedback({ type: 'ok', text: 'Room cancelled and stake unlocked.' });
      loadLobby();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  const filteredRooms = openRooms.filter((r) => r.gameType === game);

  return (
    <div className="space-y-6">
      {/* Arena Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Swords className="w-6 h-6 text-[#8B5CF6]" />
              Coin Arena
            </h1>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-[#8B5CF6]/15 text-[#8B5CF6] border border-[#8B5CF6]/30">
              VIRTUAL ARENA
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
              <Radio className={`w-3 h-3 ${wsConnected ? 'animate-pulse' : ''}`} />
              {onlineCount} online
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Double your virtual coins in Roulette, Blackjack, Chess, and Coin Flip against server bots or live IRL players.
          </p>
        </div>

        <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 font-mono tabular-nums">
          <div className="text-[11px] font-sans text-slate-400">Available Stake Balance</div>
          <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <CoinIcon className="w-4 h-4" />
            {formatCoins(currentUser.wallet.availableBalance)} coins
          </div>
        </div>
      </div>

      {/* Game Tabs + Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          {GAME_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setGame(t.id);
                setFeedback(null);
                if (activeMatch && activeMatch.gameType !== t.id) {
                  setActiveMatch(null);
                }
              }}
              className={`px-4 py-2.5 rounded-xl text-left border transition-colors cursor-pointer ${
                game === t.id
                  ? 'bg-[#8B5CF6] border-[#8B5CF6] text-white shadow-sm'
                  : 'bg-white dark:bg-[#151922] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#8B5CF6]/50'
              }`}
            >
              <div className="text-sm font-semibold leading-tight">{t.label}</div>
              <div
                className={`text-[10px] font-mono mt-0.5 ${
                  game === t.id ? 'text-white/80' : 'text-slate-400'
                }`}
              >
                {t.subtitle}
              </div>
            </button>
          ))}
        </div>

        {/* Bot vs IRL Players Switch */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setMode('BOT');
              setFeedback(null);
              if (activeMatch && activeMatch.mode !== 'BOT') setActiveMatch(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              mode === 'BOT' ? 'bg-[#3B82F6] text-white' : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            VS Bot
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('PVP');
              setFeedback(null);
              if (activeMatch && activeMatch.mode !== 'PVP') setActiveMatch(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              mode === 'PVP' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            VS IRL Players
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-4 rounded-xl border text-sm font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-500'
              : 'bg-red-500/10 border-red-500/35 text-red-500'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* ======================== ACTIVE LIVE MATCH VIEW ======================== */}
      {activeMatch && (
        <div className="bg-white dark:bg-[#151922] border border-[#8B5CF6]/40 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3">
              <span className="px-2.5 py-1 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] text-xs font-bold">
                {activeMatch.gameType} · {activeMatch.mode === 'PVP' ? 'IRL PVP' : 'VS BOT'} #
                {activeMatch.id}
              </span>
              <span className="font-mono text-xs font-semibold text-amber-400">
                Stake: {formatCoins(activeMatch.stakeAmount)} coins (2x Pot:{' '}
                {formatCoins((BigInt(activeMatch.stakeAmount) * 2n).toString())})
              </span>
              {activeMatch.mode === 'PVP' && (
                <span className="text-xs text-slate-400">
                  {activeMatch.creator?.username || 'Player 1'} vs{' '}
                  {activeMatch.opponent?.username || 'Waiting...'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {activeMatch.status === 'WAITING' && activeMatch.creator?.id === currentUser.id && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleCancelRoom(activeMatch.id)}
                  className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-500 text-xs font-semibold cursor-pointer"
                >
                  Cancel &amp; Refund
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveMatch(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Close Table
              </button>
            </div>
          </div>

          {/* CHESS TABLE */}
          {activeMatch.gameType === 'CHESS' && (
            <ChessBoardWidget
              match={activeMatch}
              currentUserId={currentUser.id}
              submitting={submitting}
              onMove={handleChessMove}
              onResign={handleChessResign}
              onOfferDraw={handleChessDraw}
            />
          )}

          {/* BLACKJACK TABLE */}
          {activeMatch.gameType === 'BLACKJACK' && (
            <div className="space-y-6">
              {activeMatch.mode === 'BOT' ? (
                <div className="grid md:grid-cols-2 gap-6">
                  <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-400">
                        Dealer Bot
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        Score: {activeMatch.state?.dealerScore ?? '?'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {(activeMatch.state?.dealerCards || []).map((c: any, idx: number) => (
                        <PlayingCard key={idx} rank={c.rank} suit={c.suit} />
                      ))}
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#0B0D12] border border-[#8B5CF6]/35 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#A78BFA]">
                        Your Hand ({currentUser.username})
                      </span>
                      <span className="font-mono text-sm font-bold text-emerald-500">
                        Score: {activeMatch.state?.playerScore ?? 0}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {(activeMatch.state?.playerCards || []).map((c: any, idx: number) => (
                        <PlayingCard key={idx} rank={c.rank} suit={c.suit} />
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-6">
                  <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-400">
                        Player 1 ({activeMatch.creator?.username})
                      </span>
                      <span className="font-mono text-sm font-bold">
                        {activeMatch.state?.p1Score !== null ? `Score: ${activeMatch.state?.p1Score}` : 'Hidden'} ·{' '}
                        {activeMatch.state?.p1Status}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {(activeMatch.state?.p1Cards || []).map((c: any, idx: number) => (
                        <PlayingCard key={idx} rank={c.rank} suit={c.suit} />
                      ))}
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-400">
                        Player 2 ({activeMatch.opponent?.username || 'Waiting...'})
                      </span>
                      <span className="font-mono text-sm font-bold">
                        {activeMatch.state?.p2Score !== null ? `Score: ${activeMatch.state?.p2Score}` : 'Hidden'} ·{' '}
                        {activeMatch.state?.p2Status}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {(activeMatch.state?.p2Cards || []).map((c: any, idx: number) => (
                        <PlayingCard key={idx} rank={c.rank} suit={c.suit} />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeMatch.status === 'ACTIVE' &&
                (activeMatch.mode === 'BOT' ||
                  (activeMatch.state?.phase === 'P1_TURN' &&
                    activeMatch.creator?.id === currentUser.id) ||
                  (activeMatch.state?.phase === 'P2_TURN' &&
                    activeMatch.opponent?.id === currentUser.id)) && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleBlackjackAction('HIT')}
                      className="px-6 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                    >
                      Hit (Draw Card)
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleBlackjackAction('STAND')}
                      className="px-6 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white font-semibold text-sm cursor-pointer"
                    >
                      Stand
                    </button>
                    {activeMatch.mode === 'BOT' &&
                      (activeMatch.state?.playerCards?.length ?? 0) === 2 && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleBlackjackAction('DOUBLE')}
                          className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
                        >
                          Double Down (2x Stake)
                        </button>
                      )}
                  </div>
                )}
            </div>
          )}

          {/* ROULETTE RESULT VISUAL */}
          {activeMatch.gameType === 'ROULETTE' && (
            <div className="flex flex-col md:flex-row items-center justify-center gap-8 py-2">
              <RouletteWheelVisual
                landedNumber={
                  typeof activeMatch.state?.spinNumber === 'number'
                    ? activeMatch.state.spinNumber
                    : null
                }
                spinning={rouletteSpinning}
              />
              <div className="space-y-2 text-center md:text-left">
                <div className="text-lg font-display font-bold text-slate-900 dark:text-white">
                  {activeMatch.status === 'WAITING'
                    ? `Creator picked ${activeMatch.state?.creatorBet} — Waiting for IRL Challenger (${
                        activeMatch.state?.creatorBet === 'RED' ? 'BLACK' : 'RED'
                      })`
                    : activeMatch.resultSummary}
                </div>
                {activeMatch.status === 'FINISHED' && (
                  <div className="text-xs text-slate-400">
                    Winner:{' '}
                    <span className="font-semibold text-emerald-500">
                      {activeMatch.isDraw
                        ? 'Refunded (Draw)'
                        : activeMatch.winnerId === currentUser.id
                          ? 'You!'
                          : activeMatch.mode === 'BOT'
                            ? 'House Bot'
                            : activeMatch.winnerId === activeMatch.creator?.id
                              ? activeMatch.creator?.username
                              : activeMatch.opponent?.username}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* COINFLIP RESULT VISUAL */}
          {activeMatch.gameType === 'COINFLIP' && (
            <div className="py-6 text-center space-y-3">
              <div className="w-20 h-20 rounded-full mx-auto bg-gradient-to-br from-amber-400 to-amber-600 text-slate-950 font-display font-extrabold text-xl flex items-center justify-center shadow-lg">
                {activeMatch.status === 'WAITING'
                  ? activeMatch.state?.creatorChoice
                  : activeMatch.state?.result}
              </div>
              <div className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {activeMatch.status === 'WAITING'
                  ? `Waiting for IRL player to take ${
                      activeMatch.state?.creatorChoice === 'HEADS' ? 'TAILS' : 'HEADS'
                    }...`
                  : activeMatch.resultSummary}
              </div>
            </div>
          )}

          {/* MINES TABLE */}
          {activeMatch.gameType === 'MINES' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-400">
                  {activeMatch.state?.mineCount} hidden bombs ·{' '}
                  {activeMatch.mode === 'BOT' ? (
                    <span className="font-mono font-bold text-emerald-400">
                      Current Multiplier: {((activeMatch.state?.multiplierBps || 10000) / 10000).toFixed(2)}x
                    </span>
                  ) : activeMatch.status === 'WAITING' ? (
                    'Waiting for an IRL challenger to join the minefield...'
                  ) : activeMatch.status === 'ACTIVE' ? (
                    <span className="font-semibold text-[#A78BFA]">
                      {activeMatch.state?.turnUserId === currentUser.id
                        ? 'Your turn — pick a safe tile!'
                        : 'Waiting for opponent to pick a tile...'}
                    </span>
                  ) : (
                    activeMatch.resultSummary
                  )}
                </div>

                {activeMatch.mode === 'BOT' &&
                  activeMatch.status === 'ACTIVE' &&
                  (activeMatch.state?.revealed?.length || 0) >= 1 && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleCashoutMines}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                    >
                      Cash Out{' '}
                      {formatCoins(
                        (
                          (BigInt(activeMatch.stakeAmount) *
                            BigInt(activeMatch.state?.multiplierBps || 10000)) /
                          10000n
                        ).toString(),
                      )}{' '}
                      coins
                    </button>
                  )}
              </div>

              <MinesGridWidget
                revealed={activeMatch.state?.revealed || []}
                mines={activeMatch.state?.mines}
                explodedTile={
                  typeof activeMatch.state?.explodedTile === 'number'
                    ? activeMatch.state.explodedTile
                    : null
                }
                disabled={
                  submitting ||
                  activeMatch.status !== 'ACTIVE' ||
                  (activeMatch.mode === 'PVP' && activeMatch.state?.turnUserId !== currentUser.id)
                }
                onPick={handlePickMineTile}
              />
            </div>
          )}

          {/* DICE DUEL TABLE */}
          {activeMatch.gameType === 'DICE' && (
            <div className="py-4 text-center space-y-4">
              {activeMatch.status === 'WAITING' ? (
                <div className="text-sm text-slate-400">
                  Waiting for an IRL challenger to roll 2d6 against you...
                </div>
              ) : activeMatch.mode === 'BOT' ? (
                <div className="flex items-center justify-center gap-4">
                  <DiceFaceSvg value={activeMatch.state?.dice?.[0] || 1} />
                  <DiceFaceSvg value={activeMatch.state?.dice?.[1] || 1} accent="blue" />
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-4 max-w-lg mx-auto">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-slate-400">
                      {activeMatch.creator?.username} ({activeMatch.state?.cSum})
                    </div>
                    <div className="flex justify-center gap-3">
                      <DiceFaceSvg value={activeMatch.state?.creatorDice?.[0] || 1} />
                      <DiceFaceSvg value={activeMatch.state?.creatorDice?.[1] || 1} />
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-slate-400">
                      {activeMatch.opponent?.username} ({activeMatch.state?.oSum})
                    </div>
                    <div className="flex justify-center gap-3">
                      <DiceFaceSvg value={activeMatch.state?.opponentDice?.[0] || 1} accent="blue" />
                      <DiceFaceSvg value={activeMatch.state?.opponentDice?.[1] || 1} accent="blue" />
                    </div>
                  </div>
                </div>
              )}
              <div className="font-display text-base font-bold text-slate-900 dark:text-white">
                {activeMatch.resultSummary}
              </div>
            </div>
          )}

          {/* HI-LO TABLE */}
          {activeMatch.gameType === 'HILO' && (
            <div className="py-4 text-center space-y-4">
              {activeMatch.status === 'WAITING' ? (
                <div className="text-sm text-slate-400">
                  Waiting for an IRL challenger to draw against your High Card...
                </div>
              ) : activeMatch.mode === 'BOT' ? (
                <div className="flex justify-center">
                  {activeMatch.state?.card && (
                    <PlayingCard
                      rank={activeMatch.state.card.rank}
                      suit={activeMatch.state.card.suit}
                    />
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-8">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-400">
                      {activeMatch.creator?.username}
                    </div>
                    {activeMatch.state?.creatorCard && (
                      <PlayingCard
                        rank={activeMatch.state.creatorCard.rank}
                        suit={activeMatch.state.creatorCard.suit}
                      />
                    )}
                  </div>
                  <div className="text-sm font-display font-bold text-[#8B5CF6]">VS</div>
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-400">
                      {activeMatch.opponent?.username}
                    </div>
                    {activeMatch.state?.opponentCard && (
                      <PlayingCard
                        rank={activeMatch.state.opponentCard.rank}
                        suit={activeMatch.state.opponentCard.suit}
                      />
                    )}
                  </div>
                </div>
              )}
              <div className="font-display text-base font-bold text-slate-900 dark:text-white">
                {activeMatch.resultSummary}
              </div>
            </div>
          )}

          {/* RPS TABLE */}
          {activeMatch.gameType === 'RPS' && (
            <div className="py-4 text-center space-y-3">
              {activeMatch.status === 'WAITING' ? (
                <div className="text-sm text-slate-400">
                  Your secret throw ({activeMatch.state?.creatorChoice || 'Locked'}) is ready — waiting for an IRL opponent...
                </div>
              ) : (
                <div className="flex items-center justify-center gap-6 text-lg font-display font-bold">
                  <span className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-[#0B0D12] border border-slate-300 dark:border-slate-700">
                    {activeMatch.mode === 'BOT'
                      ? activeMatch.state?.choice
                      : activeMatch.state?.creatorChoice}
                  </span>
                  <span className="text-xs text-[#8B5CF6]">VS</span>
                  <span className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-[#0B0D12] border border-slate-300 dark:border-slate-700">
                    {activeMatch.mode === 'BOT'
                      ? activeMatch.state?.botChoice
                      : activeMatch.state?.opponentChoice}
                  </span>
                </div>
              )}
              <div className="font-display text-base font-bold text-slate-900 dark:text-white">
                {activeMatch.resultSummary}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ======================== GAME CONTROLS & STAKE PANEL ======================== */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              {game === 'ROULETTE' && <Dices className="w-5 h-5 text-red-500" />}
              {game === 'BLACKJACK' && <Spade className="w-5 h-5 text-[#3B82F6]" />}
              {game === 'CHESS' && <Crown className="w-5 h-5 text-amber-400" />}
              {game === 'MINES' && <Bomb className="w-5 h-5 text-emerald-400" />}
              {game === 'DICE' && <Dice5 className="w-5 h-5 text-amber-400" />}
              {game === 'HILO' && <ArrowUpDown className="w-5 h-5 text-[#3B82F6]" />}
              {game === 'RPS' && <Hand className="w-5 h-5 text-[#8B5CF6]" />}
              {game === 'COINFLIP' && <Coins className="w-5 h-5 text-[#8B5CF6]" />}
              {game === 'ROULETTE'
                ? 'European Roulette'
                : game === 'BLACKJACK'
                  ? 'Blackjack 21'
                  : game === 'CHESS'
                    ? 'Chess Coin Duel'
                    : game === 'MINES'
                      ? 'Mines 5x5'
                      : game === 'DICE'
                        ? 'Dice Duel (2d6)'
                        : game === 'HILO'
                          ? 'Hi-Lo Card'
                          : game === 'RPS'
                            ? 'Rock Paper Scissors'
                            : 'Double-or-Nothing Coin Flip'}{' '}
              ({mode === 'BOT' ? 'VS Bot' : 'VS IRL Players'})
            </h2>
          </div>

          {/* Stake Picker */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              Select Coin Stake
            </label>
            <div className="flex flex-wrap gap-2">
              {STAKE_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setStake(p)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border cursor-pointer ${
                    cleanStake === p
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {Number(p).toLocaleString('en-US')}
                </button>
              ))}
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={stake}
              onChange={(e) => setStake(e.target.value)}
              placeholder="Custom stake amount"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          {/* Game-specific setup */}
          {game === 'ROULETTE' && mode === 'BOT' && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-slate-500">Choose Your Bet</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'RED', label: 'RED (2x)', cls: 'bg-red-600/20 border-red-500 text-red-400' },
                  { id: 'BLACK', label: 'BLACK (2x)', cls: 'bg-slate-800 border-slate-600 text-white' },
                  { id: 'EVEN', label: 'EVEN (2x)', cls: 'bg-[#3B82F6]/15 border-[#3B82F6] text-[#60A5FA]' },
                  { id: 'ODD', label: 'ODD (2x)', cls: 'bg-[#8B5CF6]/15 border-[#8B5CF6] text-[#A78BFA]' },
                  { id: 'LOW', label: '1–18 (2x)', cls: 'bg-slate-100 dark:bg-[#0B0D12] border-slate-600' },
                  { id: 'HIGH', label: '19–36 (2x)', cls: 'bg-slate-100 dark:bg-[#0B0D12] border-slate-600' },
                  { id: 'GREEN', label: '0 GREEN (36x)', cls: 'bg-emerald-500/20 border-emerald-500 text-emerald-400 sm:col-span-2' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRouletteBet(opt.id as any)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                      rouletteBet === opt.id
                        ? `${opt.cls} ring-2 ring-[#8B5CF6]`
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handlePlayRouletteBot}
                className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Spinning Wheel...' : `Spin Roulette (${formatCoins(cleanStake || '0')} coins)`}
              </button>
            </div>
          )}

          {game === 'ROULETTE' && mode === 'PVP' && (
            <div className="space-y-3">
              <div className="text-xs text-slate-400">
                Pick your color — an IRL opponent takes the opposite color. Green 0 refunds both players.
              </div>
              <div className="grid grid-cols-2 gap-3">
                {(['RED', 'BLACK'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setPvpRouletteSide(s)}
                    className={`py-3 rounded-xl border text-sm font-bold cursor-pointer ${
                      pvpRouletteSide === s
                        ? s === 'RED'
                          ? 'bg-red-600 border-red-500 text-white'
                          : 'bg-slate-800 border-slate-500 text-white ring-2 ring-[#8B5CF6]'
                        : 'border-slate-200 dark:border-slate-800 text-slate-400'
                    }`}
                  >
                    {s} (2x Win)
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCreatePvpRoom}
                className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                Create IRL Roulette Duel ({formatCoins(cleanStake || '0')} coins)
              </button>
            </div>
          )}

          {game === 'BLACKJACK' && mode === 'BOT' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Beat the Dealer Bot closest to 21 without busting. Natural Blackjack pays 2.5x; standard wins double your stake (2x).
              </p>
              <button
                type="button"
                disabled={submitting}
                onClick={handleStartBlackjackBot}
                className="w-full py-3 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white font-semibold text-sm cursor-pointer"
              >
                Deal Blackjack Hand ({formatCoins(cleanStake || '0')} coins)
              </button>
            </div>
          )}

          {game === 'BLACKJACK' && mode === 'PVP' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                1v1 Blackjack showdown: both IRL players play their hands from a shared deck. Highest valid score ≤ 21 takes the 2x pot.
              </p>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCreatePvpRoom}
                className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                Create IRL Blackjack Room ({formatCoins(cleanStake || '0')} coins)
              </button>
            </div>
          )}

          {game === 'CHESS' && mode === 'BOT' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setChessColor('w')}
                  className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    chessColor === 'w'
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                      : 'border-slate-200 dark:border-slate-800 text-slate-400'
                  }`}
                >
                  Play as White (1st Move)
                </button>
                <button
                  type="button"
                  onClick={() => setChessColor('b')}
                  className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    chessColor === 'b'
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                      : 'border-slate-200 dark:border-slate-800 text-slate-400'
                  }`}
                >
                  Play as Black
                </button>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleStartChessBot}
                className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                Start Chess Match vs Tactical Bot ({formatCoins(cleanStake || '0')} coins)
              </button>
            </div>
          )}

          {game === 'CHESS' && mode === 'PVP' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Challenge another IRL CoinPoll player to a full FIDE-validated Chess match. Checkmate wins the 2x pot; stalemate/draw refunds both stakes.
              </p>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCreatePvpRoom}
                className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                Create IRL Chess Challenge ({formatCoins(cleanStake || '0')} coins)
              </button>
            </div>
          )}

          {game === 'COINFLIP' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {(['HEADS', 'TAILS'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => setCoinChoice(side)}
                    className={`py-3 rounded-xl border text-sm font-bold cursor-pointer ${
                      coinChoice === side
                        ? 'bg-amber-500/20 border-amber-400 text-amber-400'
                        : 'border-slate-200 dark:border-slate-800 text-slate-400'
                    }`}
                  >
                    {side}
                  </button>
                ))}
              </div>
              {mode === 'BOT' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handlePlayCoinFlipBot}
                  className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm cursor-pointer"
                >
                  Flip Coin vs Bot (2x Win)
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCreatePvpRoom}
                  className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                >
                  Create IRL Coin Flip Duel ({formatCoins(cleanStake || '0')} coins)
                </button>
              )}
            </div>
          )}

          {game === 'MINES' && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-slate-500">Number of Bombs (5×5 Grid)</div>
              <div className="grid grid-cols-3 gap-2.5">
                {([3, 5, 10] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setMinesCount(cnt)}
                    className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                      minesCount === cnt
                        ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400'
                        : 'border-slate-200 dark:border-slate-800 text-slate-400'
                    }`}
                  >
                    {cnt} Bombs
                  </button>
                ))}
              </div>
              {mode === 'BOT' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleStartMinesBot}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm cursor-pointer"
                >
                  Start Solo Mines ({formatCoins(cleanStake || '0')} coins)
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCreatePvpRoom}
                  className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                >
                  Create IRL Minefield Survival Duel ({formatCoins(cleanStake || '0')} coins)
                </button>
              )}
            </div>
          )}

          {game === 'DICE' && (
            <div className="space-y-3">
              {mode === 'BOT' ? (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    {[
                      { id: 'UNDER7', label: 'UNDER 7 (2x)' },
                      { id: 'OVER7', label: 'OVER 7 (2x)' },
                      { id: 'LUCKY7', label: 'LUCKY 7 (5x)' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDiceBet(opt.id as any)}
                        className={`py-2.5 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                          diceBet === opt.id
                            ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                            : 'border-slate-200 dark:border-slate-800 text-slate-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handlePlayDiceBot}
                    className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                  >
                    Roll 2d6 Dice ({formatCoins(cleanStake || '0')} coins)
                  </button>
                </>
              ) : (
                <>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Both IRL players roll 2d6 automatically when joined — highest dice sum wins the 2x pot!
                  </p>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCreatePvpRoom}
                    className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                  >
                    Create IRL Dice Duel ({formatCoins(cleanStake || '0')} coins)
                  </button>
                </>
              )}
            </div>
          )}

          {game === 'HILO' && (
            <div className="space-y-3">
              {mode === 'BOT' ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setHiloGuess('LOW')}
                      className={`py-3 rounded-xl border text-xs font-bold cursor-pointer ${
                        hiloGuess === 'LOW'
                          ? 'bg-[#3B82F6]/20 border-[#3B82F6] text-[#60A5FA]'
                          : 'border-slate-200 dark:border-slate-800 text-slate-400'
                      }`}
                    >
                      LOW 2–7 (2x) · 8 = Push
                    </button>
                    <button
                      type="button"
                      onClick={() => setHiloGuess('HIGH')}
                      className={`py-3 rounded-xl border text-xs font-bold cursor-pointer ${
                        hiloGuess === 'HIGH'
                          ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                          : 'border-slate-200 dark:border-slate-800 text-slate-400'
                      }`}
                    >
                      HIGH 9–A (2x) · 8 = Push
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handlePlayHiloBot}
                    className="w-full py-3 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white font-semibold text-sm cursor-pointer"
                  >
                    Draw Hi-Lo Card ({formatCoins(cleanStake || '0')} coins)
                  </button>
                </>
              ) : (
                <>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    High Card IRL Duel: both players draw from a 52-card deck. Highest card takes 2x!
                  </p>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCreatePvpRoom}
                    className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                  >
                    Create IRL High Card Room ({formatCoins(cleanStake || '0')} coins)
                  </button>
                </>
              )}
            </div>
          )}

          {game === 'RPS' && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-slate-500">
                Select Your Throw {mode === 'PVP' ? '(kept hidden until joined)' : ''}
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {(['ROCK', 'PAPER', 'SCISSORS'] as const).map((mv) => (
                  <button
                    key={mv}
                    type="button"
                    onClick={() => setRpsChoice(mv)}
                    className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                      rpsChoice === mv
                        ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                        : 'border-slate-200 dark:border-slate-800 text-slate-400'
                    }`}
                  >
                    {mv}
                  </button>
                ))}
              </div>
              {mode === 'BOT' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handlePlayRpsBot}
                  className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                >
                  Throw {rpsChoice} vs Bot (2x Win)
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCreatePvpRoom}
                  className="w-full py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
                >
                  Create IRL RPS Room ({formatCoins(cleanStake || '0')} coins)
                </button>
              )}
            </div>
          )}
        </div>

        {/* ======================== LIVE IRL LOBBY & ACTIVE TABLES ======================== */}
        <div className="lg:col-span-5 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-400" />
              Live IRL {game} Rooms ({filteredRooms.length})
            </h2>
            <button
              type="button"
              onClick={loadLobby}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer"
              title="Refresh Lobby"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {loadingLobby ? (
            <div className="h-28 rounded-xl bg-slate-100 dark:bg-[#0B0D12] animate-pulse" />
          ) : filteredRooms.length === 0 ? (
            <div className="p-6 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 space-y-2">
              <p>No open IRL {game} rooms right now.</p>
              <p>Switch to "VS IRL Players" and create a room so other players can join live!</p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {filteredRooms.map((room) => {
                const isMine = room.creator?.id === currentUser.id;
                return (
                  <div
                    key={room.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar
                        username={room.creator?.username || '?'}
                        avatarUrl={room.creator?.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {room.creator?.username} · #{room.id}
                        </div>
                        <div className="text-[11px] font-mono text-amber-400">
                          Stake: {formatCoins(room.stakeAmount)} coins
                        </div>
                      </div>
                    </div>

                    {isMine ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveMatch(room)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelRoom(room.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-red-500/40 text-red-500 text-xs font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : room.gameType === 'RPS' ? (
                      <div className="flex items-center gap-1 shrink-0">
                        {(['ROCK', 'PAPER', 'SCISSORS'] as const).map((mv) => (
                          <button
                            key={mv}
                            type="button"
                            disabled={submitting}
                            onClick={() => handleJoinPvpRoom(room.id, mv)}
                            className="px-2 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-[10px] font-bold cursor-pointer"
                            title={`Join throwing ${mv}`}
                          >
                            {mv.slice(0, 1)}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleJoinPvpRoom(room.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer shrink-0"
                      >
                        Join Duel
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* My Active / Ongoing Matches */}
          {myMatches.some((m) => m.status === 'ACTIVE' || m.status === 'WAITING') && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-400">Your Active Tables</div>
              {myMatches
                .filter((m) => m.status === 'ACTIVE' || m.status === 'WAITING')
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setGame(m.gameType);
                      setMode(m.mode);
                      setActiveMatch(m);
                    }}
                    className="w-full p-2.5 rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/30 flex items-center justify-between text-xs cursor-pointer hover:bg-[#8B5CF6]/15"
                  >
                    <span className="font-semibold text-[#A78BFA]">
                      {m.gameType} ({m.mode}) #{m.id} · {m.status}
                    </span>
                    <span className="font-mono text-slate-200">
                      {formatCoins(m.stakeAmount)} coins
                    </span>
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Arena Match History */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            Recent Arena Outcomes
          </h2>
          <span className="text-[11px] text-slate-400">
            Virtual platform credits only
          </span>
        </div>
        {recentResults.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No completed Arena matches yet. Play your first match above!
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {recentResults.map((r) => (
              <div
                key={r.id}
                className="px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#0B0D12] font-mono font-semibold text-slate-600 dark:text-slate-300">
                    {r.gameType} · {r.mode}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 font-medium">
                    {r.creator?.username}
                    {r.mode === 'PVP' ? ` vs ${r.opponent?.username}` : ' vs Bot'}
                  </span>
                  <span className="text-slate-400">— {r.resultSummary}</span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className="text-amber-400 font-semibold">
                    {formatCoins(r.stakeAmount)} stake
                  </span>
                  <span className="text-slate-400">{formatDateTime(r.updatedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
