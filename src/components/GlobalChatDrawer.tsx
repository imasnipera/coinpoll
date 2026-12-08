import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  MessageSquare,
  PanelRightClose,
  Radio,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, getSessionToken } from '../lib/api';
import { formatDateTime } from '../lib/format';
import type { AuthUser, GlobalChatMessage } from '../types/coinpoll';
import { RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface GlobalChatDrawerProps {
  open: boolean;
  currentUser: AuthUser;
  onClose: () => void;
  onOpenProfile: (username: string) => void;
  onUnreadChange: (unread: number) => void;
  onOnlineCountChange: (count: number) => void;
}

export function GlobalChatDrawer({
  open,
  currentUser,
  onClose,
  onOpenProfile,
  onUnreadChange,
  onOnlineCountChange,
}: GlobalChatDrawerProps) {
  const [messages, setMessages] = useState<GlobalChatMessage[]>([]);
  const [onlineCount, setOnlineCount] = useState(1);
  const [wsConnected, setWsConnected] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const openRef = useRef(open);
  openRef.current = open;
  const unreadRef = useRef(0);
  const listBottomRef = useRef<HTMLDivElement | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const data = await apiFetch<{ onlineCount: number; messages: GlobalChatMessage[] }>(
        '/api/chat/messages',
      );
      setMessages(data.messages);
      setOnlineCount(data.onlineCount);
      onOnlineCountChange(data.onlineCount);
    } catch {
      // Ignore transient load error
    }
  }, [onOnlineCountChange]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory, currentUser.id]);

  useEffect(() => {
    if (open) {
      unreadRef.current = 0;
      onUnreadChange(0);
      setTimeout(() => {
        listBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 40);
    }
  }, [open, onUnreadChange]);

  useEffect(() => {
    if (open) {
      listBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, open]);

  // Real-time WebSocket connection for Global Chat (/ws/chat)
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let ws: WebSocket | null = null;

    function connect() {
      const token = getSessionToken();
      if (!token || closedByUnmount) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/chat`);

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'auth:ok') {
            setWsConnected(true);
            const cnt = payload.onlineCount || 1;
            setOnlineCount(cnt);
            onOnlineCountChange(cnt);
          } else if (payload.type === 'chat:presence') {
            const cnt = payload.onlineCount || 1;
            setOnlineCount(cnt);
            onOnlineCountChange(cnt);
          } else if (payload.type === 'chat:message' && payload.message) {
            const incoming: GlobalChatMessage = payload.message;
            setMessages((prev) => {
              if (prev.some((m) => m.id === incoming.id)) return prev;
              return [...prev.slice(-99), incoming];
            });
            if (!openRef.current && incoming.author?.id !== currentUser.id) {
              unreadRef.current += 1;
              onUnreadChange(unreadRef.current);
            }
          } else if (payload.type === 'chat:deleted' && typeof payload.messageId === 'number') {
            setMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    }

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [currentUser.id, onOnlineCountChange, onUnreadChange]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    setErrorText(null);
    const trimmed = draft.trim();
    if (!trimmed) return;
    setSending(true);
    try {
      const data = await apiFetch<{ message: GlobalChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({ message: trimmed }),
      });
      setDraft('');
      setMessages((prev) => {
        if (prev.some((m) => m.id === data.message.id)) return prev;
        return [...prev.slice(-99), data.message];
      });
    } catch (err: any) {
      setErrorText(err.message || 'Unable to send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteMessage(msgId: number) {
    try {
      await apiFetch(`/api/chat/messages/${msgId}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
    } catch {
      // ignore
    }
  }

  const isModerator = currentUser.role === 'OWNER' || currentUser.role === 'SUB_OWNER';

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Mobile / tablet backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-black/50 z-40 xl:hidden"
            onClick={onClose}
          />

          <motion.aside
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed right-0 top-0 bottom-0 z-50 xl:sticky xl:top-0 xl:h-screen w-80 sm:w-88 shrink-0 bg-white dark:bg-[#0B0D12] border-l border-slate-200 dark:border-slate-800/90 flex flex-col shadow-2xl xl:shadow-none"
          >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4 text-[#8B5CF6]" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-slate-900 dark:text-white leading-tight">
                Global Chat
              </div>
              <div className="text-[11px] text-emerald-500 flex items-center gap-1 font-medium">
                <Radio className={`w-2.5 h-2.5 ${wsConnected ? 'animate-pulse' : ''}`} />
                <span>{onlineCount} online</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Hide Global Chat"
            aria-label="Hide Global Chat"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#151922] cursor-pointer"
          >
            <PanelRightClose className="w-3.5 h-3.5 hidden sm:inline" />
            <X className="w-3.5 h-3.5 sm:hidden" />
            <span className="text-[11px]">Hide</span>
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 text-xs text-slate-500 space-y-1.5">
              <MessageSquare className="w-7 h-7 text-slate-600" />
              <p className="font-semibold text-slate-400">Global Chat is quiet</p>
              <p>Say hello to the CoinPoll community!</p>
            </div>
          ) : (
            messages.map((m) => {
              const isMine = m.author?.id === currentUser.id;
              const canDelete = isMine || isModerator;
              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.15 }}
                  className={`group p-2.5 rounded-xl border text-xs transition-colors ${
                    isMine
                      ? 'bg-[#8B5CF6]/10 border-[#8B5CF6]/30'
                      : 'bg-slate-50 dark:bg-[#151922] border-slate-200 dark:border-slate-800/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <button
                      type="button"
                      onClick={() => m.author?.username && onOpenProfile(m.author.username)}
                      className="flex items-center gap-1.5 min-w-0 cursor-pointer hover:opacity-80"
                    >
                      <UserAvatar
                        username={m.author?.username || '?'}
                        avatarUrl={m.author?.avatarUrl}
                        size="xs"
                      />
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {m.author?.username || 'Deleted User'}
                      </span>
                      {m.author && (
                        <RoleAndVerifiedBadges
                          role={m.author.role}
                          emailVerified={m.author.emailVerified}
                        />
                      )}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] text-slate-400">
                        {formatDateTime(m.createdAt).split(',').pop()?.trim()}
                      </span>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMessage(m.id)}
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-red-400 transition-opacity cursor-pointer"
                          title="Delete message"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-slate-700 dark:text-slate-200 break-words leading-relaxed">
                    {m.message}
                  </p>
                </motion.div>
              );
            })
          )}
          <div ref={listBottomRef} />
        </div>

        {/* Input */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
          {errorText && (
            <div className="text-[11px] text-red-400 px-1">{errorText}</div>
          )}
          {!currentUser.emailVerified ? (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 text-center">
              Verify your email to post in Global Chat.
            </div>
          ) : (
            <form onSubmit={handleSend} className="flex items-center gap-2">
              <input
                type="text"
                maxLength={400}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Message everyone..."
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:border-[#8B5CF6]"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="p-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white disabled:opacity-40 cursor-pointer shrink-0"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
