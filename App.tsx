import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, AppState, Easing, Image, Keyboard, Linking, Modal, Platform, Pressable as NativePressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, Octicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';

import { HermesRestClient, HermesRpcClient, normalizeBaseUrl, prepareConnectionProfile, SignInRequired } from './src/api/hermes';
import { deleteProfile, loadProfiles, upsertProfile, loadLastSessionId, saveLastSessionId, clearLastSessionId, loadThemeMode, saveThemeMode, loadThemePreset, saveThemePreset, loadMessageModels, saveMessageModels, loadSelectedHermesProfile, saveSelectedHermesProfile, loadSoundEnabled, saveSoundEnabled, loadTextScale, saveTextScale, loadDesktopSidebarHidden, saveDesktopSidebarHidden, TEXT_SCALE_EVENT } from './src/storage';
import { lightColors, darkColors, createStyles, ThemeColors, ThemePresetId, THEME_PRESETS, getThemeColors, getThemeChromeColor, getThemeLiquidOrbs, isValidThemePreset, radius, shadow } from './src/theme';
import { hostSummary, percent } from './src/telemetry';
import { MarkdownView } from './src/MarkdownView';
import { classifySubmitReceipt, evaluatePendingQueue } from './src/turnState';

const ThemeContext = React.createContext<{
  colors: ThemeColors;
  styles: ReturnType<typeof createStyles>;
  isDark: boolean;
  themePreset: ThemePresetId;
  toggleTheme: () => void;
  setThemePreset: (preset: ThemePresetId) => void;
  openThemePicker: () => void;
}>({
  colors: darkColors,
  styles: createStyles(darkColors, true),
  isDark: true,
  themePreset: 'hermes',
  toggleTheme: () => {},
  setThemePreset: () => {},
  openThemePicker: () => {},
});

export const useTheme = () => React.useContext(ThemeContext);

const fallbackColors = darkColors;
const fallbackStyles = createStyles(darkColors, true);

import type { ConnectionProfile, CronJob, HermesEvent, McpCatalogEntry, McpServer, SessionSummary, SkillInfo, ToolsetInfo } from './src/types';
import { deriveTurnState } from './src/turnState';

// 'auto' = kosongkan agent.reasoning_effort di config, jadi provider/rute yang
// nentuin effort-nya sendiri (bukan "none"/off — backend memetakan string kosong
// ke reasoning_config=None, lihat hermes_constants.parse_reasoning_effort).
const REASONING_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Med' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max' }
];
const REASONING_AUTO = 'auto';

// Command yang ada di katalog backend tapi butuh surface lain (terminal, editor,
// clipboard, settings). Kalau diteruskan dari chat hasilnya error atau nggak jelas,
// jadi lebih baik tetap munculin pesan "belum didukung" daripada gagal diam-diam.
const SLASH_LOCAL_ONLY = new Set([
  '/redraw', '/history', '/prompt', '/handoff', '/worktree', '/snapshot', '/export',
  '/import', '/journey', '/config', '/statusbar', '/battery', '/timestamps', '/verbose',
  '/focus', '/sethome', '/footer', '/browser', '/plugins', '/palette', '/subscription',
  '/platforms', '/copy', '/paste', '/image', '/quit', '/login', '/update', '/restart'
]);
// Identitas stabil: dipakai sebagai default prop `extraToolParts` supaya memo() di
// MessageBubble nggak batal gara-gara array kosong baru tiap render.
const NO_TOOL_PARTS: NonTextPart[] = [];

const TABULAR_NUMS_STYLE: any = Platform.OS === 'web'
  ? { fontVariantNumeric: 'tabular-nums' }
  : { fontVariant: ['tabular-nums'] };

// React Native Web otherwise renders a focusable div without a control role.
function Pressable(props: React.ComponentProps<typeof NativePressable>) {
  return <NativePressable role="button" {...props} />;
}

function webEnterAnim(name: string, durationMs = 220): any {
  if (Platform.OS !== 'web') return undefined;
  return {
    animationName: name,
    animationDuration: `${durationMs}ms`,
    animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
    animationFillMode: 'backwards',
  };
}

function useModalSnapshot<T>(value: T | null): T | null {
  const ref = useRef<T | null>(value);
  if (value !== null && value !== undefined) ref.current = value;
  return value !== null && value !== undefined ? value : ref.current;
}

function SlidingThumb({ count, index, borderRadius = 6, inset = 3 }: { count: number; index: number; borderRadius?: number; inset?: number }) {
  const { styles } = useTheme();
  if (count <= 0 || index < 0) return null;
  const widthPct = `${100 / count}%`;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: inset, bottom: inset, left: inset, right: inset }}>
      <View
        style={[
          styles.segmentedThumb,
          { borderRadius, width: widthPct as any },
          Platform.OS === 'web'
            ? ({ transform: `translate3d(${index * 100}%, 0, 0)` } as any)
            : { left: `${(index * 100) / count}%` as any },
        ]}
      />
    </View>
  );
}

let nextSmoothModalId = 1;
// React Native Web stops keydown bubbling in TextInput. Capture shortcuts
// while leaving keyboard composition and ordinary typing to the input.
function listenForShortcut(handler: (event: KeyboardEvent) => void) {
  const listener = (event: KeyboardEvent) => {
    if (!event.isComposing && !event.defaultPrevented) handler(event);
  };
  window.addEventListener('keydown', listener, true);
  return () => window.removeEventListener('keydown', listener, true);
}

const openModalStack: Array<{ id: number; close: () => void }> = [];

function SmoothModal({
  visible,
  onRequestClose,
  variant = 'dialog',
  scrimStyle,
  panelStyle,
  panelNativeID,
  children,
}: {
  visible: boolean;
  onRequestClose: () => void;
  variant?: 'sheet' | 'dialog' | 'drawer';
  scrimStyle: any;
  panelStyle: any;
  panelNativeID?: string;
  children: React.ReactNode;
}) {
  const isWeb = Platform.OS === 'web';
  const exitMs = variant === 'sheet' ? 250 : variant === 'drawer' ? 230 : 190;
  const [mounted, setMounted] = useState(visible);
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>(visible ? 'open' : 'closed');
  const mountedRef = useRef(visible);
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;
  const modalIdRef = useRef<number>(0);
  if (!modalIdRef.current) modalIdRef.current = nextSmoothModalId++;
  const timerRef = useRef<any>(null);
  const rafRef = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);

  useEffect(() => {
    if (!visible || !isWeb || typeof window === 'undefined') return;
    const entry = { id: modalIdRef.current, close: () => closeRef.current() };
    openModalStack.push(entry);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openModalStack[openModalStack.length - 1]?.id === entry.id) {
        e.preventDefault();
        closeRef.current();
      }
    };
    const unsubscribe = listenForShortcut(onKeyDown);
    return () => {
      unsubscribe();
      const idx = openModalStack.findIndex(item => item.id === entry.id);
      if (idx >= 0) openModalStack.splice(idx, 1);
    };
  }, [visible, isWeb]);

  useEffect(() => {
    if (!isWeb) {
      mountedRef.current = visible;
      setMounted(visible);
      setPhase(visible ? 'open' : 'closed');
      return;
    }
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (rafRef.current != null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    if (raf2Ref.current != null) { cancelAnimationFrame(raf2Ref.current); raf2Ref.current = null; }

    if (visible) {
      mountedRef.current = true;
      setMounted(true);
      setPhase('closed');
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        raf2Ref.current = requestAnimationFrame(() => {
          raf2Ref.current = null;
          setPhase('open');
        });
      });
    } else if (mountedRef.current) {
      setPhase('closing');
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        mountedRef.current = false;
        setMounted(false);
        setPhase('closed');
      }, exitMs);
    }
  }, [visible, isWeb, exitMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      if (raf2Ref.current != null) cancelAnimationFrame(raf2Ref.current);
    };
  }, []);

  if (!mounted && !visible) return null;
  const nativeType = variant === 'sheet' ? 'slide' : 'fade';
  const scrimNode = (
    <View
      style={scrimStyle}
      pointerEvents={phase === 'closing' ? 'none' : 'auto'}
      {...(isWeb ? ({ dataSet: { cockpitScrim: variant, cockpitState: phase } } as any) : {})}
    >
      <NativePressable accessible={false} tabIndex={-1} style={StyleSheet.absoluteFill} onPress={onRequestClose} />
    </View>
  );
  const panelNode = (
    <View
      nativeID={panelNativeID}
      style={panelStyle}
      pointerEvents={phase === 'closing' ? 'none' : 'auto'}
      {...(isWeb ? ({ dataSet: { cockpitPanel: variant, cockpitState: phase } } as any) : {})}
    >
      {children}
    </View>
  );
  return (
    <Modal visible={mounted || visible} transparent animationType={isWeb ? 'none' : nativeType} onRequestClose={onRequestClose}>
      {variant === 'dialog' ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {scrimNode}
          {panelNode}
        </View>
      ) : (
        <>
          {scrimNode}
          {panelNode}
        </>
      )}
    </Modal>
  );
}

type ComposerAttachmentItem = {
  id: string;
  name: string;
  size: number;
  type: 'image' | 'file';
  mime: string;
  dataUrl: string;
  base64: string;
};

type Tab = 'home' | 'chat' | 'logs' | 'pulse' | 'settings' | 'approvals' | 'artifacts';
type SettingsSubScreen = 'main' | 'skills' | 'artifacts' | 'mcp' | 'cron';
type MessageRole = 'user' | 'assistant' | 'system' | 'tool';
type ToolStatus = 'running' | 'done' | 'error';
type NonTextPart = { kind: 'tool' | 'skill' | 'thought'; name: string; status: ToolStatus; summary: string; detail?: string };
type MessagePart =
  | { kind: 'text'; text: string }
  | NonTextPart;
type RetryPrompt = { text: string; attachments: ComposerAttachmentItem[]; submissionId: string };
type Message = { id: string; role: MessageRole; text: string; at: number; parts?: MessagePart[]; tokenCount?: number; model?: string; reasoning?: string; retry?: RetryPrompt };
type ArtifactKind = 'image' | 'file' | 'link';
type ArtifactOrigin = 'given' | 'produced';
type ArtifactItem = { session: string; kind: ArtifactKind; label: string; value: string; href: string; canOpen: boolean; at: number; origin: ArtifactOrigin };
type PulseStatus = 'attention' | 'working' | 'delivered';
type PulseFilter = 'latest' | 'attention' | 'working' | 'history';
type PulseItem = { id: string; status: PulseStatus; title: string; meta: string; summary: string; at: number; sourceId?: string; text?: string; event?: HermesEvent };
type Status = 'idle' | 'testing' | 'connected' | 'error';

const tabs: { id: 'chat' | 'logs' | 'pulse' | 'settings'; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'chat', label: 'Chat', icon: 'chatbubble-ellipses-outline' },
  { id: 'logs', label: 'Log', icon: 'terminal-outline' },
  { id: 'pulse', label: 'Pulse', icon: 'pulse-outline' },
  { id: 'settings', label: 'Settings', icon: 'settings-outline' }
];

function makeId() { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; }
function sessionId(s: SessionSummary): string { return String(s.session_id || s.id || s.stored_session_id || ''); }
function titleOf(s: SessionSummary): string { return safeText(s.title || s.name || sessionId(s).slice(0, 8) || 'Untitled'); }
function shortId(id: string) { return id ? id.slice(0, 10) : 'new'; }
function sessionTime(s: SessionSummary): number {
  const raw = safeText(s.updated_at || s.created_at || (s as any).last_message_at || (s as any).last_updated || (s as any).timestamp);
  const timestamp = Number(raw);
  if (Number.isFinite(timestamp) && timestamp > 0) return timestamp > 1e12 ? timestamp : timestamp * 1000;
  const parsed = raw ? Date.parse(raw) : 0;
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  const compactDate = `${sessionId(s)} ${titleOf(s)}`.match(/(20\d{2})(\d{2})(\d{2})(?:[_-](\d+))?/);
  if (compactDate) return Date.parse(`${compactDate[1]}-${compactDate[2]}-${compactDate[3]}T00:00:00Z`) + Number(compactDate[4] || 0);
  return 0;
}
function messageTime(raw: any, sessionFallback = 0): number {
  const direct = raw?.timestamp ?? raw?.created_at ?? raw?.at ?? raw?.time;
  if (typeof direct === 'number') return direct > 1e12 ? direct : direct * 1000;
  const parsed = direct ? Date.parse(safeText(direct)) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : sessionFallback || Date.now();
}
function formatArtifactTime(at: number): string {
  if (!Number.isFinite(at) || at <= 0) return 'unknown time';
  return new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function formatCompactNumber(num: number): string {
  if (!num) return '0';
  if (num >= 1e9) return (num / 1e9).toFixed(2) + 'B';
  if (num >= 1e6) return (num / 1e6).toFixed(1) + 'M';
  if (num >= 1e3) return (num / 1e3).toFixed(1) + 'k';
  return String(num);
}
function formatRelativeTime(ts: string | number): string {
  if (!ts) return '';
  const at = typeof ts === 'number' ? ts : new Date(ts).getTime();
  if (!Number.isFinite(at) || at <= 0) return '';
  const diff = Math.max(0, Date.now() - at);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}
function formatResetCountdown(resetAt?: string | null, prefix = 'in '): string {
  if (!resetAt) return '';
  const target = new Date(resetAt).getTime();
  if (!Number.isFinite(target)) return '';
  const diffMs = target - Date.now();
  if (diffMs <= 0) return 'resetting';
  const sec = Math.floor(diffMs / 1000);
  const min = Math.floor(sec / 60);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);

  if (day >= 1) {
    const remHr = hr % 24;
    return remHr > 0 && day < 3 ? `${prefix}${day}d ${remHr}h` : `${prefix}${day}d`;
  }
  if (hr >= 1) {
    const remMin = min % 60;
    return remMin > 0 ? `${prefix}${hr}h ${remMin}m` : `${prefix}${hr}h`;
  }
  if (min >= 1) return `${prefix}${min}m`;
  return `${prefix}${sec}s`;
}
function sessionMessageCount(s: SessionSummary): number { return Number(s.message_count ?? (s as any).messages_count ?? 0) || 0; }
function isEmptySession(s: SessionSummary): boolean { return sessionMessageCount(s) <= 0; }
function isCronSession(s: SessionSummary): boolean {
  const haystack = `${titleOf(s)} ${sessionId(s)} ${safeText(s.source)}`.toLowerCase();
  return /(^|\s|_)cron[_\s-]/.test(haystack) || haystack.includes(' cron_') || haystack.startsWith('cron_') || safeText(s.source).toLowerCase() === 'cron';
}
function isInternalAutomationSession(s: SessionSummary): boolean {
  const source = safeText(s.source).toLowerCase();
  const title = safeText(s.title || s.name).trim();
  const id = sessionId(s).toLowerCase();
  if (isEmptySession(s)) return true;
  if ((source === 'cli' || source === 'system') && !title) return true;
  if (/slack[-_\s]*(coordination|gate|classifier)/i.test(`${title} ${id}`)) return true;
  return false;
}
function isUserFacingSession(s: SessionSummary): boolean { return !isInternalAutomationSession(s); }

function sessionError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : safeText(error).trim();
  switch (message.toLowerCase()) {
    case 'not_found':
    case 'not found':
    case '404 not found':
    case 'session not found':
      return 'Chat unavailable in this profile. Check the profile or open another chat.';
    case 'profile_mismatch':
      return 'This chat belongs to a different profile. Switch profiles to continue.';
    case 'session_busy':
      return 'This chat is busy. Try again after the current turn finishes.';
    case 'permission_denied':
      return 'You do not have permission to change this chat.';
    default:
      return message || fallback;
  }
}

function safeText(value: any, fallback = ''): string {
  if (value == null) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(v => safeText(v)).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    for (const key of ['display', 'text', 'content', 'message', 'delta', 'summary', 'name', 'id']) {
      const candidate = value[key];
      if (candidate != null && candidate !== value) {
        const rendered = safeText(candidate);
        if (rendered) return rendered;
      }
    }
    try { return JSON.stringify(value, null, 2); } catch { return fallback; }
  }
  return String(value);
}

const SESSION_PAGE_SIZE = 50;
const ARTIFACT_SESSION_PAGE_SIZE = 20;
const PULSE_SESSION_PAGE_SIZE = 20;
const DRAWER_MIN_VISIBLE_SESSIONS = 14;

function isNearScrollEnd(event: any): boolean {
  const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
  return layoutMeasurement.height + contentOffset.y >= contentSize.height - 160;
}

function appendUniqueSessions(existing: SessionSummary[], incoming: SessionSummary[]): SessionSummary[] {
  const seen = new Set(existing.map(sessionId).filter(Boolean));
  const next = [...existing];
  for (const s of incoming) {
    const id = sessionId(s);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(s);
  }
  return next;
}

function visibleSessionCount(rows: SessionSummary[], mode: 'chats' | 'cron'): number {
  return rows.filter(s => {
    if (!isUserFacingSession(s)) return false;
    return mode === 'cron' ? isCronSession(s) : !isCronSession(s);
  }).length;
}

function compactJson(value: any, max = 140): string {
  const text = safeText(value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function toolKind(name: string): 'tool' | 'skill' {
  return /^skill_|^skills?|skill_view|skill_manage|skills_list/i.test(name) ? 'skill' : 'tool';
}

const KAWAII_SPINNER_RE = /(?:\([^)\n]{1,48}\)\s*)?(?:processing|thinking|reasoning|analyzing|pondering|contemplating|musing|cogitating|ruminating|deliberating|mulling|reflecting|computing|synthesizing|formulating|brainstorming)\.\.\./i;

function cleanReasoningText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/(?:\([^)\n]{1,48}\)\s*)?(?:processing|thinking|reasoning|analyzing|pondering|contemplating|musing|cogitating|ruminating|deliberating|mulling|reflecting|computing|synthesizing|formulating|brainstorming)\.\.\./gi, '')
    .replace(/\([^\w\s\n]{1,16}[^)\n]{0,16}\)/g, '')
    .trim();
}

function parseReasoningLines(text: string): string[] {
  const cleaned = cleanReasoningText(text);
  if (!cleaned) return [];
  const rawLines = cleaned.split(/\r?\n/);
  const result: string[] = [];
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.length > 120 && trimmed.includes('. ')) {
      const sentences = trimmed.split(/(?<=\.)\s+/);
      for (const s of sentences) {
        if (s.trim()) result.push(s.trim());
      }
    } else {
      result.push(trimmed);
    }
  }
  return result;
}

// This dashboard build does not emit per-tool `status.update` events, so the
// freshest activity is read from the newest rows of the session transcript.
function toolTitle(name: string) {
  return name.replace(/^functions\./, '').replace(/_/g, ' ');
}

function toolSummary(name: string, args: any, result: any): string {
  if (name === 'terminal') return compactJson(args?.command || result?.command || 'shell command');
  if (name === 'browser_exec' || name === 'browser_use') {
    const code = String(args?.code || args?.action || '').split('\n').filter(line => line.trim() && !line.trim().startsWith('#')).join(' ');
    return compactJson(code || 'browser step', 70);
  }
  if (name === 'delegate_task') return compactJson(Array.isArray(args?.tasks) ? `${args.tasks.length} task(s)` : 'delegate', 70);
  if (name === 'todo_list' || name === 'todo') return compactJson(args?.action || 'update task list', 70);
  if (name === 'read_file') return compactJson(args?.path || 'read file');
  if (name === 'write_file') return compactJson(args?.path || 'write file');
  if (name === 'patch') return compactJson(args?.path || args?.mode || 'patch');
  if (name === 'web_search') return compactJson(args?.query || 'web search');
  if (name === 'web_extract') return compactJson(args?.urls || 'web extract');
  if (name === 'skill_view') return compactJson(args?.name || 'load skill');
  if (name === 'skill_manage') return compactJson(`${args?.action || 'update'} ${args?.name || 'skill'}`);
  if (name === 'todo') return 'Update task list';
  return compactJson(args) || compactJson(result) || 'Running';
}

function parseMessageParts(content: any, role: MessageRole): MessagePart[] {
  const parts: MessagePart[] = [];
  const pushText = (value: any) => {
    const text = safeText(value).trim();
    if (text) parts.push({ kind: 'text', text });
  };

  if (Array.isArray(content)) {
    for (const part of content) {
      if (!part || typeof part !== 'object') { pushText(part); continue; }
      const type = safeText(part.type).toLowerCase();
      const name = safeText(part.toolName || part.tool_name || part.name || part.function?.name || part.recipient_name);
      if (type.includes('tool') || name) {
        const status: ToolStatus = part.isError || part.error ? 'error' : part.result === undefined ? 'running' : 'done';
        const resultPreview = status === 'error' ? safeText(part.error || part.result).slice(0, 700) : undefined;
        parts.push({ kind: toolKind(name), name: name || 'tool call', status, summary: toolSummary(name, part.args || part.input || part.function?.arguments, part.result), detail: resultPreview });
        continue;
      }
      pushText(part.text ?? part.content ?? part.message ?? part.delta ?? part);
    }
    return parts;
  }

  if (role === 'tool' && content && typeof content === 'object') {
    const name = safeText(content.toolName || content.name || content.tool_name || 'tool result');
    parts.push({ kind: toolKind(name), name, status: content.error ? 'error' : 'done', summary: toolSummary(name, content.args, content.result || content), detail: content.error ? safeText(content.error) : undefined });
    return parts;
  }

  if (role === 'tool') {
    const text = safeText(content).trim();
    let parsed: any = null;
    try { parsed = text ? JSON.parse(text) : null; } catch {}
    const name = safeText(parsed?.toolName || parsed?.tool_name || parsed?.name || parsed?.recipient_name || 'tool result');
    parts.push({ kind: toolKind(name), name, status: parsed?.error ? 'error' : 'done', summary: toolSummary(name, parsed?.args || parsed?.input, parsed || text), detail: parsed?.error ? safeText(parsed.error).slice(0, 700) : undefined });
    return parts;
  }

  pushText(content);
  return parts;
}

function isInternalContextBlob(text: string): boolean {
  const normalized = text.trim().replace(/^\uFEFF/, '');
  return /^\[CONTEXT COMPACTION\s+[—-]\s+REFERENCE ONLY\]/i.test(normalized)
    || /^Earlier turns were compacted into the summary below\./i.test(normalized)
    || /^--- END OF CONTEXT SUMMARY/i.test(normalized)
    || /You are Hermes's live Slack coordination gate/i.test(normalized)
    || (/Return ONLY valid compact JSON/i.test(normalized) && /Allowed actions:\s*ignore,\s*store_context,\s*reply/i.test(normalized))
    || /^\{\s*"action"\s*:\s*"(?:ignore|store_context|reply|act_locally|create_task|escalate_to_coop)"\s*,\s*"should_reply"/i.test(normalized);
}

function isVisibleMessage(message: Message): boolean {
  const text = message.text || message.parts?.filter(p => p.kind === 'text').map(p => (p as any).text).join('\n') || '';
  if (isInternalContextBlob(text)) return false;
  return !!(text.trim() || message.parts?.some(p => p.kind !== 'text'));
}

function messageFromRaw(raw: any, index: number, defaultModel?: string, store?: Record<string, string>): Message {
  const role = (['user', 'assistant', 'system', 'tool'].includes(raw?.role) ? raw.role : 'system') as MessageRole;
  const content = raw?.content ?? raw?.text ?? raw?.message ?? raw;
  const parts = parseMessageParts(content, role);
  const text = parts.filter(p => p.kind === 'text').map(p => (p as any).text).join('\n');
  const tokenCount = Number(raw?.token_count ?? raw?.tokens ?? raw?.usage?.total_tokens ?? 0) || undefined;
  const id = String(raw?.id ?? raw?.row_id ?? `${index}-${makeId()}`);
  let model = safeText(raw?.model || raw?.model_name || raw?.model_id) || undefined;
  if (!model && store && store[id]) {
    model = store[id];
  } else if (!model && defaultModel && role === 'assistant') {
    model = defaultModel;
    if (store) store[id] = defaultModel;
  }
  const reasoning = safeText(raw?.reasoning_content || raw?.reasoning) || undefined;
  return { id, role, text, parts, at: messageTime(raw, Date.now()), tokenCount, model, reasoning };
}

function normalizeMessages(data: any, defaultModel?: string, store?: Record<string, string>): Message[] {
  const rows = Array.isArray(data) ? data : data?.messages || [];
  return rows.map((m: any, i: number) => messageFromRaw(m, i, defaultModel, store)).filter(isVisibleMessage);
}

function nonTextParts(message: Message): NonTextPart[] {
  const parts = message.parts?.length ? message.parts : parseMessageParts(message.text, message.role);
  return parts.filter(p => p.kind !== 'text') as NonTextPart[];
}

function isToolOnlyMessage(message: Message): boolean {
  const parts = message.parts?.length ? message.parts : parseMessageParts(message.text, message.role);
  const text = parts.filter(p => p.kind === 'text').map(p => (p as any).text).join('').trim();
  return !!parts.length && !text && parts.some(p => p.kind !== 'text');
}

function briefTitle(text: string, fallback: string): string {
  const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (heading) return heading.replace(/[*_`]/g, '').slice(0, 90);
  const first = text.split('\n').map(line => line.replace(/^[-*]\s+/, '').trim()).find(Boolean);
  return (first || fallback).replace(/[*_`]/g, '').slice(0, 90);
}
function briefPreview(text: string): string { return text.replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220); }
function isUserFacingBriefMessage(message: Message): boolean {
  if (message.role !== 'assistant' || isToolOnlyMessage(message)) return false;
  const text = message.text.trim();
  if (text.length < 180 || isInternalContextBlob(text)) return false;
  return /^#\s+/m.test(text) || /\n[-*]\s+/.test(text) || /brief|digest|report|summary|generated|what moved|status|update/i.test(text);
}

export default function App() {
  const [isDark, setIsDark] = useState(true);
  const [themePreset, setThemePresetState] = useState<ThemePresetId>('hermes');
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [desktopSidebarHidden, setDesktopSidebarHidden] = useState(false);
  const [mobileDrawerSignal, setMobileDrawerSignal] = useState(0);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isDesktop = windowWidth >= 960;

  useEffect(() => {
    loadThemeMode().then(saved => {
      if (saved) setIsDark(saved === 'dark');
    });
    loadThemePreset().then(saved => {
      if (isValidThemePreset(saved)) setThemePresetState(saved);
    });
    loadDesktopSidebarHidden().then(hidden => {
      setDesktopSidebarHidden(hidden);
    });
  }, []);

  const currentColors = useMemo(() => getThemeColors(themePreset, isDark), [themePreset, isDark]);

  // Keep browser/PWA status bar, notch area & Liquid Glass ambient wash in step with the active theme preset.
  // Also re-nudge on app resume so Android Chrome WebAPK re-paints the cutout bar instead of sticking white.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const bg = currentColors.bg;
    const chromeBg = getThemeChromeColor(themePreset, isDark);
    const orbs = getThemeLiquidOrbs(themePreset, isDark);
    const nudgeHex = (hex: string): string => {
      const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
      if (!m) return hex;
      const b = parseInt(m[1].slice(4, 6), 16);
      const nextB = b > 0 ? b - 1 : 1;
      return `#${m[1].slice(0, 4)}${nextB.toString(16).padStart(2, '0')}`;
    };

    const timers: number[] = [];
    let rafId = 0;

    const applyChrome = (nudge = false) => {
      const rootEl = document.documentElement;
      rootEl.style.colorScheme = isDark ? 'dark' : 'light';
      rootEl.style.backgroundColor = chromeBg;
      rootEl.dataset.cockpitMode = isDark ? 'dark' : 'light';
      rootEl.dataset.cockpitPreset = themePreset;
      rootEl.style.setProperty('--cockpit-bg', bg);
      rootEl.style.setProperty('--cockpit-chrome', chromeBg);
      rootEl.style.setProperty('--cockpit-primary', currentColors.primary);
      rootEl.style.setProperty('--cockpit-primary2', currentColors.primary2);
      rootEl.style.setProperty('--cockpit-wash', orbs[0]);
      rootEl.style.setProperty('--cockpit-wash-edge', orbs[1]);
      document.body.style.backgroundColor = chromeBg;
      const appRoot = document.getElementById('root');
      if (appRoot) appRoot.style.backgroundColor = chromeBg;

      // Update default + media-scoped theme-color tags together to match the navbar color.
      const metaIds = ['cockpit-theme-color', 'cockpit-theme-color-light', 'cockpit-theme-color-dark'];
      let metas = metaIds
        .map((id) => document.getElementById(id) as HTMLMetaElement | null)
        .filter((el): el is HTMLMetaElement => !!el);
      if (!metas.length) {
        metas = Array.from(document.querySelectorAll('meta[name="theme-color"]')) as HTMLMetaElement[];
      }
      if (!metas.length) {
        const meta = document.createElement('meta');
        meta.id = 'cockpit-theme-color';
        meta.setAttribute('name', 'theme-color');
        document.head.appendChild(meta);
        metas = [meta];
      }
      const setAllMeta = (colorVal: string) => {
        for (const m of metas) {
          m.content = colorVal;
          m.setAttribute('content', colorVal);
        }
      };
      if (nudge) {
        // 1/255 imperceptible step for ~60ms forces Chromium to dispatch DidChangeThemeColor to the Android window.
        setAllMeta(nudgeHex(chromeBg));
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          timers.push(window.setTimeout(() => setAllMeta(chromeBg), 60));
        });
      } else {
        setAllMeta(chromeBg);
      }

      let appleMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
      if (!appleMeta) {
        appleMeta = document.createElement('meta');
        appleMeta.setAttribute('name', 'apple-mobile-web-app-status-bar-style');
        document.head.appendChild(appleMeta);
      }
      appleMeta.setAttribute('content', 'black-translucent');
    };

    const clearPending = () => {
      while (timers.length) window.clearTimeout(timers.pop());
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onResume = () => {
      if (document.visibilityState === 'hidden') return;
      clearPending();
      applyChrome(true);
      timers.push(window.setTimeout(() => applyChrome(true), 150));
      timers.push(window.setTimeout(() => applyChrome(true), 380));
    };

    applyChrome(false);
    document.addEventListener('visibilitychange', onResume);
    document.addEventListener('fullscreenchange', onResume);
    window.addEventListener('pageshow', onResume);
    window.addEventListener('focus', onResume);
    return () => {
      clearPending();
      document.removeEventListener('visibilitychange', onResume);
      document.removeEventListener('fullscreenchange', onResume);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [isDark, themePreset, currentColors.bg, currentColors.primary, currentColors.primary2]);

  const toggleTheme = useCallback(() => {
    setIsDark(prev => {
      const next = !prev;
      saveThemeMode(next ? 'dark' : 'light').catch(() => undefined);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      return next;
    });
  }, []);

  const setThemePreset = useCallback((next: ThemePresetId) => {
    setThemePresetState(next);
    saveThemePreset(next).catch(() => undefined);
    Haptics.selectionAsync().catch(() => undefined);
  }, []);

  const openThemePicker = useCallback(() => {
    setThemePickerOpen(true);
  }, []);

  const toggleDesktopSidebar = useCallback(() => {
    if (Platform.OS === 'web' && document.getElementById('cockpit-desktop-sidebar')?.contains(document.activeElement)) {
      document.getElementById('cockpit-sidebar-toggle')?.focus({ preventScroll: true });
    }
    setDesktopSidebarHidden(prev => {
      const next = !prev;
      saveDesktopSidebarHidden(next).catch(() => undefined);
      Haptics.selectionAsync().catch(() => undefined);
      return next;
    });
  }, []);

  const ensureDesktopSidebarVisible = useCallback(() => {
    setDesktopSidebarHidden(prev => {
      if (!prev) return prev;
      saveDesktopSidebarHidden(false).catch(() => undefined);
      return false;
    });
  }, []);

  const currentStyles = useMemo(() => createStyles(currentColors, isDark, isDesktop), [currentColors, isDark, isDesktop]);
  const styles = currentStyles;
  const colors = currentColors;

  const [profiles, setProfiles] = useState<ConnectionProfile[]>([]);
  const [profile, setProfile] = useState<ConnectionProfile | null>(null);
  const [tab, setTab] = useState<Tab>('chat');
  const [settingsSubScreen, setSettingsSubScreen] = useState<SettingsSubScreen>('main');

  useEffect(() => {
    if (Platform.OS !== 'web' || !isDesktop || tab === 'home' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (openModalStack.length > 0) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'b' || e.key === '\\')) {
        e.preventDefault();
        toggleDesktopSidebar();
      }
    };
    return listenForShortcut(onKeyDown);
  }, [isDesktop, tab, toggleDesktopSidebar]);
  const prevTabRef = useRef<{ tab: Tab; sub: SettingsSubScreen }>({ tab: 'chat', sub: 'main' });
  const [tabAnimState, setTabAnimState] = useState<{ tick: number; dir: 'left' | 'right' }>({ tick: 0, dir: 'right' });
  const tabOpacity = useRef(new Animated.Value(1)).current;
  const tabSlideX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const prev = prevTabRef.current;
    if (prev.tab === tab && prev.sub === settingsSubScreen) return;
    const order: Record<string, number> = { home: -1, chat: 0, logs: 1, pulse: 2, settings: 3, approvals: 3, artifacts: 3 };
    const dirNum = prev.tab !== tab
      ? ((order[tab] ?? 0) >= (order[prev.tab] ?? 0) ? 1 : -1)
      : (settingsSubScreen === 'main' ? -1 : 1);
    prevTabRef.current = { tab, sub: settingsSubScreen };
    if (Platform.OS === 'web') {
      setTabAnimState(s => ({ tick: s.tick + 1, dir: dirNum >= 0 ? 'right' : 'left' }));
      return;
    }
    tabOpacity.setValue(0);
    tabSlideX.setValue(dirNum * 20);
    Animated.parallel([
      Animated.timing(tabOpacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.poly(4)),
        useNativeDriver: true,
      }),
      Animated.timing(tabSlideX, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.poly(4)),
        useNativeDriver: true,
      }),
    ]).start();
  }, [tab, settingsSubScreen, tabOpacity, tabSlideX]);

  const tabAnimStyle = useMemo(() => {
    if (Platform.OS === 'web') {
      if (tabAnimState.tick === 0) return undefined;
      const suffix = tabAnimState.tick % 2 === 0 ? 'A' : 'B';
      const animName = tabAnimState.dir === 'right' ? `tabEnterRight${suffix}` : `tabEnterLeft${suffix}`;
      return {
        animationName: animName,
        animationDuration: '280ms',
        animationTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
        animationFillMode: 'backwards',
      } as any;
    }
    return { opacity: tabOpacity, transform: [{ translateX: tabSlideX }] };
  }, [tabAnimState, tabOpacity, tabSlideX]);
  const [status, setStatus] = useState<Status>('idle');

  const swipeStateRef = useRef<{ tab: Tab; sub: SettingsSubScreen; status: Status; modalOpen: boolean }>({
    tab: 'chat',
    sub: 'main',
    status: 'idle',
    modalOpen: false,
  });

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    let startX = 0;
    let startY = 0;
    let startAt = 0;
    let tracking = false;

    const isHorizScrollable = (target: EventTarget | null, boundary: HTMLElement | null): boolean => {
      let el = target as HTMLElement | null;
      while (el && el !== boundary) {
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (el.scrollWidth > el.clientWidth + 4) {
          const ox = window.getComputedStyle(el).overflowX;
          if (ox === 'auto' || ox === 'scroll') return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const onTouchStart = (e: TouchEvent) => {
      const st = swipeStateRef.current;
      if (st.status !== 'connected' || st.tab === 'home' || st.modalOpen || openModalStack.length > 0) return;
      if (e.touches.length !== 1) { tracking = false; return; }
      const bodyEl = document.getElementById('cockpit-main-body');
      if (!bodyEl || !bodyEl.contains(e.target as Node)) { tracking = false; return; }
      const t = e.touches[0];
      if (t.clientX < 24) { tracking = false; return; }
      if (isHorizScrollable(e.target, bodyEl)) { tracking = false; return; }
      startX = t.clientX;
      startY = t.clientY;
      startAt = Date.now();
      tracking = true;
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      if (e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const dt = Date.now() - startAt;
      if (dt > 450 || Math.abs(dx) < 65 || Math.abs(dy) > 60 || Math.abs(dx) < Math.abs(dy) * 1.6) return;

      const st = swipeStateRef.current;
      if (st.tab === 'settings' && st.sub !== 'main') {
        if (dx > 0) setSettingsSubScreen('main');
        return;
      }
      const order: Tab[] = ['chat', 'logs', 'pulse', 'settings'];
      const currentKey: Tab = (st.tab === 'logs' || st.tab === 'pulse' || st.tab === 'settings') ? st.tab : 'chat';
      const idx = order.indexOf(currentKey);
      const nextIdx = dx < 0 ? idx + 1 : idx - 1;
      if (nextIdx >= 0 && nextIdx < order.length) {
        setTab(order[nextIdx]);
        setSettingsSubScreen('main');
      }
    };

    const onTouchCancel = () => { tracking = false; };
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchCancel);
    };
  }, []);
  const [error, setError] = useState('');
  const [events, setEvents] = useState<HermesEvent[]>([]);
  // `session.resume` mengembalikan `prompts` = approval/clarify yang MASIH ditahan
  // gateway. Buffer event cuma 80 item, jadi setelah pindah sesi kartu persetujuan
  // bisa hilang walau gateway masih menunggu jawaban. Hidrasi ulang dari snapshot.
  const hydratePendingPrompts = useCallback((sid: string, prompts: any[]) => {
    if (!sid || !Array.isArray(prompts) || !prompts.length) return;
    setEvents(prev => {
      const seen = new Set(prev.map((e: HermesEvent) => `${e.type}:${e.payload?.prompt_id}`));
      const synth: HermesEvent[] = [];
      for (const p of prompts) {
        if (!p?.prompt_id) continue;
        const type = p.kind === 'clarify' ? 'clarify.request' : 'approval.request';
        if (seen.has(`${type}:${p.prompt_id}`)) continue;
        synth.push({ type, session_id: sid, payload: p, receivedAt: Date.now() });
      }
      return synth.length ? [...synth, ...prev].slice(0, 120) : prev;
    });
  }, []);
  const resumeSessionHydrated = useCallback(async (sid: string) => {
    const client = rpcRef.current;
    if (!client) throw new Error('Hermes WebSocket is not connected');
    const r: any = await client.resumeSession(sid);
    if (client === rpcRef.current) hydratePendingPrompts(sid, r?.prompts);
    return r;
  }, [hydratePendingPrompts]);
  const [activeSession, setActiveSession] = useState('');
  const openSessionRef = useRef<((id: string) => Promise<void>) | null>(null);
  const sessionTargetVersionRef = useRef(0);
  const openChat = (id: string) => { void openSessionRef.current?.(id); };
  const [activeRuntimeSession, setActiveRuntimeSession] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const messagesRef = useRef<Message[]>([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const rpcRef = useRef<HermesRpcClient | null>(null);
  const profileRef = useRef<ConnectionProfile | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const bootstrappedRef = useRef(false);
  const [wsOpen, setWsOpen] = useState(false);
  const reconnectTimerRef = useRef<any>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectRef = useRef<() => void>(() => {});

  const [profileError, setProfileError] = useState('');
  const [currentProfileName, setCurrentProfileName] = useState('hermes-cockpit');
  const currentProfileNameRef = useRef('hermes-cockpit');
  useEffect(() => { currentProfileNameRef.current = currentProfileName; }, [currentProfileName]);
  const [availableProfiles, setAvailableProfiles] = useState<any[]>([]);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [newProfileModalOpen, setNewProfileModalOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [creatingProfile, setCreatingProfile] = useState(false);

  const [modelInfo, setModelInfo] = useState<any>(null);
  // Model MILIK SESI yang lagi dibuka (dari info session.resume). `modelInfo` itu level
  // profil/default, jadi pill-nya salah nampilin begitu pindah sesi.
  const [sessionModelInfo, setSessionModelInfo] = useState<any>(null);
  const [modelOptions, setModelOptions] = useState<any>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const modelRequestRef = useRef(0);
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState('');

  useEffect(() => {
    swipeStateRef.current = {
      tab,
      sub: settingsSubScreen,
      status,
      modalOpen: Boolean(modelModalOpen || profileModalOpen || newProfileModalOpen || themePickerOpen),
    };
  }, [tab, settingsSubScreen, status, modelModalOpen, profileModalOpen, newProfileModalOpen, themePickerOpen]);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [modelPickerError, setModelPickerError] = useState('');
  const [modelPickerNotice, setModelPickerNotice] = useState('');
  const [pendingModelConfirm, setPendingModelConfirm] = useState<{ provider: string; model: string; confirm: string; message: string } | null>(null);
  const [reasoningEffort, setReasoningEffort] = useState<string>(REASONING_AUTO);
  const [streamingReasoning, setStreamingReasoning] = useState('');
  const sessionReasoningMapRef = useRef<Record<string, string>>({});
  // Buffer reasoning.delta: provider bisa nembak 30-100 delta/detik, dan tiap delta
  // sebelumnya = 1 re-render penuh ChatScreen + restart animasi scroll. Sekarang
  // di-flush max 10x/detik (~100ms) — teks tetap kelihatan streaming, render turun ~10x.
  const reasoningBufferRef = useRef('');
  const reasoningFlushTimerRef = useRef<any>(null);
  const flushReasoningBuffer = useCallback((mode: 'flush' | 'clear' = 'flush') => {
    if (reasoningFlushTimerRef.current) {
      clearTimeout(reasoningFlushTimerRef.current);
      reasoningFlushTimerRef.current = null;
    }
    const pending = reasoningBufferRef.current;
    reasoningBufferRef.current = '';
    if (mode === 'clear' || !pending) return;
    setStreamingReasoning(prev => {
      const next = (prev + pending).slice(-8000);
      const sid = activeSessionRef.current;
      if (sid) sessionReasoningMapRef.current[sid] = next;
      return next;
    });
  }, []);
  const activeSessionRef = useRef(activeSession);
  useEffect(() => { activeSessionRef.current = activeSession; }, [activeSession]);
  const activeRuntimeSessionRef = useRef(activeRuntimeSession);
  useEffect(() => { activeRuntimeSessionRef.current = activeRuntimeSession; }, [activeRuntimeSession]);
  const [updatingReasoning, setUpdatingReasoning] = useState(false);
  const modelInfoRef = useRef<any>(null);
  useEffect(() => { modelInfoRef.current = modelInfo; }, [modelInfo]);
  const sessionModelInfoRef = useRef<any>(null);
  useEffect(() => { sessionModelInfoRef.current = sessionModelInfo; }, [sessionModelInfo]);

  const storageScope = `${profile?.id || 'none'}.${currentProfileName}`;
  const rest = useMemo(() => profile ? new HermesRestClient(profile, currentProfileName) : null, [profile, currentProfileName]);

  const loadModel = useCallback(async () => {
    if (!rest) return;
    try {
      const [info, cfg] = await Promise.all([
        rest.modelInfo().catch(() => null),
        rest.config().catch(() => null),
      ]);
      if (rest.activeProfileName !== currentProfileNameRef.current || !profileRef.current) return;
      if (info) setModelInfo(info);
      const effortRaw = cfg?.agent?.reasoning_effort;
      // Kosong/absen di config = "auto" (provider yang nentuin), bukan 'off'.
      setReasoningEffort(typeof effortRaw === 'string' && effortRaw.trim() ? effortRaw.trim() : REASONING_AUTO);
    } catch {}
  }, [rest]);

  const loadProfilesList = useCallback(async () => {
    if (!rest) return;
    try {
      const raw: any = await rest.profiles();
      const list = Array.isArray(raw) ? raw : (raw?.profiles || []);
      if (profileRef.current) setAvailableProfiles(list);
    } catch {}
  }, [rest]);

  useEffect(() => {
    if (status === 'connected') {
      loadModel();
      loadProfilesList();
    }
  }, [status, rest, loadModel, loadProfilesList]);

  const openModelPicker = async () => {
    setModelSearchQuery('');
    setModelPickerError('');
    setModelPickerNotice('');
    setPendingModelConfirm(null);
    setModelModalOpen(true);
    const request = ++modelRequestRef.current;
    setModelOptions(null);
    if (!rest) return;
    setLoadingModels(true);
    try {
      const opts = await rest.modelOptions();
      if (request === modelRequestRef.current) setModelOptions(opts);
    } catch (e: any) {
      if (request === modelRequestRef.current) setModelPickerError(safeText(e?.message || 'Failed to load model options.'));
    } finally {
      if (request === modelRequestRef.current) setLoadingModels(false);
    }
  };

  const selectModel = async (providerSlug: string, modelId: string, confirmToken?: string) => {
    if (!rest || switchingModel) return;
    const version = sessionTargetVersionRef.current;
    const isCurrent = () => sessionTargetVersionRef.current === version;
    setSwitchingModel(true);
    setModelPickerError('');
    setModelPickerNotice('');
    if (!confirmToken) setPendingModelConfirm(null);
    try {
      const rpc = rpcRef.current;
      let sid = activeRuntimeSession;
      let snapshot: any = null;
      // A failed resume must not turn a session change into a profile-wide write.
      if (activeSession && !sid) {
        snapshot = await resumeSessionHydrated(activeSession);
        if (!isCurrent()) return;
        sid = safeText(snapshot?.session_id || snapshot?.runtime_session_id || snapshot?.id);
        if (!sid) throw new Error('Could not resume this session. Reconnect and try again.');
        setActiveRuntimeSession(sid);
      }
      if (sid && !rpc) throw new Error('Reconnect before switching the session model.');
      if (rpc && sid) {
        // Newer Hermes Agent backends reject `/model` via `slash.exec` and require
        // revision-fenced `session.mutate` (`operation: 'model'`).
        let usedLegacyFallback = false;
        try {
          if (!snapshot || typeof snapshot.revision !== 'number' || typeof snapshot.execution_generation !== 'number') {
            snapshot = await resumeSessionHydrated(sid);
            if (!isCurrent()) return;
          }
          if (typeof snapshot?.revision !== 'number' || typeof snapshot?.execution_generation !== 'number') {
            throw new Error('method_missing_snapshot');
          }
          const payload: Record<string, any> = { model: modelId };
          if (providerSlug) payload.provider = providerSlug;
          if (confirmToken) payload.confirm = confirmToken;
          const res: any = await rpc.mutateSession({
            session_id: sid,
            request_id: makeId(),
            expected_revision: snapshot.revision,
            expected_generation: snapshot.execution_generation,
            operation: 'model',
            payload,
          });
          if (!isCurrent()) return;
          if (res?.status === 'confirmation_required' && res?.confirm) {
            setPendingModelConfirm({
              provider: providerSlug,
              model: modelId,
              confirm: String(res.confirm),
              message: safeText(res.confirm_message || 'This model selection requires confirmation.'),
            });
            return;
          }
          setPendingModelConfirm(null);
          if (res?.status === 'deferred') {
            setModelPickerNotice('Model switch queued for the next turn.');
            setSessionModelInfo({ model: modelId, provider: providerSlug });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
            return;
          }
        } catch (mutErr: any) {
          const msg = safeText(mutErr?.message || '');
          const isUnsupported = msg === 'method_missing_snapshot' || /method not found|-32601|unknown method|unsupported/i.test(msg);
          if (!isUnsupported) throw mutErr;
          usedLegacyFallback = true;
        }
        if (!isCurrent()) return;
        if (usedLegacyFallback) {
          const res: any = await rpc.slashExec(sid, `/model ${modelId}`);
          if (!isCurrent()) return;
          const out = safeText(res && (res.output || res.notice));
          if (!/Model switched/i.test(out)) {
            throw new Error(out || 'Failed to switch session model.');
          }
        }
        setSessionModelInfo({ model: modelId, provider: providerSlug });
      } else {
        await rest.setModel(providerSlug, modelId);
        if (!isCurrent()) return;
        setModelInfo((prev: any) => ({ ...prev, model: modelId, provider: providerSlug }));
      }
      setModelModalOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e: any) {
      if (!isCurrent()) return;
      setModelPickerError(activeSession
        ? sessionError(e, 'Failed to switch the chat model.')
        : safeText(e?.message || 'Failed to switch the profile model.'));
    } finally {
      setSwitchingModel(false);
    }
  };

  const selectReasoning = async (effort: string) => {
    if (!rest || updatingReasoning) return;
    setUpdatingReasoning(true);
    setModelPickerError('');
    try {
      // 'auto' dikirim sebagai string kosong: backend menganggapnya "not set"
      // lalu provider/rute yang nentuin effort-nya. Kalau dikirim literal "auto",
      // backend cuma warning "Unknown reasoning_effort" lalu jatuh ke medium.
      await rest.updateConfig({ agent: { reasoning_effort: effort === REASONING_AUTO ? '' : effort } });
      setReasoningEffort(effort);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e: any) {
      const msg = safeText(e?.message || 'Failed to update reasoning effort.');
      setModelPickerError(msg);
    } finally {
      setUpdatingReasoning(false);
    }
  };

  // Invalidate in-flight connections before changing authority or leaving the app.
  const connectionVersion = useRef(0);
  const resetConnection = useCallback(() => {
    connectionVersion.current++;
    sessionTargetVersionRef.current++;
    inFlightRef.current = null;
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    reconnectAttemptRef.current = 0;
    rpcRef.current?.close();
    rpcRef.current = null;
    setWsOpen(false);
    activeSessionRef.current = '';
    activeRuntimeSessionRef.current = '';
    messagesRef.current = [];
    setActiveSession('');
    setActiveRuntimeSession('');
    setMessages([]);
    setEvents([]);
    setStreamingReasoning('');
    flushReasoningBuffer('clear');
    sessionReasoningMapRef.current = {};
    setSessionModelInfo(null);
    setModelInfo(null);
    setReasoningEffort(REASONING_AUTO);
    modelRequestRef.current++;
    setModelModalOpen(false);
    setProfileModalOpen(false);
    setNewProfileModalOpen(false);
    setModelOptions(null);
    setLoadingModels(false);
    setError('');
  }, [flushReasoningBuffer]);

  const disconnect = async () => {
    const id = profile?.id;
    resetConnection();
    profileRef.current = null;
    setProfile(null);
    setStatus('idle');

    setAvailableProfiles([]);
    setTab('home');
    setSettingsSubScreen('main');
    if (id) setProfiles(await deleteProfile(id));
  };

  const switchProfile = async (pName: string) => {
    setProfileModalOpen(false);
    if (pName === currentProfileName) return;
    resetConnection();
    setCurrentProfileName(pName);
    currentProfileNameRef.current = pName;
    saveSelectedHermesProfile(pName).catch(() => undefined);
    await reconnectNow(false, pName);
    if (rpcRef.current?.connected) Haptics.selectionAsync().catch(() => undefined);
  };

  const createProfile = async () => {
    const name = newProfileName.trim().toLowerCase();
    if (!name || !rest || creatingProfile) return;
    setProfileError('');
    setCreatingProfile(true);
    try {
      await rest.createProfile({ name, clone_from: 'default', description: 'Created via Hermes Cockpit' });
      setNewProfileName('');
      setNewProfileModalOpen(false);
      await switchProfile(name);
    } catch (e: any) {
      setProfileError(e.message || 'Could not create this profile.');
    } finally {
      setCreatingProfile(false);
    }
  };

  // ---- WebSocket lifecycle -------------------------------------------------
  // `connect` used to close over `profile`, so every profile update produced a
  // new callback, re-fired the bootstrap effect and looped forever. Everything
  // below is ref-driven and stable, plus the socket now has an explicit
  // reconnect path: a Hermes WS ticket is single-use with a ~30s TTL, so after
  // a drop (phone sleep, network switch, backend restart) the old URL is dead
  // and a fresh ticket has to be minted.
  const scheduleReconnect = useCallback((reason?: string) => {
    if (reconnectTimerRef.current) return;
    const isBackground = Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const attempt = reconnectAttemptRef.current++;
    // Continuous persistent reconnect with bounded backoff (max 20s), never give up permanently
    const delay = Math.min(20000, 1000 * Math.pow(1.4, Math.min(attempt, 8)));
    // Only surface error status if in foreground and repeatedly failing, never alarm user on simple tab sleep
    if (!isBackground && attempt >= 3) {
      setStatus('error');
      setError(`WebSocket disconnected${reason ? ` (${reason})` : ''} · reconnecting…`);
    }
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      reconnectRef.current();
    }, delay);
  }, []);

  const attachRpcEvents = useCallback((rpc: HermesRpcClient) => {
    rpc.onEvent((event: HermesEvent) => {
      if (rpcRef.current !== rpc) return;
      setEvents(prev => [{ ...event, receivedAt: Date.now() }, ...prev].slice(0, 80));

      const evSid = event.session_id;
      const curStored = activeSessionRef.current;
      const curRuntime = activeRuntimeSessionRef.current;
      const isForActiveSession = !evSid || evSid === curStored || evSid === curRuntime;

      if (event.type === 'reasoning.delta') {
        const text = safeText(event.payload?.text ?? event.payload);
        if (text && !KAWAII_SPINNER_RE.test(text)) {
          if (evSid && !isForActiveSession) {
            sessionReasoningMapRef.current[evSid] = ((sessionReasoningMapRef.current[evSid] || '') + text).slice(-8000);
            return;
          }
          if (isForActiveSession) {
            reasoningBufferRef.current = (reasoningBufferRef.current + text).slice(-8000);
            if (!reasoningFlushTimerRef.current) {
              reasoningFlushTimerRef.current = setTimeout(() => flushReasoningBuffer('flush'), 100);
            }
          }
        }
      }

      // STRICT SESSION ISOLATION: Never let messages or tool execution leak into another session
      if (!isForActiveSession) return;

      if (event.type === 'message.delta') {
        const text = safeText(event.payload);
        if (isInternalContextBlob(text)) return;
        if (!hasStreamedThisTurn) {
          hasStreamedThisTurn = true;
          playVoiceAlert('streaming');
        }
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last?.role === 'assistant' && !last.parts?.some(p => p.kind !== 'text')) return [...prev.slice(0, -1), { ...last, text: last.text + text, parts: [{ kind: 'text', text: last.text + text }] }];
          return [...prev, { id: makeId(), role: 'assistant', text, parts: [{ kind: 'text', text }], at: Date.now() }];
        });
      }
      if (event.type === 'message.complete') {
        hasStreamedThisTurn = false;
        flushReasoningBuffer('flush'); // jangan sampai sisa buffer nyangkut ke turn berikutnya
        setStreamingReasoning?.('');
        const rawContent = safeText(event.payload?.text ?? event.payload?.message?.content ?? event.payload?.content ?? event.payload?.message ?? event.payload).trim();
        const currentModel = sessionModelInfoRef.current?.model || modelInfoRef.current?.model || '';
        setMessages(prev => {
          const last = prev[prev.length - 1];
          const finalText = rawContent || (last?.role === 'assistant' ? last.text : '');
          if (!finalText.trim()) return prev;

          const parts = parseMessageParts(finalText, 'assistant');
          const completed: Message = {
            id: (last?.role === 'assistant' && last.id) ? last.id : makeId(),
            role: 'assistant',
            text: finalText,
            parts,
            at: (last?.role === 'assistant' && last.at) ? last.at : Date.now(),
            model: currentModel
          };

          if (last?.role === 'assistant') {
            return [...prev.slice(0, -1), completed];
          }
          return [...prev, completed];
        });
      }
      if (event.type === 'status.update') {
        const kind = safeText(event.payload?.kind);
        const text = safeText(event.payload?.text);
        if (/tool|skill/i.test(kind) && text) {
          const name = text.split(/\s+/)[0] || kind;
          const part: NonTextPart = { kind: toolKind(name), name, status: 'running', summary: text };
          const nextMessage: Message = { id: makeId(), role: 'tool', text: '', parts: [part], at: Date.now() };
          setMessages(prev => [...prev, nextMessage]);
        } else if (text) {
          const part: NonTextPart = { kind: 'thought', name: 'thought', status: 'running', summary: text };
          const nextMessage: Message = { id: makeId(), role: 'system', text: '', parts: [part], at: Date.now() };
          setMessages(prev => [...prev, nextMessage]);
        }
      }
      if (event.type === 'review.summary') {
        const text = safeText(event.payload?.text ?? event.payload?.summary ?? event.payload).trim();
        if (text) {
          const sysMsg: Message = {
            id: makeId(),
            role: 'system',
            text: text,
            at: Date.now()
          };
          setMessages(prev => [...prev, sysMsg]);
        }
      }
    });
  }, [flushReasoningBuffer]);

  // Opens one socket for an already-authenticated profile (wsTicket or token).
  const openRpc = useCallback(async (runtimeProfile: ConnectionProfile, profName?: string) => {
    rpcRef.current?.close();
    activeRuntimeSessionRef.current = '';
    setActiveRuntimeSession('');
    const activeProf = profName || currentProfileNameRef.current;
    const rpc = new HermesRpcClient(runtimeProfile, activeProf);
    rpcRef.current = rpc;
    attachRpcEvents(rpc);
    let opened = false;
    rpc.onClose(info => {
      if (rpcRef.current !== rpc) return;
      setWsOpen(false);
      if (info.byClient) return; // deliberate close (new connect / unmount)
      if (!opened) return; // never established: let connect() surface the error
      scheduleReconnect(`code ${info.code}${info.reason ? ` ${info.reason}` : ''}`);
    });
    try {
      await rpc.connect();
    } catch (error) {
      rpc.close();
      if (rpcRef.current === rpc) rpcRef.current = null;
      throw error;
    }
    if (rpcRef.current !== rpc) return;
    opened = true;
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    setWsOpen(true);
    reconnectAttemptRef.current = 0;
  }, [attachRpcEvents, scheduleReconnect]);

  // Full connect: probe the dashboard, authenticate, open the socket.
  const connect = useCallback((target?: ConnectionProfile | null, automatic = false) => {
    const targetProfile = target ?? profileRef.current;
    if (!targetProfile) return Promise.resolve();
    if (inFlightRef.current) return inFlightRef.current;
    const version = connectionVersion.current;
    const run = (async () => {
      setStatus('testing'); setError('');
      try {
        const prepared = await prepareConnectionProfile(targetProfile);
        if (version !== connectionVersion.current) return;
        await openRpc(prepared.profile);
        if (version !== connectionVersion.current) return;
        setStatus('connected');
        const updated = { ...prepared.profile, wsTicket: undefined, lastUsedAt: Date.now() };
        profileRef.current = updated;
        setProfile(updated);
        const saved = await upsertProfile(updated);
        if (version !== connectionVersion.current) return;
        setProfiles(saved);
        setTab('chat');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } catch (e: any) {
        if (version !== connectionVersion.current) return;
        setWsOpen(false);
        setTab('home');
        if (e instanceof SignInRequired) {
          setStatus('idle');
          if (!automatic) setError(e.message);
        } else {
          setStatus('error');
          setError(e?.message || String(e));
        }
      }
    })();
    inFlightRef.current = run;
    run.finally(() => { if (inFlightRef.current === run) inFlightRef.current = null; });
    return run;
  }, [openRpc]);

  // Reconnect: mint a fresh single-use ticket on the existing cookie session and
  // only fall back to a full password login when that session is gone.
  const reconnectNow = useCallback((silent = true, profName?: string) => {
    const target = profileRef.current;
    if (!target) return Promise.resolve();
    if (inFlightRef.current) return inFlightRef.current;
    const version = connectionVersion.current;
    const activeProf = profName || currentProfileNameRef.current;
    const run = (async () => {
      if (!silent) setStatus('testing');
      try {
        let runtime: ConnectionProfile | null = null;
        try {
          const restClient = new HermesRestClient(target, activeProf);
          const fresh = await restClient.wsTicket();
          if (fresh?.ticket) runtime = { ...target, token: '', authMode: 'password', wsTicket: fresh.ticket, activeProfileName: activeProf };
        } catch {}
        if (version !== connectionVersion.current) return;
        if (!runtime) {
          const prepared = await prepareConnectionProfile(target);
          if (version !== connectionVersion.current) return;
          runtime = { ...prepared.profile, activeProfileName: activeProf };
        }
        await openRpc(runtime, activeProf);
        if (version !== connectionVersion.current) return;
        setStatus('connected');
        setError('');
      } catch (e: any) {
        if (version !== connectionVersion.current) return;
        if (e instanceof SignInRequired) {
          resetConnection();
          profileRef.current = null;
          setProfile({ ...target, password: undefined, wsTicket: undefined, token: '' });
          setStatus('idle');
          setTab('home');
          setError('Your dashboard session expired. Sign in again.');
          return;
        }
        setWsOpen(false);
        scheduleReconnect(e?.message);
      }
    })();
    inFlightRef.current = run;
    run.finally(() => { if (inFlightRef.current === run) inFlightRef.current = null; });
    return run;
  }, [openRpc, resetConnection, scheduleReconnect]);

  useEffect(() => { reconnectRef.current = () => { void reconnectNow(false); }; }, [reconnectNow]);

  // Coming back to the foreground (phone unlocked / tab focused) with a dead
  // socket should reconnect silently without resetting UI state or dropping tabs.
  useEffect(() => {
    const kick = () => {
      if (!profileRef.current) return;
      reconnectAttemptRef.current = 0;
      if (rpcRef.current?.connected) {
        rpcRef.current.ping().catch(() => undefined);
        return;
      }
      void reconnectNow(true);
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const onVisible = () => { if (document.visibilityState === 'visible') kick(); };
      document.addEventListener('visibilitychange', onVisible);
      return () => document.removeEventListener('visibilitychange', onVisible);
    }
    const sub = AppState.addEventListener('change', s => { if (s === 'active') kick(); });
    return () => sub.remove();
  }, [reconnectNow]);

  useEffect(() => {
    // Bootstrap exactly once: load saved profiles, fall back to the default
    // backend, then run a single connect attempt.
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    let unmounted = false;
    loadProfiles().then(async (p) => {
      if (unmounted) return;
      setProfiles(p);
      const savedHermesProf = await loadSelectedHermesProfile();
      if (unmounted) return;
      if (savedHermesProf) {
        setCurrentProfileName(savedHermesProf);
        currentProfileNameRef.current = savedHermesProf;
      }
      let targetProfile = p[0];
      if (!targetProfile) {
        targetProfile = {
          id: 'primary-profile',
          name: 'Hermes Agent',
          // Automatically use current origin when served as PWA
          baseUrl: typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
            ? window.location.origin
            : '',
          token: '',
          username: '',
          password: '',
          authMode: 'password',
          createdAt: Date.now(),
          lastUsedAt: Date.now(),
        };

      }
      setProfile(targetProfile);
      await connect(targetProfile, true);
    }).catch(() => {
      if (!unmounted) setTab('home');
    });
    return () => {
      unmounted = true;
      connectionVersion.current++;
      sessionTargetVersionRef.current++;
      if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
      rpcRef.current?.close();
    };
  }, [connect]);

  return (
    <ThemeContext.Provider value={{ colors: currentColors, styles: currentStyles, isDark, themePreset, toggleTheme, setThemePreset, openThemePicker }}>
      <SafeAreaProvider>
        <SafeAreaView nativeID={tab !== 'home' ? 'cockpit-safe' : 'cockpit-safe-home'} style={currentStyles.safe} edges={Platform.OS === 'web' ? [] : ['top', 'bottom', 'left', 'right']}>
          <View style={currentStyles.root}>
          {tab !== 'home' ? (
            <Header
              profile={profile}
              status={wsOpen ? 'connected' : status === 'connected' ? 'error' : status}
              active={tab}
              modelInfo={modelInfo}
              reasoningEffort={reasoningEffort}
              onModelPress={openModelPicker}
              onStatusPress={() => { setTab('settings'); setSettingsSubScreen('main'); }}
              showSidebarToggle={isDesktop}
              sidebarHidden={desktopSidebarHidden}
              onToggleSidebar={toggleDesktopSidebar}
              showMobileMenu={!isDesktop && tab !== 'chat'}
              onOpenMobileMenu={() => setMobileDrawerSignal(n => n + 1)}
              showCenterNav={isDesktop && desktopSidebarHidden}
              onSelectTab={(next: Tab) => { setTab(next); setSettingsSubScreen('main'); }}
              onBack={
                tab === 'settings' && settingsSubScreen !== 'main' ? () => setSettingsSubScreen('main') :
                undefined
              }
            />
          ) : null}
          <View nativeID="cockpit-main-body" style={[styles.body, { overflow: 'hidden', backgroundColor: currentColors.bg }, isDesktop && tab !== 'home' && { flexDirection: 'row' }]}>
            <LinearGradient colors={currentColors.bgGradient} style={StyleSheet.absoluteFill} />
            {Platform.OS === 'web' ? (
              <>
                <View pointerEvents="none" nativeID="cockpit-liquid-backdrop" style={StyleSheet.absoluteFill} />
                <View pointerEvents="none" nativeID="cockpit-liquid-grain" style={StyleSheet.absoluteFill} />
              </>
            ) : null}
            {tab === 'home' && (
              <View style={{ flex: 1, zIndex: 1 }}>
                <ConnectScreen isDesktop={isDesktop} profiles={profiles} active={profile} status={status} error={error} onSelect={setProfile} onSave={connect} onDelete={async (id: string) => { setProfiles(await deleteProfile(id)); if (profile?.id === id) setProfile(null); }} />
              </View>
            )}

            {/* Chat stays mounted so typed prompt text, attachments, and scroll position are fully preserved across tab switches */}
            <View
              style={[
                { zIndex: 1 },
                tab === 'chat'
                  ? { flex: 1, minWidth: 0 }
                  : (isDesktop && tab !== 'home')
                    ? { flexGrow: 0, flexShrink: 0 }
                    : { display: 'none' },
              ]}
            >
              <ChatScreen
                key={storageScope}
                storageScope={storageScope}
                openSessionRef={openSessionRef}
                sessionTargetVersionRef={sessionTargetVersionRef}
                rest={rest}
                rpc={rpcRef.current}
                getRpc={() => rpcRef.current}
                events={events}
                setEvents={setEvents}
                currentProfileName={currentProfileName}
                onProfilePress={() => setProfileModalOpen(true)}
                onNewProfilePress={() => setNewProfileModalOpen(true)}
                onNavigate={(nextTab: Tab, sub: SettingsSubScreen = 'main') => { setTab(nextTab); setSettingsSubScreen(sub); }}
                isDesktop={isDesktop}
                showDesktopSidebar={isDesktop && tab !== 'home'}
                desktopSidebarHidden={desktopSidebarHidden}
                onEnsureDesktopSidebarVisible={ensureDesktopSidebarVisible}
                openDrawerSignal={mobileDrawerSignal}
                activeTab={tab}
                onSelectTab={(next: Tab) => { setTab(next); setSettingsSubScreen('main'); }}
                chatTabAnimStyle={tabAnimStyle}
                connected={status === 'connected' && wsOpen}
                status={status}
                activeSession={activeSession}
                setActiveSession={setActiveSession}
                activeRuntimeSession={activeRuntimeSession}
                setActiveRuntimeSession={setActiveRuntimeSession}
                messages={messages}
                setMessages={setMessages}
                modelInfo={modelInfo}
                sessionModelInfo={sessionModelInfo}
                setSessionModelInfo={setSessionModelInfo}
                reasoningEffort={reasoningEffort}
                onModelPress={openModelPicker}
                streamingReasoning={streamingReasoning}
                setStreamingReasoning={setStreamingReasoning}
                flushReasoningBuffer={flushReasoningBuffer}
                sessionReasoningMapRef={sessionReasoningMapRef}
                activeSessionRef={activeSessionRef}
                messagesRef={messagesRef}
                onReconnect={() => reconnectNow(false)}
                onPendingPrompts={hydratePendingPrompts}
              />
            </View>

            {tab !== 'chat' && tab !== 'home' ? (
              <Animated.View key={storageScope} style={[{ flex: 1, minWidth: 0, zIndex: 1 }, tabAnimStyle]}>
                <View style={{ flex: 1, width: '100%' }}>
                  {tab === 'logs' && <LogsScreen rest={rest} />}
                  {tab === 'pulse' && (
                    <PulseScreen rest={rest} onOpenChat={openChat} />
                  )}
                  {tab === 'settings' && settingsSubScreen === 'main' && (
                    <SettingsScreen
                      rest={rest}
                      profile={profile}
                      onOpenSubScreen={setSettingsSubScreen}
                      connected={wsOpen}
                      onDisconnect={disconnect}
                    />
                  )}
                  {tab === 'settings' && settingsSubScreen === 'skills' && (
                    <SkillsScreen rest={rest} onBack={() => setSettingsSubScreen('main')} />
                  )}
                  {tab === 'settings' && settingsSubScreen === 'artifacts' && (
                    <ArtifactsScreen rest={rest} onBack={() => setSettingsSubScreen('main')} />
                  )}
                  {tab === 'settings' && settingsSubScreen === 'mcp' && (
                    <McpScreen rest={rest} onBack={() => setSettingsSubScreen('main')} />
                  )}
                  {tab === 'settings' && settingsSubScreen === 'cron' && (
                    <CronScreen rest={rest} onBack={() => setSettingsSubScreen('main')} />
                  )}
                  {tab === 'approvals' && <PulseScreen rest={rest} onOpenChat={openChat} onBack={() => setTab('settings')} />}
                  {tab === 'artifacts' && <ArtifactsScreen rest={rest} onBack={() => setTab('settings')} />}
                </View>
              </Animated.View>
            ) : null}
          </View>

          {/* Model Selection Bottom Sheet */}
          <SmoothModal
            visible={modelModalOpen}
            onRequestClose={() => setModelModalOpen(false)}
            variant="sheet"
            scrimStyle={styles.modelModalScrim}
            panelStyle={[styles.modelBottomSheet, windowHeight < 500 && { maxHeight: '98%', paddingBottom: 8, gap: 6 }]}
          >
              {windowHeight >= 500 ? <View style={styles.sheetDragHandle} /> : null}
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>Select AI Model</Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    Active: {sessionModelInfo?.model || modelInfo?.model || 'Loading…'}
                    {(sessionModelInfo?.provider || modelInfo?.provider) ? ` (${sessionModelInfo?.provider || modelInfo?.provider})` : ''}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setModelModalOpen(false)}
                  style={({ pressed, hovered }: any) => [
                    styles.iconButton,
                    hovered && styles.iconButtonHover,
                    pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
                  ]}
                  accessibilityLabel="Close model picker"
                >
                  <Ionicons name="close-outline" size={20} color={colors.text} />
                </Pressable>
              </View>

              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 12, paddingBottom: 8 }}
                showsVerticalScrollIndicator={false}
              >
                {/* Reasoning Effort Section */}
                <View style={styles.reasoningSection}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.reasoningLabel}>Reasoning effort</Text>
                    {updatingReasoning ? <ActivityIndicator size="small" color={colors.primary} /> : null}
                  </View>
                  <View style={styles.reasoningRow}>
                    <SlidingThumb
                      count={REASONING_OPTIONS.length}
                      index={Math.max(0, REASONING_OPTIONS.findIndex(o => o.value === (reasoningEffort || REASONING_AUTO)))}
                      borderRadius={6}
                    />
                    {REASONING_OPTIONS.map(opt => {
                      const active = (reasoningEffort || REASONING_AUTO) === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          disabled={updatingReasoning || switchingModel}
                          aria-pressed={active}
                          onPress={() => selectReasoning(opt.value)}
                          style={({ pressed }: any) => [
                            styles.reasoningPill,
                            pressed && { opacity: 0.78, transform: [{ scale: 0.95 }] },
                          ]}
                        >
                          <Text style={[styles.reasoningPillText, active && styles.reasoningPillTextActive]}>
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {reasoningEffort === REASONING_AUTO ? (
                    <Text style={styles.muted}>Auto: effort is decided by the model/provider, not forced here.</Text>
                  ) : null}
                </View>

                <View style={styles.sidebarSearchWrap}>
                  <Ionicons name="search-outline" size={14} color={colors.muted} />
                  <TextInput
                    value={modelSearchQuery}
                    onChangeText={setModelSearchQuery}
                    accessibilityLabel="Filter models or providers"
                    placeholder="Filter models or providers…"
                    placeholderTextColor={colors.faint}
                    style={styles.chatSearchInput}
                    autoCapitalize="none"
                  />
                  {modelSearchQuery ? (
                    <Pressable accessibilityLabel="Clear model filter" onPress={() => setModelSearchQuery('')} hitSlop={8}>
                      <Ionicons name="close-circle" size={15} color={colors.muted} />
                    </Pressable>
                  ) : null}
                </View>

                {modelPickerError ? (
                  <View style={{ backgroundColor: isDark ? 'rgba(239,68,68,0.14)' : 'rgba(220,38,38,0.08)', borderWidth: 1, borderColor: colors.bad, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8 }}>
                    <Text role="alert" style={styles.error}>{modelPickerError}</Text>
                  </View>
                ) : null}
                {modelPickerNotice ? (
                  <View style={{ backgroundColor: isDark ? 'rgba(34,197,94,0.12)' : 'rgba(22,163,74,0.08)', borderWidth: 1, borderColor: colors.good, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8 }}>
                    <Text style={styles.success}>{modelPickerNotice}</Text>
                  </View>
                ) : null}
                {pendingModelConfirm ? (
                  <View style={{ backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : 'rgba(217,119,6,0.08)', borderWidth: 1, borderColor: colors.warn, borderRadius: 12, padding: 12, gap: 8 }}>
                    <Text style={{ color: colors.text, fontSize: 12, lineHeight: 17 }}>{pendingModelConfirm.message}</Text>
                    <View style={styles.row}>
                      <Button text="Cancel" secondary disabled={switchingModel} onPress={() => setPendingModelConfirm(null)} />
                      <Button text="Confirm switch" disabled={switchingModel} icon="checkmark-outline" onPress={() => void selectModel(pendingModelConfirm.provider, pendingModelConfirm.model, pendingModelConfirm.confirm)} />
                    </View>
                  </View>
                ) : null}
                {switchingModel || loadingModels ? (
                  <LoadingBlock label={switchingModel ? "Switching model…" : "Loading models…"} compact />
                ) : !modelOptions && modelPickerError ? (
                  <Button text="Retry" secondary onPress={openModelPicker} />
                ) : (
                  <View style={{ gap: 10 }}>
                    {(() => {
                      const q = modelSearchQuery.trim().toLowerCase();
                      const providers = (modelOptions?.providers || [])
                        .map((prov: any) => {
                          const list = (prov.models || []).filter((m: string) =>
                            !q || m.toLowerCase().includes(q) || String(prov.name || prov.slug || '').toLowerCase().includes(q)
                          );
                          return { ...prov, models: list };
                        })
                        .filter((p: any) => p.models.length > 0);
                      if (!providers.length) {
                        return <Text style={styles.mutedCenter}>{q ? `No models matching “${modelSearchQuery}”.` : 'No models available for this profile.'}</Text>;
                      }
                      const currentModel = sessionModelInfo?.model || modelInfo?.model;
                      const currentProvider = sessionModelInfo?.provider || modelInfo?.provider;
                      return providers.map((prov: any) => (
                        <View key={prov.slug} style={styles.providerGroup}>
                          <Text style={styles.providerHeader}>{prov.name}</Text>
                          {prov.models.map((m: string) => {
                            const isCur = m === currentModel && (!currentProvider || prov.slug === currentProvider);
                            return (
                              <Pressable
                                key={m}
                                accessibilityLabel={`${m} · ${prov.name || prov.slug}`}
                                aria-pressed={isCur}
                                style={({ pressed, hovered }: any) => [
                                  styles.modelOptionItem,
                                  isCur && styles.modelOptionSelected,
                                  hovered && !isCur && { borderColor: colors.strokeStrong },
                                  pressed && { opacity: 0.78, transform: [{ scale: 0.99 }] },
                                ]}
                                onPress={() => selectModel(prov.slug, m)}
                              >
                                <View style={{ flex: 1 }}>
                                  <Text style={[styles.modelOptionTitle, isCur && { color: colors.primary }]}>{m}</Text>
                                  <Text style={styles.modelOptionSub}>{prov.slug}</Text>
                                </View>
                                {isCur ? <Ionicons name="checkmark-circle" size={18} color={colors.primary} /> : <Ionicons name="chevron-forward" size={16} color={colors.faint} />}
                              </Pressable>
                            );
                          })}
                        </View>
                      ));
                    })()}
                  </View>
                )}
              </ScrollView>
          </SmoothModal>

          {/* Profile Switcher Modal */}
          <SmoothModal
            visible={profileModalOpen}
            onRequestClose={() => setProfileModalOpen(false)}
            variant="dialog"
            scrimStyle={styles.modelModalScrim}
            panelStyle={[styles.modelModal, { maxHeight: '76%' }]}
          >
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sectionTitle}>Switch Profile</Text>
                    <Text style={styles.muted}>Pick the active profile for your working session.</Text>
                  </View>
                  <Pressable
                    accessibilityLabel="Close profile switcher"
                    onPress={() => setProfileModalOpen(false)}
                    style={({ pressed, hovered }: any) => [
                      styles.iconButton,
                      hovered && styles.iconButtonHover,
                      pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
                    ]}
                  >
                    <Ionicons name="close-outline" size={20} color={colors.text} />
                  </Pressable>
                </View>
                <ScrollView contentContainerStyle={{ gap: 6, paddingBottom: 6 }} showsVerticalScrollIndicator={false}>
                  {availableProfiles.map((p: any) => {
                    const isCur = p.name === currentProfileName;
                    return (
                      <Pressable
                        key={p.name}
                        accessibilityLabel={p.name}
                        aria-pressed={isCur}
                        style={({ pressed, hovered }: any) => [
                          styles.modelOptionItem,
                          isCur && styles.modelOptionSelected,
                          hovered && !isCur && { borderColor: colors.strokeStrong },
                          pressed && { opacity: 0.78, transform: [{ scale: 0.99 }] },
                        ]}
                        onPress={() => switchProfile(p.name)}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.modelOptionTitle, isCur && { color: colors.primary }]}>{p.name}</Text>
                          <Text style={styles.modelOptionSub}>{p.model || 'Default model'} {p.is_default ? '· Primary' : ''}</Text>
                        </View>
                        {isCur ? <Ionicons name="checkmark-circle" size={18} color={colors.primary} /> : <Ionicons name="chevron-forward" size={16} color={colors.faint} />}
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <Button icon="add-outline" text="Create New Profile" secondary onPress={() => { setProfileError(''); setProfileModalOpen(false); setNewProfileModalOpen(true); }} />
          </SmoothModal>

          {/* Theme Preset Picker Modal */}
          <SmoothModal
            visible={themePickerOpen}
            onRequestClose={() => setThemePickerOpen(false)}
            variant="dialog"
            scrimStyle={styles.modelModalScrim}
            panelStyle={[styles.modelModal, { maxHeight: '80%' }]}
          >
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sectionTitle}>Theme &amp; palette</Text>
                    <Text style={styles.muted}>Color palette &amp; appearance</Text>
                  </View>
                  <Pressable
                    accessibilityLabel="Close theme picker"
                    onPress={() => setThemePickerOpen(false)}
                    style={({ pressed, hovered }: any) => [
                      styles.iconButton,
                      hovered && styles.iconButtonHover,
                      pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
                    ]}
                  >
                    <Ionicons name="close-outline" size={20} color={colors.text} />
                  </Pressable>
                </View>

                <View style={[styles.drawerFilterRow, { gap: 0 }]}>
                  <SlidingThumb count={2} index={isDark ? 0 : 1} borderRadius={8} />
                  <Pressable
                    onPress={() => { if (!isDark) toggleTheme(); }}
                    style={({ pressed }: any) => [
                      styles.drawerFilterPill,
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Ionicons name="moon-outline" size={13} color={isDark ? colors.primary : colors.muted} />
                      <Text style={[styles.drawerFilterText, { color: isDark ? colors.text : colors.muted }]}>Dark</Text>
                    </View>
                  </Pressable>
                  <Pressable
                    onPress={() => { if (isDark) toggleTheme(); }}
                    style={({ pressed }: any) => [
                      styles.drawerFilterPill,
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Ionicons name="sunny-outline" size={13} color={!isDark ? colors.primary : colors.muted} />
                      <Text style={[styles.drawerFilterText, { color: !isDark ? colors.text : colors.muted }]}>Light</Text>
                    </View>
                  </Pressable>
                </View>

                <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
                  {THEME_PRESETS.map((preset) => {
                    const selected = themePreset === preset.id;
                    return (
                      <Pressable
                        key={preset.id}
                        onPress={() => {
                          setThemePreset(preset.id);
                        }}
                        style={({ pressed, hovered }: any) => [
                          styles.themePresetRow,
                          selected && styles.themePresetRowActive,
                          hovered && !selected && { borderColor: colors.strokeStrong },
                          pressed && { opacity: 0.78, transform: [{ scale: 0.99 }] },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={[styles.modelOptionTitle, selected && { color: colors.primary }]}>{preset.name}</Text>
                            {selected ? <Ionicons name="checkmark-circle" size={15} color={colors.primary} /> : null}
                          </View>
                          <Text style={styles.modelOptionSub}>{preset.tag}</Text>
                        </View>
                        <View style={styles.themeSwatchWrap}>
                          {preset.stops.map((hex) => (
                            <View key={hex} style={[styles.themeSwatchChip, { backgroundColor: hex }]} />
                          ))}
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
          </SmoothModal>

          {/* New Profile Modal */}
          <SmoothModal
            visible={newProfileModalOpen}
            onRequestClose={() => setNewProfileModalOpen(false)}
            variant="dialog"
            scrimStyle={styles.modelModalScrim}
            panelStyle={[styles.modelModal, { maxWidth: 420 }]}
          >
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>New Profile</Text>
                  <Pressable
                    accessibilityLabel="Close new profile dialog"
                    onPress={() => setNewProfileModalOpen(false)}
                    style={({ pressed, hovered }: any) => [
                      styles.iconButton,
                      hovered && styles.iconButtonHover,
                      pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
                    ]}
                  >
                    <Ionicons name="close-outline" size={20} color={colors.text} />
                  </Pressable>
                </View>
                <Text style={styles.muted}>Create a new profile with its own memory, skills, and config.</Text>
                <Label text="Profile Name" />
                <Input value={newProfileName} onChangeText={setNewProfileName} placeholder="e.g. my-work" autoCapitalize="none" accessibilityLabel="Profile name" onSubmitEditing={createProfile} />
                {profileError ? <Text role="alert" style={styles.error}>{profileError}</Text> : null}
                <Button disabled={creatingProfile || !newProfileName.trim()} icon="add" text={creatingProfile ? "Creating..." : "Create Profile"} onPress={createProfile} />
          </SmoothModal>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
    </ThemeContext.Provider>
  );
}

function Header({
  profile,
  status,
  active,
  modelInfo,
  reasoningEffort,
  onModelPress,
  onStatusPress,
  onBack,
  showSidebarToggle,
  sidebarHidden,
  onToggleSidebar,
  showMobileMenu,
  onOpenMobileMenu,
  showCenterNav,
  onSelectTab,
}: {
  profile: ConnectionProfile | null;
  status: Status;
  active: Tab;
  modelInfo?: any;
  reasoningEffort?: string;
  onModelPress?: () => void;
  onStatusPress: () => void;
  onBack?: () => void;
  showSidebarToggle?: boolean;
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
  showMobileMenu?: boolean;
  onOpenMobileMenu?: () => void;
  showCenterNav?: boolean;
  onSelectTab?: (t: Tab) => void;
}) {
  const { colors, styles, isDark, toggleTheme, openThemePicker } = useTheme();
  const { width } = useWindowDimensions();
  const activeNavTab = active === 'logs' || active === 'pulse' || active === 'settings' ? active : 'chat';

  return (
    <View nativeID="cockpit-header" style={styles.headerCompact}>
      {/* Left side: Sidebar toggle (desktop) + Back button (if any) + Logo */}
      <View style={[styles.headerLeftRow, showCenterNav && { flex: 1, minWidth: 0 }]}>
        {showSidebarToggle && onToggleSidebar ? (
          <Pressable
            nativeID="cockpit-sidebar-toggle"
            onPress={onToggleSidebar}
            style={({ pressed, hovered }: any) => [
              styles.headerBack,
              !sidebarHidden && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
            ]}
            accessibilityLabel={sidebarHidden ? 'Show sidebar' : 'Hide sidebar'}
            {...(Platform.OS === 'web' ? ({ title: sidebarHidden ? 'Show sidebar (Ctrl+B)' : 'Hide sidebar (Ctrl+B)' } as any) : {})}
          >
            <Octicons
              name={sidebarHidden ? 'sidebar-expand' : 'sidebar-collapse'}
              size={15}
              color={sidebarHidden ? colors.primary : colors.text}
            />
          </Pressable>
        ) : null}
        {showMobileMenu && onOpenMobileMenu && !onBack ? (
          <Pressable
            onPress={onOpenMobileMenu}
            hitSlop={6}
            style={({ pressed, hovered }: any) => [
              styles.headerBack,
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
            ]}
            accessibilityLabel="Open menu"
          >
            <Ionicons name="menu-outline" size={21} color={colors.text} />
          </Pressable>
        ) : null}
        {onBack ? (
          <Pressable
            onPress={onBack}
            style={({ pressed, hovered }: any) => [
              styles.headerBack,
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
            ]}
            accessibilityLabel="Back"
          >
            <Ionicons name="chevron-back" size={19} color={colors.text} />
          </Pressable>
        ) : null}
        <View style={styles.logoRow}>
          <Text style={[styles.logoText, width < 360 && { fontSize: 10, letterSpacing: 0.5 }]}>HERMES COCKPIT</Text>
        </View>
      </View>

      {/* Center slot (desktop when sidebar is hidden): quick tab switcher */}
      {showCenterNav && onSelectTab ? (
        <View style={[styles.headerCenterNav, webEnterAnim('modalFadeIn', 180)]} nativeID="cockpit-header-center-nav">
          {tabs.map(t => {
            const isActive = activeNavTab === t.id;
            return (
              <Pressable
                key={t.id}
                aria-pressed={isActive}
                accessibilityLabel={t.label}
                onPress={() => onSelectTab(t.id)}
                style={({ pressed, hovered }: any) => [
                  styles.headerCenterNavBtn,
                  isActive && styles.headerCenterNavBtnActive,
                  !isActive && hovered && { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)' },
                  pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
                ]}
              >
                <Ionicons name={t.icon} size={13} color={isActive ? colors.primary : colors.muted} />
                <Text style={[styles.headerCenterNavText, isActive && styles.headerCenterNavTextActive]} numberOfLines={1}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Right side: Palette picker + Switch night/light mode */}
      <View style={[styles.headerRightRow, showCenterNav && { flex: 1, justifyContent: 'flex-end' }]}>
        <Pressable
          onPress={openThemePicker}
          hitSlop={6}
          style={({ pressed, hovered }: any) => [
            styles.themePresetBtn,
            hovered && styles.iconButtonHover,
            pressed && { opacity: 0.7, transform: [{ scale: 0.95 }] },
          ]}
          accessibilityLabel="Choose color theme"
        >
          <Ionicons name="color-palette-outline" size={15} color={colors.primary} />
          <View style={styles.themePresetDot} />
        </Pressable>
        <Pressable
          onPress={toggleTheme}
          hitSlop={6}
          style={({ pressed, hovered }: any) => [
            styles.themeToggleBtn,
            hovered && styles.iconButtonHover,
            pressed && { opacity: 0.7, transform: [{ scale: 0.94 }] },
          ]}
          accessibilityLabel="Toggle dark or light mode"
        >
          <Ionicons name={isDark ? "sunny-outline" : "moon-outline"} size={16} color={isDark ? colors.warn : colors.primary} />
        </Pressable>
      </View>
    </View>
  );
}

function ConnectScreen({ isDesktop, profiles, active, status, error, onSelect, onSave, onDelete }: any) {
  const { colors, styles } = useTheme();
  const [name, setName] = useState(active?.name || 'Hermes Agent');
  const defaultUrl = Platform.OS === 'web' ? window.location.origin : '';
  const [baseUrl, setBaseUrl] = useState(active?.baseUrl || defaultUrl);
  const [token, setToken] = useState(active?.token || '');
  const [username, setUsername] = useState(active?.username || '');
  const [password, setPassword] = useState(active?.password || '');
  const [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    setName(active?.name || 'Hermes Agent');
    setBaseUrl(active?.baseUrl || defaultUrl);
    setToken(active?.token || '');
    setUsername(active?.username || '');
    setPassword(active?.password || '');
  }, [active, defaultUrl]);
  const canConnect = !!baseUrl.trim() && status !== 'testing';
  const save = () => canConnect && onSave({
    id: active?.baseUrl === normalizeBaseUrl(baseUrl) ? active.id : makeId(),
    name: name.trim() || 'Hermes Agent',
    baseUrl: normalizeBaseUrl(baseUrl),
    token: token.trim(),
    username: username.trim(),
    password,
    authMode: 'password',
    createdAt: active?.createdAt || Date.now(),
    lastUsedAt: Date.now()
  });

  return <ScrollView contentContainerStyle={[styles.onboardingScreen, isDesktop && { maxWidth: 480, width: '100%', alignSelf: 'center' }]}>
    <View style={styles.hero}>
      <View style={styles.orbital}>
        <View style={styles.orbitalRing} />
        <View style={[styles.orbitalRing, styles.orbitalRingTilt]} />
        <Image source={{ uri: '/icon-192.png' }} style={styles.orbitalLogo} />
      </View>
      <Text role="heading" style={styles.heroTitle}>Hermes Cockpit</Text>
      <Text style={styles.mutedCenter}>Sign in to your Hermes Agent dashboard.</Text>
    </View>
    <Card>
      <Label text="Dashboard URL" />
      <Input accessibilityLabel="Dashboard URL" value={baseUrl} onChangeText={(value: string) => {
        setBaseUrl(value);
        setToken('');
        setPassword('');
      }} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://server:8088" />
      <Label text="Username" />
      <Input accessibilityLabel="Username" autoComplete="username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} placeholder="Username" />
      <Label text="Password" />
      <Input accessibilityLabel="Password" autoComplete="current-password" value={password} onChangeText={setPassword} secureTextEntry placeholder="••••••••" returnKeyType="go" onSubmitEditing={save} />
      {error ? <Text role="alert" style={styles.error}>{error}</Text> : null}
      <Button icon="flash-outline" text={status === 'testing' ? 'Connecting…' : 'Connect to Hermes'} disabled={!canConnect} onPress={save} />
      <Pressable aria-expanded={advanced} onPress={() => setAdvanced(v => !v)} style={({ pressed }: any) => [styles.advancedLink, pressed && { opacity: 0.7 }]}>
        <Text style={styles.advancedText}>Other options</Text>
        <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primary2} />
      </Pressable>
      {advanced ? <View style={styles.advancedPanel}>
        <Label text="Profile name" /><Input accessibilityLabel="Profile name" value={name} onChangeText={setName} placeholder="Hermes Agent" />
        <Label text="Session token (optional)" /><Input accessibilityLabel="Session token" value={token} onChangeText={setToken} autoCapitalize="none" secureTextEntry placeholder="Usually auto-discovered" onSubmitEditing={save} />
        {Platform.OS === 'web' ? <Text style={styles.muted}>Manual tokens are kept only while this page is open.</Text> : null}
      </View> : null}
    </Card>
    {profiles.length ? <Card>
      <Text style={styles.sectionTitle}>Saved backends</Text>
      {profiles.map((p: ConnectionProfile) => (
        <View key={p.id} style={styles.listItem}>
          <Pressable style={{ flex: 1 }} onPress={() => onSelect(p)}>
            <Text style={styles.listTitle}>{p.name}</Text>
            <Text style={styles.listSub} numberOfLines={1}>{p.baseUrl} · {p.authMode || 'auto'}</Text>
          </Pressable>
          <Pressable accessibilityLabel={`Forget ${p.name}`} onPress={() => onDelete(p.id)} style={styles.iconButton}>
            <Ionicons name="trash-outline" size={16} color={colors.bad} />
          </Pressable>
        </View>
      ))}
    </Card> : null}
  </ScrollView>;
}


let activeVoiceAudio: HTMLAudioElement | null = null;
// SFX streaming WAJIB ditahan di module scope: kalau cuma variabel lokal, elemen
// Audio bisa di-GC tepat setelah playVoiceAlert() return dan suaranya mati.
let activeSfxAudio: HTMLAudioElement | null = null;
let lastStreamChimeAt = 0;
let queuedVoiceTimer: any = null;
let hasStreamedThisTurn = false;

export function playVoiceAlert(
  type: 'processing' | 'streaming' | 'allclear',
  meta?: { provider?: string; model?: string; reasoning?: string }
) {
  try {
    if (typeof window === 'undefined') return;
    const enabled = window.localStorage.getItem('hermes-mobile.voice-alert-enabled.v1') !== 'false';
    if (!enabled) return;

    // 'streaming' is a quick audio SFX chime — play immediately in its own audio channel!
    if (type === 'streaming') {
      // Dedupe: jalur message.delta dan effect isResponding bisa menembak hampir
      // bersamaan untuk turn yang sama; satu chime per ~1.2s sudah cukup.
      const nowMs = Date.now();
      if (nowMs - lastStreamChimeAt < 1200) return;
      lastStreamChimeAt = nowMs;
      try { activeSfxAudio?.pause(); } catch {}
      const sfx = new Audio('/sounds/streaming.mp3');
      sfx.volume = 0.95;
      activeSfxAudio = sfx;
      sfx.onended = () => { if (activeSfxAudio === sfx) activeSfxAudio = null; };
      const sp = sfx.play();
      if (sp && typeof sp.catch === 'function') sp.catch(() => {});
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([35]);
      }
      return;
    }

    if (queuedVoiceTimer) {
      clearTimeout(queuedVoiceTimer);
      queuedVoiceTimer = null;
    }

    // For allclear: cut any still-playing voice announcement so the allclear chime plays on time
    if (type === 'allclear' && activeVoiceAudio) {
      try { activeVoiceAudio.pause(); activeVoiceAudio.currentTime = 0; } catch {}
      activeVoiceAudio = null;
    }

    if (activeVoiceAudio && !activeVoiceAudio.paused && !activeVoiceAudio.ended) {
      const dur = activeVoiceAudio.duration || 0.8;
      const cur = activeVoiceAudio.currentTime || 0;
      const waitMs = Math.max(200, Math.round((dur - cur) * 1000) + 150);
      queuedVoiceTimer = setTimeout(() => {
        queuedVoiceTimer = null;
        playVoiceAlert(type, meta);
      }, waitMs);
      return;
    }

    let soundUrl = '/sounds/allclear.mp3';
    if (type === 'processing') {
      const prov = encodeURIComponent(meta?.provider || '');
      const mdl = encodeURIComponent(meta?.model || '');
      const rsn = encodeURIComponent(meta?.reasoning || '');
      soundUrl = prov || mdl
        ? `/api/voice/announce?provider=${prov}&model=${mdl}&reasoning=${rsn}`
        : '/sounds/processing.mp3';
    }

    const audio = new Audio(soundUrl);
    audio.volume = 0.92;
    activeVoiceAudio = audio;

    audio.onended = () => {
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
    };

    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      if (type === 'processing') {
        navigator.vibrate([50]);
      } else {
        navigator.vibrate([60, 40, 60]);
      }
    }
  } catch {}
}

function smartMergeTranscript(committed: string, incoming: string): string {
  const c = committed.trim();
  const inc = incoming.trim();
  if (!c) return inc;
  if (!inc) return c;

  const cWords = c.split(/\s+/);
  const incWords = inc.split(/\s+/);

  // 1. If incoming starts with similar prefix or covers the same sentence, incoming is a revision!
  let commonStart = 0;
  for (let i = 0; i < Math.min(cWords.length, incWords.length); i++) {
    if (cWords[i].toLowerCase() === incWords[i].toLowerCase()) {
      commonStart++;
    } else {
      break;
    }
  }

  if (commonStart >= 1 && (commonStart >= cWords.length * 0.3 || commonStart >= 2)) {
    return inc;
  }

  // 2. Check suffix/prefix word overlap
  const maxOverlap = Math.min(cWords.length, incWords.length);
  for (let k = maxOverlap; k > 0; k--) {
    const cTail = cWords.slice(-k).map(w => w.toLowerCase()).join(' ');
    const incHead = incWords.slice(0, k).map(w => w.toLowerCase()).join(' ');
    if (cTail === incHead) {
      return [...cWords, ...incWords.slice(k)].join(' ');
    }
  }

  if (inc.toLowerCase().startsWith(c.toLowerCase())) return inc;
  if (c.toLowerCase().startsWith(inc.toLowerCase())) return c;

  return `${c} ${inc}`;
}

function ChatScreen({ storageScope, openSessionRef, sessionTargetVersionRef, rest, rpc, getRpc, events, setEvents, currentProfileName, onProfilePress, onNewProfilePress, onNavigate, isDesktop, showDesktopSidebar, desktopSidebarHidden, onEnsureDesktopSidebarVisible, openDrawerSignal, activeTab, onSelectTab, chatTabAnimStyle, connected, status, activeSession, setActiveSession, activeRuntimeSession, setActiveRuntimeSession, messages, setMessages, modelInfo, sessionModelInfo, setSessionModelInfo, reasoningEffort, onModelPress, streamingReasoning, setStreamingReasoning, flushReasoningBuffer, sessionReasoningMapRef, activeSessionRef, messagesRef, onReconnect, onPendingPrompts }: any) {
  const { colors, styles, isDark } = useTheme();
  const { width } = useWindowDimensions();
  const sidebarSearchRef = useRef<any>(null);
  const focusSearchOnOpen = useRef(false);

  React.useLayoutEffect(() => {
    if (!showDesktopSidebar) focusSearchOnOpen.current = false;
    if (!focusSearchOnOpen.current || desktopSidebarHidden) return;
    focusSearchOnOpen.current = false;
    if (!openModalStack.length) sidebarSearchRef.current?.focus({ preventScroll: true });
  }, [showDesktopSidebar, desktopSidebarHidden]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !showDesktopSidebar || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (openModalStack.length > 0) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (desktopSidebarHidden) {
          focusSearchOnOpen.current = true;
          onEnsureDesktopSidebarVisible?.();
        } else {
          sidebarSearchRef.current?.focus({ preventScroll: true });
        }
      }
    };
    return listenForShortcut(onKeyDown);
  }, [showDesktopSidebar, desktopSidebarHidden, onEnsureDesktopSidebarVisible]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const sessionListRequest = useRef(0);
  const activeSessionObj = useMemo(() => sessions.find((s: SessionSummary) => sessionId(s) === activeSession), [sessions, activeSession]);
  // Model sesi menang atas model default profil — biar pill ikut sesi yang dibuka.
  const pillModel = sessionModelInfo?.model || (activeSessionObj?.model as string) || modelInfo?.model;
  const rawModel = pillModel
    ? (pillModel.includes('/') ? pillModel.split('/').pop() : pillModel)
    : 'Model';
  const baseModel = rawModel.replace(/^gemini-/, '');
  const shortModel = reasoningEffort && reasoningEffort !== 'none' && reasoningEffort !== REASONING_AUTO
    ? `${baseModel} · ${reasoningEffort}`
    : baseModel;

  // Sync sessionModelInfo into sessions list so drawer and history remain consistent
  useEffect(() => {
    if (sessionModelInfo?.model && activeSession) {
      setSessions((prev: SessionSummary[]) =>
        prev.map(s => sessionId(s) === activeSession ? { ...s, model: sessionModelInfo.model } : s)
      );
    }
  }, [sessionModelInfo?.model, activeSession]);

  const [drawerVisible, setDrawerVisible] = useState(false);
  const [sessionContext, setSessionContext] = useState<{ used: number; total: number; pct: number } | null>(null);

  const loadSessionContext = useCallback(async (sid?: string) => {
    const targetSid = sid || activeSession || activeRuntimeSession;
    if (!targetSid || !rest) return;
    try {
      const data = await rest.sessionContext(targetSid);
      if (targetSid !== activeSessionRef.current || data?.available === false) return;
      if (data && typeof data.used === 'number' && data.total > 0) {
        setSessionContext({ used: data.used, total: data.total, pct: data.pct || 0 });
      }
    } catch {}
  }, [activeRuntimeSession, activeSession, rest]);

  useEffect(() => {
    setSessionContext(null);
    if (activeSession) void loadSessionContext();
  }, [activeRuntimeSession, activeSession, loadSessionContext]);
  const drawerSlideAnim = useRef(new Animated.Value(0)).current;
  const [drawerMode, setDrawerMode] = useState<'chats' | 'cron'>('chats');
  const [drawerQuery, setDrawerQuery] = useState('');
  // Skala teks chat (0.9 / 1 / 1.15) — disimpan di localStorage.
  const [textScale, setTextScale] = useState(1);
  useEffect(() => {
    let alive = true;
    const read = () => { loadTextScale().then(v => { if (alive) setTextScale(v); }).catch(() => undefined); };
    read();
    if (typeof window === 'undefined' || !window.addEventListener) return () => { alive = false; };
    window.addEventListener(TEXT_SCALE_EVENT, read);
    return () => { alive = false; window.removeEventListener(TEXT_SCALE_EVENT, read); };
  }, []);
  const [prompt, setPrompt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const sendingRef = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Active Pending Controls in Chat (Approvals & Clarify)
  const [respondingControl, setRespondingControl] = useState(false);
  const [approvalChoicePending, setApprovalChoicePending] = useState<null | 'once' | 'session' | 'deny' | 'always'>(null);
  const [dismissedApprovalIds, setDismissedApprovalIds] = useState<Set<string>>(new Set());
  const [approvalFlash, setApprovalFlash] = useState<null | { choice: string; at: number }>(null);
  const approvalFlashTimer = useRef<any>(null);
  useEffect(() => () => { if (approvalFlashTimer.current) clearTimeout(approvalFlashTimer.current); }, []);
  const [clarifyAnswerText, setClarifyAnswerText] = useState('');
  const [clarifySelectedChoices, setClarifySelectedChoices] = useState<string[]>([]);
  const [dismissedClarifyIds, setDismissedClarifyIds] = useState<Set<string>>(new Set());

  // Find the active approval and clarify for this session
  const activeApproval = useMemo(() => {
    // Check if there is a settled event for this prompt
    const settledIds = new Set(
      (events || [])
        .filter((e: HermesEvent) => e.type === 'approval.settled')
        .map((e: HermesEvent) => e.payload?.prompt_id || e.payload?.request_id)
        .filter(Boolean)
    );
    return (events || []).find((e: HermesEvent) => {
      const matchSid = !e.session_id || e.session_id === activeSession || e.session_id === activeRuntimeSession;
      const pid = e.payload?.prompt_id || e.payload?.request_id;
      return matchSid && e.type === 'approval.request' && (!pid || (!settledIds.has(pid) && !dismissedApprovalIds.has(pid)));
    });
  }, [events, activeSession, activeRuntimeSession, dismissedApprovalIds]);

  const activeClarify = useMemo(() => {
    // Check if there is a settled event for this clarify prompt
    const settledIds = new Set(
      (events || [])
        .filter((e: HermesEvent) => e.type === 'clarify.settled' || (e.type === 'request.cancel' && (e.payload?.method === 'clarify' || !e.payload?.method)))
        .map((e: HermesEvent) => e.payload?.prompt_id || e.payload?.request_id || e.payload?.id)
        .filter(Boolean)
    );
    return (events || []).find((e: HermesEvent) => {
      const matchSid = !e.session_id || e.session_id === activeSession || e.session_id === activeRuntimeSession;
      const pid = e.payload?.prompt_id || e.payload?.request_id || e.payload?.clarify_id || e.payload?.id;
      return matchSid && e.type === 'clarify.request' && (!pid || (!settledIds.has(pid) && !dismissedClarifyIds.has(pid)));
    });
  }, [events, activeSession, activeRuntimeSession, dismissedClarifyIds]);

  const handleApprovalRespond = async (choice: 'once' | 'deny' | 'session' | 'always') => {
    if (!activeApproval || !rpc || respondingControl) return;
    const p = activeApproval.payload || {};
    const promptId = p.prompt_id || p.request_id || activeApproval.session_id || '';
    const gen = p.execution_generation;
    const targetSid = activeApproval.session_id || activeRuntimeSession || activeSession;
    setRespondingControl(true);
    setApprovalChoicePending(choice);
    try {
      await rpc.approval(targetSid, choice, promptId, gen);
      // Optimistic dismissal: hide the card immediately instead of waiting for the
      // approval.settled WS event (which can lag or carry a mismatched prompt_id).
      if (promptId) setDismissedApprovalIds(prev => new Set(prev).add(promptId));
      if (typeof setEvents === 'function') {
        setEvents((prev: any) => [...prev, {
          type: 'approval.settled',
          session_id: targetSid,
          receivedAt: Date.now(),
          payload: { prompt_id: promptId, request_id: promptId }
        }]);
      }
      setApprovalFlash({ choice, at: Date.now() });
      if (approvalFlashTimer.current) clearTimeout(approvalFlashTimer.current);
      approvalFlashTimer.current = setTimeout(() => { setApprovalFlash(null); approvalFlashTimer.current = null; }, 3200);
    } catch (e: any) {
      setErr(sessionError(e, 'Failed to send approval response.'));
    } finally {
      setRespondingControl(false);
      setApprovalChoicePending(null);
    }
  };

  const resumeSessionHydrated = async (sid: string, client?: any) => {
    const activeRpc = client || getRpc?.() || rpc;
    if (!activeRpc) throw new Error('Hermes WebSocket is not connected');
    const r: any = await activeRpc.resumeSession(sid);
    if (activeRpc === getRpc()) onPendingPrompts?.(sid, r?.prompts);
    return r;
  };

  // Antrean: serahkan teks ke turn yang sedang jalan, atau batalkan admission-nya.
  const steerQueuedNow = async () => {
    const client = getRpc?.() || rpc;
    if (!queuedAdmission || !client) return;
    const sid = activeRuntimeSession || activeSession;
    try {
      await client.steerQueued(sid, queuedAdmission.admission_id);
      clearQueuedProbe();
      if (pendingSubmitRef.current?.admissionId === queuedAdmission.admission_id) pendingSubmitRef.current = null;
      setQueuedAdmission(null);
    } catch (e: any) {
      setErr(e?.message || 'Failed to steer queued message');
    }
  };

  const cancelQueuedNow = async () => {
    const client = getRpc?.() || rpc;
    if (!queuedAdmission || !client) return;
    const sid = activeRuntimeSession || activeSession;
    try {
      await client.cancelQueued(sid, queuedAdmission.admission_id);
      clearQueuedProbe();
      if (pendingSubmitRef.current?.admissionId === queuedAdmission.admission_id) pendingSubmitRef.current = null;
      setQueuedAdmission(null);
    } catch (e: any) {
      setErr(e?.message || 'Failed to cancel queued message');
    }
  };

  const handleClarifySubmit = async (overrideAnswer?: string) => {
    if (!activeClarify || !rpc) return;
    setRespondingControl(true);
    try {
      const p = activeClarify.payload || {};
      const promptId = p.prompt_id || p.request_id || p.clarify_id || p.id || '';
      const gen = p.execution_generation;
      const qid = p.qid || (p.questions && p.questions[0]?.qid) || 'q0';
      const targetSid = activeClarify.session_id || activeRuntimeSession || activeSession;
      let finalAns = overrideAnswer;
      if (finalAns === undefined) {
        if (p.multi_select) {
          finalAns = clarifySelectedChoices.join(', ');
        } else {
          finalAns = clarifyAnswerText.trim() || clarifySelectedChoices[0] || '';
        }
      }
      await rpc.clarify(targetSid, finalAns || '', promptId, gen, qid);
      setDismissedClarifyIds(prev => new Set(prev).add(promptId));
      if (typeof setEvents === 'function') {
        setEvents((prev: any) => [...prev, {
          type: 'clarify.settled',
          session_id: targetSid,
          receivedAt: Date.now(),
          payload: { prompt_id: promptId, request_id: promptId }
        }]);
      }
      setClarifyAnswerText('');
      setClarifySelectedChoices([]);
    } catch (e: any) {
      setErr(sessionError(e, 'Failed to send response.'));
    } finally {
      setRespondingControl(false);
    }
  };

  // SPA nggak pernah narik ulang bundle sendiri: app yang dibiarkan terbuka bisa
  // jalanin versi lama berjam-jam (kejadian nyata — /context masih pakai jalur lama
  // padahal server udah punya build baru). Cek saat app balik ke depan + sekali
  // setelah mount, lalu reload kalau nama bundle-nya beda.
  const busyRef = useRef(false);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  // Note: Automated location.reload() polling is disabled to prevent abrupt page restarts during chat.
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  const [sessionOffset, setSessionOffset] = useState(0);
  const [sessionsHasMore, setSessionsHasMore] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [err, setErr] = useState('');
  // --- Offline banner: track browser online/offline + WS drop ---
  const [online, setOnline] = useState(Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator.onLine : true);
  const wasConnectedRef = useRef(false);
  useEffect(() => {
    if (wasConnectedRef.current || !connected) return;
    wasConnectedRef.current = true;
  }, [connected]);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onOnline = () => {
      setOnline(true);
      // Browser kembali online → langsung trigger reconnect kalau WS juga drop
      if (wasConnectedRef.current && !connected) void onReconnect?.();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [connected, onReconnect]);
  const [catalog, setCatalog] = useState<{ name: string; description: string }[]>([]);
  const [infoModal, setInfoModal] = useState<{ title: string; body: string } | null>(null);
  const infoModalView = useModalSnapshot(infoModal);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const deleteTargetView = useModalSnapshot(deleteTarget);
  const [deleting, setDeleting] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [editError, setEditError] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachmentItem[]>([]);
  const [isListening, setIsListening] = useState(false);
  const isListeningRef = useRef(false);
  const recognitionRef = useRef<any>(null);
  const basePromptRef = useRef<string>('');
  const committedTextRef = useRef<string>('');
  const micPressStartRef = useRef<number>(0);
  const promptValueRef = useRef(prompt);
  useEffect(() => { promptValueRef.current = prompt; }, [prompt]);
  const messageDurationStoreRef = useRef<Record<string, number>>({});
  const thinkingSecondsRef = useRef(0);

  const stopListening = useCallback(() => {
    if (!isListeningRef.current) return;
    isListeningRef.current = false;
    setIsListening(false);
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([25]);
    }
    // JANGAN hapus onresult sebelum stop()!
    // Di Web Speech API, stop() adalah perintah untuk memfinalisasi audio yang sudah direkam
    // dan mengirimkan hasil transkrip finalnya ke onresult.
    if (recognitionRef.current) {
      try {
        const r = recognitionRef.current;
        r.stop();
      } catch {}
    }
  }, []);

  const startListening = useCallback(() => {
    if (isListeningRef.current) return;

    const SpeechRec = typeof window !== 'undefined' && ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    if (!SpeechRec) {
      setInfoModal({
        title: 'Voice-to-Text',
        body: 'Web Speech API is not supported in this browser. Try Chrome or Android WebView.'
      });
      return;
    }

    try {
      basePromptRef.current = promptValueRef.current.trim() ? promptValueRef.current.trim() + ' ' : '';
      committedTextRef.current = '';
      isListeningRef.current = true;
      setIsListening(true);

      const spawnAndStart = () => {
        if (!isListeningRef.current) return;
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          rec.lang = 'id-ID';

          rec.onstart = () => {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              navigator.vibrate([45]);
            }
          };

          rec.onresult = (event: any) => {
            const rawChunks: string[] = [];
            const len = event.results ? event.results.length : 0;
            for (let i = 0; i < len; i++) {
              const res = event.results[i];
              const text = (res && res[0] && res[0].transcript ? res[0].transcript : '').trim();
              if (text) rawChunks.push(text);
            }

            // Deduplikasi progresif
            const cleaned: string[] = [];
            for (const item of rawChunks) {
              if (!cleaned.length) {
                cleaned.push(item);
                continue;
              }
              const last = cleaned[cleaned.length - 1];
              if (item.toLowerCase().startsWith(last.toLowerCase())) {
                cleaned[cleaned.length - 1] = item;
              } else if (last.toLowerCase().startsWith(item.toLowerCase())) {
                continue;
              } else {
                cleaned.push(item);
              }
            }

            const current = cleaned.join(' ').replace(/\s+/g, ' ').trim();
            const full = smartMergeTranscript(committedTextRef.current, current);
            if (full) {
              setPrompt(basePromptRef.current + full);
            }
          };

          rec.onerror = (e: any) => {
            console.warn('Speech recognition error:', e.error);
            if (e.error === 'no-speech' || e.error === 'aborted') return;
            if (e.error === 'not-allowed') {
              stopListening();
              setInfoModal({
                title: 'Izin Mikrofon',
                body: 'Izin mikrofon belum diberikan. Izinkan akses mikrofon di pengaturan browser/HP.'
              });
              return;
            }
          };

          rec.onend = () => {
            if (isListeningRef.current) {
              const currentPrompt = promptValueRef.current.trim();
              const base = basePromptRef.current.trim();
              if (currentPrompt.startsWith(base)) {
                committedTextRef.current = currentPrompt.slice(base.length).trim() ? currentPrompt.slice(base.length).trim() + ' ' : '';
              }
              setTimeout(() => {
                if (isListeningRef.current) spawnAndStart();
              }, 50);
            } else {
              recognitionRef.current = null;
            }
          };

          recognitionRef.current = rec;
          rec.start();
        } catch (err) {
          console.warn('Speech spawn error:', err);
        }
      };

      spawnAndStart();
    } catch (err: any) {
      stopListening();
      setInfoModal({
        title: 'Voice-to-Text Error',
        body: err?.message || 'Failed to start speech recognition.'
      });
    }
  }, [stopListening]);

  const handleMicDown = useCallback((e?: any) => {
    micPressStartRef.current = Date.now();
    if (e && e.target && typeof e.target.setPointerCapture === 'function') {
      try { e.target.setPointerCapture(e.pointerId); } catch {}
    }
    if (!isListeningRef.current) {
      startListening();
    }
  }, [startListening]);

  const handleMicUp = useCallback((e?: any) => {
    if (e && e.target && typeof e.target.releasePointerCapture === 'function') {
      try { e.target.releasePointerCapture(e.pointerId); } catch {}
    }
    const elapsed = Date.now() - micPressStartRef.current;
    if (elapsed > 350) {
      // Mode TAHAN (Hold-to-speak): Lepas jari = otomatis selesai & berhenti
      stopListening();
    } else {
      // Mode TAP: Sentuhan singkat (< 350ms) -> biarkan tetap mendengarkan agar user tidak perlu repot menahan jempol terus
    }
  }, [stopListening]);

  const handleMicClick = useCallback(() => {
    const elapsed = Date.now() - micPressStartRef.current;
    if (elapsed <= 350 && isListeningRef.current) {
      // Tap kedua saat mic sedang aktif: matikan
      stopListening();
    }
  }, [stopListening]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const [hasSubmittedSearch, setHasSubmittedSearch] = useState(false);
  const INITIAL_VISIBLE_COUNT = 40;
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  }, [activeSession]);
  const messageModelStoreRef = useRef<Record<string, string>>({});
  const messageYPositionsRef = useRef<Record<string, number>>({});
  const handleMessageLayout = useCallback((id: string, y: number) => {
    messageYPositionsRef.current[id] = y;
  }, []);
  const loadSessionsRef = useRef<any>(null);

  const activeModelName = pillModel || 'Model';
  const sessionModel = useMemo(() => {
    return activeModelName;
  }, [activeModelName]);

  useEffect(() => {
    loadMessageModels(storageScope).then(saved => {
      if (saved) messageModelStoreRef.current = { ...saved, ...messageModelStoreRef.current };
    });
  }, []);

  // Whenever active model changes, freeze existing messages to their previous model so history is preserved
  const prevModelRef = useRef<string | null>(null);
  useEffect(() => {
    if (modelInfo?.model) {
      if (prevModelRef.current && prevModelRef.current !== modelInfo.model) {
        const freezeModel = prevModelRef.current;
        let changed = false;
        for (const m of messages) {
          if (m.role === 'assistant' && m.id && !messageModelStoreRef.current[m.id]) {
            messageModelStoreRef.current[m.id] = m.model || freezeModel;
            changed = true;
          }
        }
        if (changed) {
          saveMessageModels(messageModelStoreRef.current, storageScope).catch(() => undefined);
        }
      }
      prevModelRef.current = modelInfo.model;
    }
  }, [modelInfo?.model, messages]);

  // Ensure latest assistant message model is indexed in store
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role === 'assistant' && last.id) {
      const cur = last.model || activeModelName;
      if (cur && messageModelStoreRef.current[last.id] !== cur) {
        messageModelStoreRef.current[last.id] = cur;
        saveMessageModels(messageModelStoreRef.current, storageScope).catch(() => undefined);
      }
    }
  }, [messages, activeModelName]);

  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(new Set());

  const syncRunningSessions = useCallback(async () => {
    if (!rest) return;
    try {
      const json = await rest.activeSessions();
      if (Array.isArray(json?.active)) {
        setRunningSessionIds(new Set(json.active));
      }
      if (Array.isArray(json?.leases)) {
        for (const l of json.leases) {
          if (l.session_id && l.acquired_at > 0) {
            turnStartTimesRef.current[l.session_id] = l.acquired_at;
            try {
              if (typeof localStorage !== 'undefined') {
                localStorage.setItem(`cockpit_turn_start_${storageScope}_${l.session_id}`, String(l.acquired_at));
              }
            } catch {}
          }
        }
      }
    } catch {}
  }, [rest, storageScope]);

  const recordMessageModel = useCallback((msgId: string, modelName: string) => {
    if (!msgId || !modelName) return;
    if (messageModelStoreRef.current[msgId] === modelName) return;
    messageModelStoreRef.current[msgId] = modelName;
    saveMessageModels(messageModelStoreRef.current, storageScope).catch(() => undefined);
  }, []);

  const fileInputRef = useRef<any>(null);

  const pickFiles = () => {
    if (Platform.OS === 'web' && fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments(prev => prev.filter(a => a.id !== id));
  };

  const handleFileChange = (e: any) => {
    const files: any[] = Array.from(e.target?.files || []);
    if (!files.length) return;
    for (const file of files) {
      if (file.size > 25 * 1024 * 1024) {
        setErr(`File ${file.name} melebihi batas 25MB`);
        continue;
      }
      const reader = new FileReader();
      const isImg = file.type?.startsWith('image/');
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.includes(';base64,') ? dataUrl.split(';base64,')[1] : '';
        setAttachments(prev => [
          ...prev,
          {
            id: makeId(),
            name: file.name || 'file',
            size: file.size || 0,
            type: isImg ? 'image' : 'file',
            mime: file.type || 'application/octet-stream',
            dataUrl,
            base64,
          }
        ]);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };
  // Chat scroll: stay pinned to the newest message unless the user scrolled up.
  const scrollRef = useRef<any>(null);
  const stickToBottomRef = useRef(true);
  const contentHeightRef = useRef(0);
  const scrollDebounceRef = useRef<any>(null);
  const isUserTouchingRef = useRef(false);
  // Scroll programatik juga memicu onScroll. Tanpa jendela ini, auto-follow membaca
  // posisi frame tengah-animasi miliknya sendiri, mengira user scroll naik, lalu
  // melepas pin — persis penyebab streaming berhenti auto-scroll.
  const programmaticScrollAtRef = useRef(0);
  // Handle safety-timeout 'busy' 120s: WAJIB disimpan supaya bisa di-clear saat turn
  // benar-benar selesai (kalau tidak, thinking box mati sendiri di menit ke-2).
  const safetyBusyTimerRef = useRef<any>(null);
  const queuedProbeTimerRef = useRef<any>(null);
  const pendingSubmitRef = useRef<{ sessionId: string; admissionId: string; text: string; prevTurnStart: number; wasBusy: boolean } | null>(null);
  const lastHandledSessionInfoRef = useRef<any>(null);
  const lastClaimedAdmissionRef = useRef<string>('');
  const clearQueuedProbe = useCallback(() => {
    if (queuedProbeTimerRef.current) {
      clearTimeout(queuedProbeTimerRef.current);
      queuedProbeTimerRef.current = null;
    }
  }, []);
  const armSafetyBusyTimer = useCallback(() => {
    if (safetyBusyTimerRef.current) clearTimeout(safetyBusyTimerRef.current);
    safetyBusyTimerRef.current = setTimeout(() => {
      safetyBusyTimerRef.current = null;
      setBusy(false);
    }, 120000);
  }, []);
  // Pesan yang benar-benar mengantre di belakang turn aktif (terverifikasi session.info / prompt.receipt).
  const [queuedAdmission, setQueuedAdmission] = useState<{ admission_id: string; text: string } | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const scrollToBottom = useCallback((animated = true) => {
    const node = scrollRef.current;
    if (!node) return;
    programmaticScrollAtRef.current = Date.now();
    try {
      if (Platform.OS === 'web') {
        const domNode = node.getScrollableNode ? node.getScrollableNode() : (node.target || node);
        if (domNode) {
          const targetY = domNode.scrollHeight || 999999;
          // React Native Web's patched scrollTo expects { x, y, animated }
          if (typeof domNode.scrollTo === 'function') {
            domNode.scrollTo({ y: targetY, animated });
          } else {
            domNode.scrollTop = targetY;
          }
          return;
        }
      }
      node.scrollToEnd({ animated });
    } catch {
      try { node.scrollToEnd({ animated }); } catch {}
    }
  }, []);

  const autoScrollToBottom = useCallback((animated = true) => {
    if (!stickToBottomRef.current) return;
    // Trailing debounce: pertahankan panggilan TERAKHIR, bukan membuang semua
    // panggilan yang datang saat timer masih pending (delta token datang cepat).
    if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
    scrollDebounceRef.current = setTimeout(() => {
      scrollDebounceRef.current = null;
      scrollToBottom(animated);
    }, 40);
  }, [scrollToBottom]);

  const onChatScroll = (event: any) => {
    const { contentOffset, contentSize, layoutMeasurement } = event?.nativeEvent || {};
    if (!contentOffset || !contentSize || !layoutMeasurement) return;
    // Abaikan scroll yang kita picu sendiri (frame animasi tengah jalan bikin
    // distanceFromBottom terlihat besar padahal targetnya dasar). Drag/touch user
    // tetap dihormati: kalau jari sedang menempel, guard ini dilewati.
    if (!isUserTouchingRef.current && Date.now() - programmaticScrollAtRef.current < 350) return;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);

    // If user scrolled up by more than 60px, respect the user and do not yank them down!
    // Re-stick only when user scrolls back near the very bottom (within 35px).
    if (distanceFromBottom > 60) {
      stickToBottomRef.current = false;
    } else if (distanceFromBottom <= 35) {
      stickToBottomRef.current = true;
    }
    // Tombol "ke pesan terbaru" hanya saat user benar-benar menjauh dari dasar.
    setShowJumpToLatest(distanceFromBottom > 220);
  };


  const visibleMessages: Message[] = useMemo(() => messages.filter(isVisibleMessage), [messages]);

  const searchMatches = useMemo(() => {
    if (!searchOpen || !searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase().trim();
    const list: { id: string; index: number }[] = [];
    visibleMessages.forEach((m: Message, idx: number) => {
      const textMatch = m.text && m.text.toLowerCase().includes(q);
      const toolMatch = m.parts?.some(p => p.kind !== 'text' && (
        (p.name && p.name.toLowerCase().includes(q)) ||
        (p.summary && p.summary.toLowerCase().includes(q)) ||
        (p.detail && p.detail.toLowerCase().includes(q))
      ));
      if (textMatch || toolMatch) {
        list.push({ id: m.id, index: idx });
      }
    });
    return list;
  }, [visibleMessages, searchOpen, searchQuery]);

  const scrollToMatch = useCallback((targetIndex: number) => {
    if (!searchMatches.length) return;
    const clamped = (targetIndex + searchMatches.length) % searchMatches.length;
    setHasSubmittedSearch(true);
    setSearchMatchIndex(clamped);
    const target = searchMatches[clamped];
    if (!target) return;

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const el = document.getElementById(`msg-${target.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    }
    const y = messageYPositionsRef.current[target.id];
    if (typeof y === 'number' && scrollRef.current) {
      scrollRef.current.scrollTo({ y: Math.max(0, y - 60), animated: true });
    }
  }, [searchMatches]);

  useEffect(() => {
    if (searchOpen && searchMatches.length > 0) {
      const currentMatch = searchMatches[searchMatchIndex];
      if (currentMatch) {
        const matchIdxFromEnd = visibleMessages.length - currentMatch.index;
        if (matchIdxFromEnd > visibleCount) {
          setVisibleCount(matchIdxFromEnd + 10);
        }
      }
    }
  }, [searchOpen, searchMatches, searchMatchIndex, visibleMessages.length, visibleCount]);

  const handleSearchSubmit = useCallback(() => {
    setHasSubmittedSearch(true);
    if (!searchMatches.length) return;
    const nextIdx = hasSubmittedSearch ? (searchMatchIndex + 1) % searchMatches.length : 0;
    scrollToMatch(nextIdx);
  }, [searchMatches, hasSubmittedSearch, searchMatchIndex, scrollToMatch]);

  const currentTurnToolCalls = useMemo(() => {
    const lastUserIdx = visibleMessages.map((m: Message) => m.role).lastIndexOf('user');
    if (lastUserIdx === -1) return [];
    const calls: NonTextPart[] = [];
    for (let i = lastUserIdx + 1; i < visibleMessages.length; i++) {
      calls.push(...nonTextParts(visibleMessages[i]));
    }
    return calls;
  }, [visibleMessages]);

  const liveTurnTokens = useMemo(() => {
    let charCount = streamingReasoning?.length || 0;
    for (const p of currentTurnToolCalls) {
      charCount += (p.name?.length || 0) + (p.summary?.length || 0) + (p.detail?.length || 0);
    }
    const lastUser = [...visibleMessages].reverse().find(m => m.role === 'user');
    if (lastUser) charCount += (lastUser.text?.length || 0);
    const lastMsg = visibleMessages[visibleMessages.length - 1];
    if (lastMsg?.role === 'assistant') charCount += (lastMsg.text?.length || 0);
    const toolOverhead = currentTurnToolCalls.length * 1150;
    return Math.max(1, Math.round(charCount / 3.6) + toolOverhead);
  }, [currentTurnToolCalls, streamingReasoning, visibleMessages]);

  const syncMessages = useCallback(async (retryCount = 0, force = false) => {
    if (!rest || !activeSession) return;
    const targetSid = activeSession;
    const version = sessionTargetVersionRef.current;
    try {
      const data = await rest.transcript(targetSid, force);
      if (version !== sessionTargetVersionRef.current || activeSessionRef?.current !== targetSid) return;
      const activeModel = pillModel || modelInfo?.model || 'Model';
      const normalized = normalizeMessages(data, activeModel, messageModelStoreRef.current);
      if (normalized && normalized.length > 0) {
        setMessages((prev: Message[]) => {
          if (!prev.length) return normalized;

          // Merge server messages by canonical ID and maintain strict chronological order
          const msgMap = new Map<string, Message>();
          // Keep previously loaded server messages
          for (const m of prev) {
            if (!isNaN(Number(m.id))) {
              msgMap.set(m.id, m);
            }
          }
          // Overwrite / add newest from server
          for (const m of normalized) {
            msgMap.set(m.id, m);
          }

          // Sort all server messages strictly by database row ID (numeric) or timestamp
          const sortedServerMessages = Array.from(msgMap.values()).sort((a, b) => {
            const numA = Number(a.id);
            const numB = Number(b.id);
            if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
            return (a.at || 0) - (b.at || 0);
          });

          // Keep only recent local in-flight uncommitted prompts (e.g. submitted < 25s ago)
          const recentPending = prev.filter(p => {
            if (!isNaN(Number(p.id))) return false; // already a server message
            if (!p.retry && Date.now() - (p.at || 0) > 25000) return false;
            if (p.role === 'user') {
              const textP = p.text.trim();
              return !normalized.some(n => n.role === 'user' && n.text.trim() === textP && n.at >= p.at - 2000);
            }
            return false;
          });

          return [...sortedServerMessages, ...recentPending];
        });
        saveMessageModels(messageModelStoreRef.current, storageScope).catch(() => undefined);
      }
      void loadSessionContext(targetSid);
    } catch {}
  }, [rest, activeSession, setMessages, modelInfo?.model, loadSessionContext]);

  // When switching back to the app/tab from background, ALWAYS resync messages and check live turn!
  useEffect(() => {
    const handleFocus = async () => {
      void syncMessages();
      if (!activeSession || !rest) return;
      try {
        // Probe server-side active sessions lease
        const json = await rest.activeSessions();
        if (activeSessionRef.current !== activeSession) return;
        const activeIds: string[] = Array.isArray(json?.active) ? json.active : [];
        if (activeIds.includes(activeSession)) {
          setBusy(true);
        } else {
        }
        if (Array.isArray(json?.leases)) {
          for (const l of json.leases) {
            if (l.session_id && l.acquired_at > 0) {
              turnStartTimesRef.current[l.session_id] = l.acquired_at;
              try {
                if (typeof localStorage !== 'undefined') {
                  localStorage.setItem(`cockpit_turn_start_${storageScope}_${l.session_id}`, String(l.acquired_at));
                }
              } catch {}
            }
          }
        }

        // Restore any live reasoning from newest tail
        const tail = await rest.sessionTail(activeSession, 5);
        if (activeSessionRef.current !== activeSession) return;
        const rows: any[] = Array.isArray(tail?.messages) ? tail.messages : (Array.isArray(tail?.data) ? tail.data : []);
        if (rows.length > 0) {
          const lastWithReasoning = [...rows].reverse().find(r => r.reasoning || r.reasoning_content);
          const last = rows[rows.length - 1];
          const isTurnStillActive = last?.role === 'user' || (last?.role === 'assistant' && !safeText(last?.content || last?.text).trim());
          if (lastWithReasoning && isTurnStillActive) {
            const serverReasoning = safeText(lastWithReasoning.reasoning_content || lastWithReasoning.reasoning);
            if (serverReasoning) {
              if (sessionReasoningMapRef?.current) sessionReasoningMapRef.current[activeSession] = serverReasoning;
              setStreamingReasoning?.(serverReasoning);
            }
          }
          if (isTurnStillActive) {
            setBusy(true);
          }
        }
      } catch {}
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const onVisChange = () => {
        if (document.visibilityState === 'visible') void handleFocus();
      };
      const onFocus = () => {
        void handleFocus();
      };
      document.addEventListener('visibilitychange', onVisChange);
      window.addEventListener('focus', onFocus);
      return () => {
        document.removeEventListener('visibilitychange', onVisChange);
        window.removeEventListener('focus', onFocus);
      };
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void handleFocus();
    });
    return () => sub.remove();
  }, [rest, activeSession, syncMessages, setStreamingReasoning]);



  const turnStartTimesRef = useRef<Record<string, number>>({});
  // Grace window setelah submit: transcript tail masih menampilkan baris assistant
  // dari turn SEBELUMNYA sampai backend meng-commit pesan user baru. Tanpa ini,
  // heuristik "turn selesai" langsung menembak → busy=false (all clear) lalu true
  // lagi = processing → allclear → processing, dan chime streaming ikut terlewat.
  const submitGraceUntilRef = useRef(0);
  // Turn yang sudah ditutup oleh event WS `message.complete`. Poller DB tidak boleh
  // menghidupkan lagi `busy` untuk turn yang sama (tail DB sering telat nulis).
  const terminalTurnStartRef = useRef(0);
  // REST-authoritative completion: prompt terakhir yang kita kirim + penanda turn tuntas.
  // UI tidak boleh bergantung pada satu channel saja (WS bisa putus / lease nempel).
  const lastSubmittedTextRef = useRef('');
  const turnDoneRef = useRef(false);
  const tailSigRef = useRef<{ sig: string; hits: number }>({ sig: '', hits: 0 });
  const lastEventAtRef = useRef(0);

  useEffect(() => {
    const t = (events || [])[0]?.receivedAt || 0;
    if (t) lastEventAtRef.current = t;
  }, [events]);

  // Live "what the agent is doing": only poll when busy is true to prevent endless background jitter
  useEffect(() => {
    if (!rest || !connected || !activeSession || !busy) {
      return;
    }
    let cancelled = false;
    let pollTimer: any = null;

    const read = async () => {
      try {
        // 1. Live probe backend turn leases
        let isHoldingBackendLease = false;
        try {
          const leaseJson = await rest.activeSessions();
          if (cancelled) return;
          const activeList: string[] = Array.isArray(leaseJson?.active) ? leaseJson.active : [];
          isHoldingBackendLease = activeList.includes(activeSession) || (activeRuntimeSession ? activeList.includes(activeRuntimeSession) : false);
          setRunningSessionIds(new Set(activeList));

          if (Array.isArray(leaseJson?.leases)) {
            for (const l of leaseJson.leases) {
              if (l.session_id && l.acquired_at > 0) {
                turnStartTimesRef.current[l.session_id] = l.acquired_at;
                try {
                  if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(`cockpit_turn_start_${storageScope}_${l.session_id}`, String(l.acquired_at));
                  }
                } catch {}
              }
            }
          }
        } catch {}

        if (cancelled) return;

        // 2. Poll transcript tail for reasoning updates (live activity sekarang dari WS events)
        // limit 12: satu turn bisa berisi banyak baris tool sebelum baris assistant final.
        const tail = await rest.sessionTail(activeSession, 12);
        if (cancelled) return;

        const rows: any[] = Array.isArray(tail?.messages) ? tail.messages : (Array.isArray(tail?.data) ? tail.data : []);
        if (rows.length > 0) {
          const lastWithReasoning = [...rows].reverse().find(r => r.reasoning || r.reasoning_content);
          const lastMsg = rows[rows.length - 1];
          const isTurnStillActive = lastMsg?.role === 'user' || (lastMsg?.role === 'assistant' && !safeText(lastMsg?.content || lastMsg?.text).trim());
          if (lastWithReasoning && isTurnStillActive) {
            const serverReasoning = safeText(lastWithReasoning.reasoning_content || lastWithReasoning.reasoning);
            if (serverReasoning && serverReasoning.length > (sessionReasoningMapRef?.current?.[activeSession]?.length || 0)) {
              if (sessionReasoningMapRef?.current) sessionReasoningMapRef.current[activeSession] = serverReasoning;
              setStreamingReasoning?.(serverReasoning);
            }
          }
        }

        const currentTurnStart = Math.max(
          turnStartTimesRef.current[activeSession] || 0,
          turnStartTimesRef.current[activeRuntimeSession] || 0
        );
        const turnAge = currentTurnStart > 0 ? (Date.now() - currentTurnStart) : 0;

        const lastTailRow: any = rows.length > 0 ? rows[rows.length - 1] : null;
        const lastTailText = lastTailRow ? safeText(lastTailRow?.content || lastTailRow?.text).trim() : '';
        // Timestamp baris transcript bisa detik (backend) atau milidetik: normalisasi dulu.
        const rawTailStamp = Number(lastTailRow?.timestamp ?? lastTailRow?.at ?? lastTailRow?.created_at ?? 0);
        const tailStampMs = rawTailStamp > 1e12 ? rawTailStamp : rawTailStamp * 1000;
        // Tail hanya boleh dipakai sebagai bukti selesai kalau baris terakhirnya milik turn INI.
        const tailBelongsToCurrentTurn = tailStampMs > 0
          ? (currentTurnStart === 0 || tailStampMs >= currentTurnStart - 1000)
          : false;
        const tailProvesCompletion = Boolean(
          lastTailRow && lastTailRow.role === 'assistant' && lastTailText && tailBelongsToCurrentTurn
        );
        // --- Bukti REST: cari baris user MILIK KITA di transcript, lalu jawaban sesudahnya.
        // Ini jalur yang sama dengan yang dipakai user saat "pindah sesi lalu balik",
        // jadi hasilnya pasti benar walau event WS `message.complete` tidak pernah sampai.
        const norm = (v: any) => safeText(v).replace(/\s+/g, ' ').trim();
        const mine = norm(lastSubmittedTextRef.current).slice(0, 80);
        let userIdx = -1;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          const row = rows[i];
          if (row?.role !== 'user') continue;
          const rowText = norm(row?.content || row?.text);
          const matches = !mine || !rowText
            || rowText.includes(mine.slice(0, 40)) || mine.includes(rowText.slice(0, 40));
          if (matches) { userIdx = i; break; }
        }
        const answerAfterUser = userIdx >= 0
          ? rows.slice(userIdx + 1)
              .filter((r: any) => r?.role === 'assistant')
              .map((r: any) => norm(r?.content || r?.text))
              .filter(Boolean)
              .join('\n\n')
          : '';
        // Ada teks jawaban? (lewat pencocokan prompt, ATAU baris terakhir assistant berisi)
        const hasAnswerText = Boolean(answerAfterUser)
          || Boolean(lastTailRow && lastTailRow.role === 'assistant' && lastTailText);
        const answerSig = `${userIdx}:${answerAfterUser.length}:${lastTailRow?.id ?? ''}:${lastTailText.length}`;
        const prevSig = tailSigRef.current;
        tailSigRef.current = hasAnswerText
          ? (prevSig.sig === answerSig ? { sig: answerSig, hits: prevSig.hits + 1 } : { sig: answerSig, hits: 1 })
          : { sig: '', hits: 0 };
        // Tidak ada event WS baru ~2.5s = stream sudah berhenti bicara.
        const quietWs = Date.now() - lastEventAtRef.current > 2500;
        // Panjang jawaban tidak berubah 2 poll berturut-turut (~3s) → tidak ada token baru.
        const transcriptStable = tailSigRef.current.hits >= 2;
        const restProvesCompletion = hasAnswerText && transcriptStable && quietWs;

        // Lease sudah lepas lama dan tail bukan lagi "user menunggu" = turn benar-benar tuntas.
        const leaseReleasedLongEnough = !isHoldingBackendLease && turnAge > 6000 && lastTailRow?.role !== 'user';
        const inSubmitGrace = Date.now() < submitGraceUntilRef.current;
        // Turn ini sudah ditutup oleh `message.complete` di WS: jangan pernah
        // menghidupkan busy lagi walau tail DB belum ikut menulis jawabannya.
        const alreadyTerminated = currentTurnStart > 0 && terminalTurnStartRef.current >= currentTurnStart;

        const turnFinished = alreadyTerminated
          || restProvesCompletion
          || leaseReleasedLongEnough;

        if (turnFinished) {
          turnDoneRef.current = true;
          if (safetyBusyTimerRef.current) { clearTimeout(safetyBusyTimerRef.current); safetyBusyTimerRef.current = null; }
          const dur = thinkingSecondsRef.current || (currentTurnStart > 0 ? Math.round(turnAge / 1000) : 0);
          if (dur > 0 && lastTailRow?.id) {
            messageDurationStoreRef.current[lastTailRow.id] = dur;
            try { if (typeof localStorage !== 'undefined') localStorage.setItem(`cockpit_dur_${storageScope}_${lastTailRow.id}`, String(dur)); } catch {}
          }
          setBusy(false);
          setStreamingReasoning?.('');
          clearQueuedProbe();
          setQueuedAdmission(null); // turn ditutup: antrean (kalau ada) akan jalan sendiri
          void syncMessages(0, true);
        } else {
          // Turn masih berjalan (atau transcript belum menyusul): pertahankan busy.
          setBusy(true);
        }
      } catch {}

      if (!cancelled && busy) {
        pollTimer = setTimeout(read, 1500);
      }
    };

    read();
    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [rest, connected, activeSession, busy, syncMessages]);

  const isEventForCurrentSession = useCallback((e: HermesEvent) => {
    if (!e.session_id) return true;
    return e.session_id === activeSession || e.session_id === activeRuntimeSession;
  }, [activeSession, activeRuntimeSession]);

  const isHoldingLease = runningSessionIds.has(activeSession) || (activeRuntimeSession ? runningSessionIds.has(activeRuntimeSession) : false);

  const liveActivity = useMemo(() => {
    const sessionEvents = ((events || []) as HermesEvent[]).filter(e =>
      e.session_id ? (e.session_id === activeSession || e.session_id === activeRuntimeSession) : false
    );
    const currentTurnStart = Math.max(
      turnStartTimesRef.current[activeSession] || 0,
      turnStartTimesRef.current[activeRuntimeSession] || 0
    );
    const newest = sessionEvents[0];
    const age = newest ? Date.now() - (newest.receivedAt || 0) : Infinity;

    // Only consider message.complete if event is strictly after turn start!
    if (newest?.type === 'message.complete' && (currentTurnStart === 0 || (newest.receivedAt || 0) > currentTurnStart)) {
      return { label: '', active: false };
    }
    if (newest?.type === 'tool.start' || newest?.type === 'tool.progress' || newest?.type === 'tool.generating') {
      const name = safeText(newest.payload?.name || newest.payload?.tool_name || 'tool');
      const detail = toolSummary(name, newest.payload?.args || newest.payload?.arguments, null);
      return { label: `${toolTitle(name)}${detail ? ` · ${detail}` : ''}`.slice(0, 72), active: true };
    }
    if (newest?.type === 'message.delta' && age < 5000) return { label: 'Menulis balasan…', active: true };
    if (newest?.type === 'reasoning.delta' && age < 5000) return { label: 'Thinking…', active: true };
    if (newest?.type === 'status.update' && age < 15000) {
      const text = safeText(newest.payload?.text).replace(/\s+/g, ' ').trim();
      if (text) return { label: text.slice(0, 72), active: true };
    }
    // Hanya `busy` (turn yang kita mulai) yang boleh memaksa label Processing.
    // Lease backend sering nempel di sesi TUI walau turn sudah selesai.
    if (busy) return { label: 'Processing…', active: true };
    return { label: '', active: false };
  }, [events, busy, activeSession, activeRuntimeSession, isHoldingLease]);

  useEffect(() => {
    const recentEvents = ((events || []) as HermesEvent[]).slice(0, 15);
    const currentTurnStart = Math.max(
      turnStartTimesRef.current[activeSession] || 0,
      turnStartTimesRef.current[activeRuntimeSession] || 0
    );

    // Event WS itu live (bukan transcript basi), jadi grace window TIDAK boleh dipakai
    // di sini: kalau ditahan, effect ini tak pernah re-run setelah grace lewat dan
    // busy nyangkut selamanya (thinking box tetap tampil setelah jawaban selesai).
    const terminalEvent = recentEvents.find(e => {
      const matchSid = !e.session_id || e.session_id === activeSession || e.session_id === activeRuntimeSession;
      if (!matchSid) return false;
      if (e.type !== 'message.complete' && e.type !== 'session.idle') return false;
      // Strictly ignore events from before current turn started!
      const isFresh = currentTurnStart > 0
        ? (e.receivedAt || 0) > currentTurnStart
        : (Date.now() - (e.receivedAt || 0)) < 15000;
      return isFresh;
    });

      if (terminalEvent) {
        const dur = thinkingSecondsRef.current || (currentTurnStart > 0 ? Math.round((Date.now() - currentTurnStart) / 1000) : 0);
        const lastMsg = messagesRef.current.at(-1);
        if (dur > 0 && lastMsg?.id) {
          messageDurationStoreRef.current[lastMsg.id] = dur;
          try { if (typeof localStorage !== 'undefined') localStorage.setItem(`cockpit_dur_${storageScope}_${lastMsg.id}`, String(dur)); } catch {}
        }
        // Tandai turn ini tuntas: poller DB tidak boleh menghidupkan busy lagi.
        if (currentTurnStart > 0) terminalTurnStartRef.current = currentTurnStart;
        turnDoneRef.current = true;
        if (safetyBusyTimerRef.current) { clearTimeout(safetyBusyTimerRef.current); safetyBusyTimerRef.current = null; }
        setBusy(false);
        setStreamingReasoning?.('');
        clearQueuedProbe();
        setQueuedAdmission(null);
        const timer = setTimeout(() => void syncMessages(0, true), 600);
        return () => clearTimeout(timer);
      }
    const newest = recentEvents[0];
    if (newest?.type === 'sessions.changed') {
      // Reload drawer sessions list silently, NEVER clear busy mid-turn!
      loadSessionsRef.current?.(true, DRAWER_MIN_VISIBLE_SESSIONS, 'chats')?.catch?.(() => undefined);
    }
  }, [events, syncMessages, activeSession, activeRuntimeSession, clearQueuedProbe]);

  // Sinkronkan pil `Queued:` langsung dari snapshot `session.info.pending`.
  // Hermes selalu insert admission baru sebagai 'queued' dulu (~20-40ms di sesi idle),
  // jadi kita cuma tampilkan pil saat ada turn lain / queue_held, atau lewat probe 450ms.
  useEffect(() => {
    const infoEv = ((events || []) as HermesEvent[]).slice(0, 20).find(e => {
      if (e.type !== 'session.info') return false;
      if (!Array.isArray(e.payload?.pending)) return false;
      return !e.session_id || e.session_id === activeSession || e.session_id === activeRuntimeSession;
    });
    if (!infoEv || infoEv === lastHandledSessionInfoRef.current) return;
    lastHandledSessionInfoRef.current = infoEv;

    const pendingList: any[] = infoEv.payload.pending;
    const cand = pendingSubmitRef.current;
    if (cand?.admissionId) {
      const matchRow = pendingList.find((p: any) => String(p?.admission_id || '') === cand.admissionId);
      if (matchRow && matchRow.status && matchRow.status !== 'queued') {
        lastClaimedAdmissionRef.current = cand.admissionId;
      }
    }

    const evaluation = evaluatePendingQueue({
      pending: pendingList,
      queueHeld: Boolean(infoEv.payload?.queue_held),
      running: Boolean(infoEv.payload?.running),
      wasBusyBeforeSubmit: cand?.wasBusy,
      fallbackText: cand?.text,
    });

    if (evaluation.action === 'clear') {
      clearQueuedProbe();
      setQueuedAdmission(null);
      if (cand && (!cand.sessionId || cand.sessionId === activeSession || cand.sessionId === activeRuntimeSession)) {
        pendingSubmitRef.current = null;
        armSafetyBusyTimer();
      }
      return;
    }

    if (evaluation.action === 'show' && evaluation.admission) {
      clearQueuedProbe();
      const otherActive = pendingList.some(
        (p: any) =>
          p?.admission_id &&
          String(p.admission_id) !== evaluation.admission!.admission_id &&
          (p.status === 'started' || p.status === 'unknown')
      );
      if (cand && cand.admissionId === evaluation.admission.admission_id) {
        if (cand.sessionId && cand.prevTurnStart > 0 && (cand.wasBusy || otherActive)) {
          turnStartTimesRef.current[cand.sessionId] = cand.prevTurnStart;
        }
        pendingSubmitRef.current = null;
      }
      setQueuedAdmission(evaluation.admission);
    }
    // 'defer': tunggu probe prompt.receipt (450ms) — jangan flash pil di sesi idle.
  }, [events, activeSession, activeRuntimeSession, clearQueuedProbe, armSafetyBusyTimer]);

  const [allClear, setAllClear] = useState(false);
  const wasActiveRef = useRef(false);
  const allClearTimerRef = useRef<any>(null);

  const [thinkingSeconds, setThinkingSeconds] = useState(0);
  useEffect(() => { thinkingSecondsRef.current = thinkingSeconds; }, [thinkingSeconds]);

  const recentEvents = ((events || []) as HermesEvent[]).slice(0, 20);
  const sessionRecentEvents = recentEvents.filter(e =>
    e.session_id ? (e.session_id === activeSession || e.session_id === activeRuntimeSession) : false
  );
  const currentTurnStart = Math.max(
    turnStartTimesRef.current[activeSession] || 0,
    turnStartTimesRef.current[activeRuntimeSession] || 0
  );
  const latestTerminalEvent = sessionRecentEvents.find(e => {
    if (e.type !== 'message.complete' && e.type !== 'session.idle') return false;
    return currentTurnStart > 0 ? (e.receivedAt || 0) > currentTurnStart : (Date.now() - (e.receivedAt || 0)) < 25000;
  });
  const lastDeltaEvent = sessionRecentEvents.find(e => e.type === 'message.delta');

  // SATU sumber kebenaran untuk status turn (lihat src/turnState.ts + tests/turnState.test.cjs).
  // Jangan menambah sinyal baru di luar ini: semua bug status sebelumnya lahir dari
  // kombinasi busy/isTerminated/liveActivity/lease/allClear yang dihitung terpisah.
  const turn = deriveTurnState({
    connected,
    busy,
    turnDone: turnDoneRef.current,
    leaseActive: isHoldingLease,
    liveActive: liveActivity.active,
    allClear,
    lastDeltaAt: lastDeltaEvent?.receivedAt || 0,
    terminalAt: latestTerminalEvent?.receivedAt || 0,
    turnStart: currentTurnStart,
    now: Date.now(),
  });
  const isTerminated = turn.terminated;
  const isResponding = turn.streaming;
  const isProcessing = turn.processing;
  const isBusyOrActive = turn.busyOrActive;

  // Thinking box: turunan langsung dari state machine di atas (jangan dihitung ulang
  // di sini — itu yang dulu bikin box nyangkut / hilang prematur).
  const isThinking = turn.thinking;

  const isSessionRunning = useCallback((sid: string) => {
    if (!sid) return false;
    if (activeSession === sid && isBusyOrActive) return true;
    return runningSessionIds.has(sid);
  }, [activeSession, isBusyOrActive, runningSessionIds]);

  const soundReadyRef = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => { soundReadyRef.current = true; }, 1500);
    return () => clearTimeout(t);
  }, []);

  const hasStreamedThisTurnRef = useRef(false);

  useEffect(() => {
    if (busy) {
      hasStreamedThisTurn = false;
      hasStreamedThisTurnRef.current = false;
      if (!wasActiveRef.current && soundReadyRef.current) {
        playVoiceAlert('processing', {
          provider: sessionModelInfo?.provider || modelInfo?.provider,
          model: pillModel || modelInfo?.model,
          reasoning: reasoningEffort
        });
      }
      wasActiveRef.current = true;
      if (allClearTimerRef.current) {
        clearTimeout(allClearTimerRef.current);
        allClearTimerRef.current = null;
      }
      if (allClear) setAllClear(false);
    } else if (wasActiveRef.current) {
      wasActiveRef.current = false;
      hasStreamedThisTurn = false;
      if (soundReadyRef.current) {
        playVoiceAlert('allclear');
      }
      setTimeout(() => void syncMessages(0, true), 600);
      setAllClear(true);
      if (allClearTimerRef.current) clearTimeout(allClearTimerRef.current);
      allClearTimerRef.current = setTimeout(() => {
        setAllClear(false);
        allClearTimerRef.current = null;
      }, 3000);
    }
  }, [busy, syncMessages]);

  // Voice alert for streaming start
  useEffect(() => {
    if (isResponding && !hasStreamedThisTurnRef.current && wasActiveRef.current && soundReadyRef.current) {
      hasStreamedThisTurnRef.current = true;
      playVoiceAlert('streaming');
    }
  }, [isResponding]);

  useEffect(() => {
    return () => {
      if (allClearTimerRef.current) clearTimeout(allClearTimerRef.current);
      if (safetyBusyTimerRef.current) clearTimeout(safetyBusyTimerRef.current);
      if (queuedProbeTimerRef.current) clearTimeout(queuedProbeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setAllClear(false);
    wasActiveRef.current = false;
    turnDoneRef.current = false;
    tailSigRef.current = { sig: '', hits: 0 };
    if (safetyBusyTimerRef.current) { clearTimeout(safetyBusyTimerRef.current); safetyBusyTimerRef.current = null; }
    clearQueuedProbe();
    pendingSubmitRef.current = null;
    lastHandledSessionInfoRef.current = null;
    lastClaimedAdmissionRef.current = '';
    setShowJumpToLatest(false);
    setQueuedAdmission(null);
    setSearchOpen(false);
    setSearchQuery('');
    setHasSubmittedSearch(false);
    if (allClearTimerRef.current) {
      clearTimeout(allClearTimerRef.current);
      allClearTimerRef.current = null;
    }
  }, [activeSession, clearQueuedProbe]);

  useEffect(() => {
    if (!searchOpen || Platform.OS !== 'web') return;
    const closeSearch = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !openModalStack.length && !event.defaultPrevented) setSearchOpen(false);
    };
    return listenForShortcut(closeSearch);
  }, [searchOpen]);

  const beaconPulse = useRef(new Animated.Value(0.4)).current;
  useEffect(() => {
    if (isProcessing || isResponding) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(beaconPulse, { toValue: 1, duration: 420, useNativeDriver: Platform.OS !== 'web' }),
          Animated.timing(beaconPulse, { toValue: 0.35, duration: 420, useNativeDriver: Platform.OS !== 'web' }),
        ])
      );
      loop.start();
      return () => loop.stop();
    } else {
      beaconPulse.setValue(1);
    }
  }, [isProcessing, isResponding, beaconPulse]);

  useEffect(() => {
    if (!activeSession) return;
    const lastUser = [...visibleMessages].reverse().find(m => m.role === 'user');
    const lastUserAt = lastUser?.at || 0;

    if (isBusyOrActive) {
      if (!turnStartTimesRef.current[activeSession]) {
        let savedStart = 0;
        try {
          if (typeof localStorage !== 'undefined') {
            savedStart = Number(localStorage.getItem(`cockpit_turn_start_${storageScope}_${activeSession}`)) || 0;
          }
        } catch {}

        if (savedStart > 0 && (Date.now() - savedStart) < 7200000) {
          turnStartTimesRef.current[activeSession] = savedStart;
        } else if (lastUserAt > 0 && (Date.now() - lastUserAt) < 7200000) {
          turnStartTimesRef.current[activeSession] = lastUserAt;
        } else {
          turnStartTimesRef.current[activeSession] = Date.now();
        }
      }
      const tick = () => {
        const start = turnStartTimesRef.current[activeSession] || Date.now();
        const elapsed = Math.max(1, Math.round((Date.now() - start) / 1000));
        setThinkingSeconds(elapsed);
        thinkingSecondsRef.current = elapsed;
      };
      tick();
      const interval = setInterval(tick, 1000);
      return () => clearInterval(interval);
    } else {
      if (!allClear && !busy) {
        delete turnStartTimesRef.current[activeSession];
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(`cockpit_turn_start_${storageScope}_${activeSession}`);
          }
        } catch {}
      }
    }
  }, [isBusyOrActive, activeSession, visibleMessages, allClear, busy]);

  useEffect(() => {
    if (isThinking && stickToBottomRef.current) {
      autoScrollToBottom(false);
    }
  }, [isThinking, streamingReasoning, autoScrollToBottom]);
  const renderMessages = () => {
    const nodes: React.ReactNode[] = [];
    let pendingCalls: NonTextPart[] = [];
    const flush = (key: string, nextMsg?: Message) => {
      if (!pendingCalls.length) return;
      const tokens = nextMsg?.tokenCount || estimateActionTokens(pendingCalls, nextMsg?.text || '');
      const model = nextMsg?.model || (nextMsg?.id ? messageModelStoreRef.current[nextMsg.id] : undefined) || sessionModel;
      nodes.push(
        <ActivitySummaryLine
          key={`calls-${key}`}
          parts={pendingCalls}
          tokens={tokens}
          estimated={!nextMsg?.tokenCount}
          model={model}
        />
      );
      pendingCalls = [];
    };
    // Count actual conversation messages (user & assistant), NOT raw tool calls
    const turnIndices: number[] = [];
    visibleMessages.forEach((m: Message, idx: number) => {
      if (m.role === 'user' || (m.role === 'assistant' && (m.text?.trim()?.length > 0 || m.parts?.some(p => p.kind === 'text')))) {
        turnIndices.push(idx);
      }
    });

    const totalTurns = turnIndices.length;
    const targetTurnsToShow = Math.max(visibleCount, 40);
    const cutoffTurnIdx = Math.max(0, totalTurns - targetTurnsToShow);
    const startMsgIdx = cutoffTurnIdx > 0 ? turnIndices[cutoffTurnIdx] : 0;
    const hiddenTurnsCount = cutoffTurnIdx;
    const displayedMessages = startMsgIdx > 0 ? visibleMessages.slice(startMsgIdx) : visibleMessages;

    if (hiddenTurnsCount > 0) {
      nodes.push(
        <View key="load-earlier-wrap" style={styles.loadEarlierWrap}>
          <Pressable onPress={() => setVisibleCount(prev => prev + 40)} style={styles.loadEarlierBtn}>
            <Ionicons name="time-outline" size={15} color={colors.primary} />
            <Text style={styles.loadEarlierText}>View earlier messages ({hiddenTurnsCount} more)</Text>
          </Pressable>
          <Pressable onPress={() => setVisibleCount(totalTurns + 100)} style={styles.loadAllBtn}>
            <Text style={styles.loadAllText}>Load all</Text>
          </Pressable>
        </View>
      );
    }

    displayedMessages.forEach((message: Message, index: number) => {
      if (isToolOnlyMessage(message)) {
        pendingCalls.push(...nonTextParts(message));
        return;
      }
      const isAssistant = message.role === 'assistant';
      const turnTools = isAssistant ? [...pendingCalls] : NO_TOOL_PARTS;
      if (isAssistant) {
        pendingCalls = [];
      } else if (pendingCalls.length > 0) {
        flush(message.id || String(index), message);
      }

      // Calculate turn duration for assistant messages:
      let turnDuration: number | undefined;
      if (isAssistant) {
        if (message.id && messageDurationStoreRef.current[message.id]) {
          turnDuration = messageDurationStoreRef.current[message.id];
        } else {
          try {
            if (typeof localStorage !== 'undefined' && message.id) {
              const saved = Number(localStorage.getItem(`cockpit_dur_${storageScope}_${message.id}`));
              if (saved > 0) {
                turnDuration = saved;
                messageDurationStoreRef.current[message.id] = saved;
              }
            }
          } catch {}

          if (!turnDuration) {
            const searchList = visibleMessages.slice(0, startMsgIdx + index);
            const prevUser = [...searchList].reverse().find(m => m.role === 'user');
            if (prevUser && message.at && prevUser.at && message.at > prevUser.at) {
              const sec = Math.round((message.at - prevUser.at) / 1000);
              if (sec >= 1 && sec <= 7200) {
                turnDuration = sec;
                if (message.id) {
                  messageDurationStoreRef.current[message.id] = sec;
                  try { localStorage.setItem(`cockpit_dur_${storageScope}_${message.id}`, String(sec)); } catch {}
                }
              }
            }
          }
        }
      }

      const isLast = (startMsgIdx + index) === visibleMessages.length - 1;
      const isStreaming = isLast && isAssistant && isResponding;
      const isCurrentMatch = searchOpen && hasSubmittedSearch && searchMatches[searchMatchIndex]?.id === message.id;
      const isAnyMatch = searchOpen && hasSubmittedSearch && searchMatches.some(m => m.id === message.id);
      nodes.push(
        <MessageBubble
          key={message.id}
          message={message}
          isStreaming={isStreaming}
          defaultModel={message.model || (message.id ? messageModelStoreRef.current[message.id] : undefined) || sessionModel}
          extraToolParts={turnTools}
          isCurrentMatch={isCurrentMatch}
          isAnyMatch={isAnyMatch}
          onLayoutY={handleMessageLayout}
          duration={turnDuration}
          onRetry={() => void submit(message)}
        />
      );
    });
    if (!isBusyOrActive && pendingCalls.length > 0) {
      flush('tail');
    }
    return nodes;
  };
  const storedIdFromRpc = (r: any) => safeText(r?.stored_session_id || r?.session_key || r?.resumed || r?.id || r?.session_id);
  const runtimeIdFromRpc = (r: any) => safeText(r?.session_id || r?.runtime_session_id || r?.id);
  const activeSessionTitle = activeSession
    ? (titleOf(sessions.find((s: SessionSummary) => sessionId(s) === activeSession) || ({ title: shortId(activeSession) } as any)) || shortId(activeSession))
    : 'New chat';
  const sortedSessions = useMemo(() => [...sessions].sort((a, b) => sessionTime(b) - sessionTime(a)), [sessions]);
  const drawerSessions = sortedSessions.filter(s => {
    if (!isUserFacingSession(s)) return false;
    if (drawerMode === 'cron' ? !isCronSession(s) : isCronSession(s)) return false;
    const q = drawerQuery.trim().toLowerCase();
    if (!q) return true;
    return `${titleOf(s)} ${sessionId(s)}`.toLowerCase().includes(q);
  });

  const loadSessions = async (reset = false, minVisible = 0, mode: 'chats' | 'cron' = drawerMode) => {
    if (!rest) return;
    loadSessionsRef.current = loadSessions;
    let offset = reset ? 0 : sessionOffset;
    if (!reset && (!sessionsHasMore || loadingSessions || loadingMoreSessions)) return;
    const request = ++sessionListRequest.current;
    setLoadingSessions(reset);
    setLoadingMoreSessions(!reset);
    try {
      const extra = mode === 'cron' ? 'source=cron' : 'exclude_sources=cron';
      const data = await rest.sessions(30, offset, 'include', extra);
      if (sessionListRequest.current !== request) return;
      const batch = Array.isArray(data) ? data : data.sessions || [];
      const total = Array.isArray(data) ? undefined : data.total;
      setSessions(prev => {
        // Retain the other filter's rows so the active chat keeps its title.
        const keep = reset ? prev.filter(s => isCronSession(s) !== (mode === 'cron')) : prev;
        return appendUniqueSessions(keep, batch);
      });
      setSessionOffset(offset + batch.length);
      setSessionsHasMore(batch.length === 30 && (typeof total !== 'number' || (offset + batch.length) < total));
    } finally {
      if (sessionListRequest.current === request) {
        setLoadingSessions(false);
        setLoadingMoreSessions(false);
      }
    }
  };
  const refresh = async () => loadSessions(true, DRAWER_MIN_VISIBLE_SESSIONS, 'chats');
  useEffect(() => { if (connected) refresh().catch(e => setErr(e.message)); }, [rest, connected]);

  const drawerCloseTimerRef = useRef<any>(null);
  const openDrawer = useCallback(() => {
    if (drawerCloseTimerRef.current) { clearTimeout(drawerCloseTimerRef.current); drawerCloseTimerRef.current = null; }
    setDrawerMode('chats');
    setDrawerVisible(true);
    void syncRunningSessions();
    if (Platform.OS !== 'web') {
      drawerSlideAnim.setValue(0);
      Animated.spring(drawerSlideAnim, {
        toValue: 1,
        damping: 24,
        stiffness: 220,
        mass: 0.8,
        useNativeDriver: false,
      }).start();
    }
    loadSessions(true, DRAWER_MIN_VISIBLE_SESSIONS, 'chats').catch(e => setErr(e.message));
  }, [loadSessions, drawerSlideAnim, syncRunningSessions]);

  const lastDrawerSignalRef = useRef<number>(openDrawerSignal || 0);
  useEffect(() => {
    if (!openDrawerSignal || openDrawerSignal === lastDrawerSignalRef.current) return;
    lastDrawerSignalRef.current = openDrawerSignal;
    openDrawer();
  }, [openDrawerSignal, openDrawer]);

  const closeDrawer = useCallback((afterClose?: () => void) => {
    if (Platform.OS === 'web') {
      setDrawerVisible(false);
      if (drawerCloseTimerRef.current) clearTimeout(drawerCloseTimerRef.current);
      if (afterClose) {
        drawerCloseTimerRef.current = setTimeout(() => {
          drawerCloseTimerRef.current = null;
          afterClose();
        }, 220);
      }
      return;
    }
    Animated.timing(drawerSlideAnim, {
      toValue: 0,
      duration: 210,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) {
        setDrawerVisible(false);
        if (afterClose) afterClose();
      }
    });
  }, [drawerSlideAnim]);

  useEffect(() => () => {
    if (drawerCloseTimerRef.current) clearTimeout(drawerCloseTimerRef.current);
  }, []);

  const drawerTranslateX = drawerSlideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-420, 0],
  });

  const scrimOpacity = drawerSlideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });

  // Only explicit navigation invalidates a pending send. The first prompt can
  // acquire a new session ID of its own while its receipt is still in flight.
  const changeChat = () => {
    sendingRef.current = null;
    setSubmitting(false);
    setErr('');
    return ++sessionTargetVersionRef.current;
  };

  // Model per-sesi: /api/model/info dan session.resume -> info.model dua-duanya cuma
  // nampilin DEFAULT PROFIL (sama untuk semua sesi) — itu sebabnya pill dulu kelihatan
  // nggak berubah saat pindah sesi. Satu-satunya nilai yang benar-benar per-sesi ada di
  // baris DB, yang dibaca oleh command /status. Jadi ambil dari situ, sekali per sesi.
  const modelFetchForRef = useRef<string>('');
  useEffect(() => {
    if (!rpc || !connected || !activeRuntimeSession) return;
    if (modelFetchForRef.current === activeRuntimeSession) return;
    modelFetchForRef.current = activeRuntimeSession;
    let cancelled = false;
    (async () => {
      try {
        const res: any = await rpc.slashExec(activeRuntimeSession, '/status');
        const out = safeText(res && (res.output || res.notice));
        const m = out.match(/(?:\*\*)?Model:(?:\*\*)?\s*`?([^`(\r\n]+)`?/i);
        if (!cancelled && m) {
          const found = m[1].replace(/\s*\(.*\)\s*$/, '').trim();
          if (found) {
            setSessionModelInfo((prev: any) => ({ ...prev, model: found }));
          }
        }
        const ctxMatch = out.match(/\*\*Context:\*\*\s*(?:~)?([0-9,]+)\s*(?:\/\s*([0-9,]+))?/i);
        if (!cancelled && ctxMatch) {
          const used = parseInt(ctxMatch[1].replace(/,/g, ''), 10);
          const total = ctxMatch[2] ? parseInt(ctxMatch[2].replace(/,/g, ''), 10) : 1000000;
          const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
          setSessionContext({ used, total, pct });
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [rpc, connected, activeRuntimeSession]);

  const openSession = async (sid: string) => {
    if (!sid) return;
    if (drawerVisible) closeDrawer();
    if (activeTab !== 'chat') onSelectTab?.('chat');
    if (activeSession === sid && messages.length > 0) {
      void syncMessages();
      return;
    }
    const version = changeChat();
    setBusy(false);
    setActiveSession(sid);
    setActiveRuntimeSession('');

    // Immediately resolve the target session's model from existing sessions list
    const targetSession = sessions.find((s: SessionSummary) => sessionId(s) === sid);
    const targetModel = targetSession?.model ? String(targetSession.model) : null;
    setSessionModelInfo(targetModel ? { model: targetModel, provider: targetSession?.provider as string } : null);

    flushReasoningBuffer?.('clear');
    setStreamingReasoning?.(sessionReasoningMapRef?.current?.[sid] || '');
    setMessages([]);
    setLoadingMessages(true);
    try {
      const sessionModel = targetModel || modelInfo?.model || 'Model';

      // 1. Instant path: fetch full messages via REST immediately
      if (rest) {
        try {
          const data = await rest.transcript(sid);
          if (sessionTargetVersionRef.current !== version) return;
          const fastNorm = normalizeMessages(data, sessionModel, messageModelStoreRef.current);
          if (fastNorm.length > 0) {
            setMessages(fastNorm);
            setLoadingMessages(false);
          }
        } catch {
          if (sessionTargetVersionRef.current !== version) return;
        }

        if (!targetModel) {
          rest.sessionDetail(sid).then((detail: any) => {
            if (sessionTargetVersionRef.current !== version || !detail?.model) return;
            setSessionModelInfo({ model: detail.model, provider: detail.provider });
            setSessions((prev: SessionSummary[]) => prev.map(s => sessionId(s) === sid ? { ...s, model: detail.model } : s));
          }).catch(() => undefined);
        }
      }

      // 2. In parallel/background: resume live runtime session over WebSocket
      if (rpc) {
        const resumed: any = await resumeSessionHydrated(sid);
        if (sessionTargetVersionRef.current !== version) return;
        const isRunning = Boolean(resumed?.running || resumed?.status === 'streaming');
        setBusy(isRunning);
        const stored = storedIdFromRpc(resumed) || sid;
        setActiveSession(stored);
        setActiveRuntimeSession(runtimeIdFromRpc(resumed));

        const rModel = resumed?.info?.model || resumed?.model;
        if (rModel) {
          setSessionModelInfo((prev: any) => ({
            ...prev,
            model: rModel,
            provider: resumed?.info?.provider || prev?.provider
          }));
          setSessions((prev: SessionSummary[]) => prev.map(s => sessionId(s) === stored ? { ...s, model: rModel } : s));
        }

        const rawMessages = resumed?.messages || [];
        const rpcNorm = normalizeMessages(rawMessages, rModel || sessionModel, messageModelStoreRef.current);
        if (rpcNorm.length > 0) {
          setMessages((prev: Message[]) => {
            if (prev.length >= rpcNorm.length) return prev;
            return rpcNorm;
          });
        }
        saveLastSessionId(stored, storageScope).catch(() => undefined);
        saveMessageModels(messageModelStoreRef.current, storageScope).catch(() => undefined);
      }
    } catch (e: any) {
      if (sessionTargetVersionRef.current !== version) return;
      setErr(sessionError(e, 'Could not open this chat.'));
    } finally {
      if (sessionTargetVersionRef.current === version) {
        setLoadingMessages(false);
      }
    }
  };

  // Pulse and the sidebar must resume the same way, including prompt and model state.
  React.useImperativeHandle(openSessionRef, () => openSession);

  const newSession = async () => {
    if (!rpc || !connected) return;
    const version = changeChat();
    setLoadingMessages(true);
    flushReasoningBuffer?.('clear');
    setStreamingReasoning?.('');
    setSessionModelInfo(null);
    try {
      const r: any = await rpc.createSession();
      if (sessionTargetVersionRef.current !== version) return;
      const stored = storedIdFromRpc(r);
      const runtime = runtimeIdFromRpc(r);
      const sid = stored || runtime;
      setBusy(false);
      setActiveSession(sid);
      setActiveRuntimeSession(runtime);
      setMessages([]);
      if (drawerVisible) closeDrawer();
      if (activeTab !== 'chat') onSelectTab?.('chat');
      if (sid) saveLastSessionId(sid, storageScope).catch(() => undefined);
      await refresh();
    } catch (e: any) {
      if (sessionTargetVersionRef.current !== version) return;
      setErr(e.message);
    } finally {
      if (sessionTargetVersionRef.current === version) {
        setLoadingMessages(false);
      }
    }
  };

  // Slash commands: the gateway has no command.run RPC, so the catalog is only
  // used for discovery and each command maps to something the app can do.
  useEffect(() => {
    if (!rpc || !connected) return;
    let cancelled = false;
    rpc.commandsCatalog()
      .then((data: any) => {
        if (cancelled) return;
        const pairs: [string, string][] = Array.isArray(data?.pairs) ? data.pairs : [];
        setCatalog(pairs.map(([name, description]) => ({ name, description: safeText(description) })));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [rpc, connected]);

  const slashQuery = prompt.startsWith('/') ? prompt.slice(1).split(/\s+/)[0].toLowerCase() : null;
  const slashMatches = slashQuery === null ? [] : catalog
    .filter(c => c.name.replace(/^\//, '').toLowerCase().startsWith(slashQuery))
    .slice(0, 7);

  // Satu jalur buat semua command yang dieksekusi backend (lewat RPC `slash.exec`).
  // Output-nya bisa berupa laporan teks (modal) atau turn yang harus di-submit.
  const execSlashOnBackend = async (name: string, raw: string) => {
    if (!rpc) {
      setInfoModal({ title: name, body: 'Not connected to Hermes.' });
      return;
    }
    setInfoModal({ title: name, body: 'Running…' });
    // slash.exec butuh session id RUNTIME dari gateway (bukan id sesi tersimpan);
    // kalau salah dia balas {"code":4001,"message":"session not found"}. Id ini
    // kosong setelah buka app / habis reconnect, jadi disiapkan di sini kalau perlu.
    let sid = activeRuntimeSession;
    if (!sid) {
      try {
        const stored = activeSession || activeSessionRef?.current || '';
        const r: any = stored ? await resumeSessionHydrated(stored) : await rpc.createSession();
        sid = runtimeIdFromRpc(r);
        const st = storedIdFromRpc(r);
        if (sid) setActiveRuntimeSession(sid);
        if (st && !stored) setActiveSession(st);
      } catch (e: any) {
        setInfoModal({ title: name, body: `Couldn't prepare session: ${e && e.message ? e.message : String(e)}` });
        return;
      }
    }
    if (!sid) {
      setInfoModal({ title: name, body: "Couldn't prepare the runtime session. Try again in a moment." });
      return;
    }
    try {
      const reply: any = await rpc.slashExec(sid, raw.trim());
      if (reply && (reply.type === 'skill' || reply.type === 'send')) {
        const notice = safeText(reply.notice);
        if (notice) {
          setMessages((m: Message[]) => [...m, { id: makeId(), role: 'system', text: notice, parts: [{ kind: 'text', text: notice }], at: Date.now() }]);
        }
        if (reply.message) {
          setInfoModal(null);
          await rpc.submitPrompt(sid, String(reply.message));
          return;
        }
        setInfoModal({ title: name, body: notice || 'No output.' });
        return;
      }
      const out = safeText(reply && (reply.output || reply.notice)) || `/${name.replace(/^\//, '')}: no output.`;
      setInfoModal({ title: name, body: out });
    } catch (e: any) {
      const msg = String(e && e.message ? e.message : e);
      setInfoModal({
        title: name,
        body: /unsupported_command/i.test(msg)
          ? `Command ${name} isn't supported for this session.`
          : `Failed to run ${name}: ${msg}`
      });
    }
  };

  const runSlash = async (raw: string) => {
    const name = raw.trim().split(/\s+/)[0].toLowerCase();
    switch (name) {
      case '/new':
      case '/clear':
        await newSession();
        return;
      case '/rename':
        if (activeSession) openRename(activeSession, activeSessionTitle);
        return;
      case '/model':
        await onModelPress();
        return;
      case '/status':
        await execSlashOnBackend(name, raw);
        return;
      case '/skills':
        onNavigate('settings', 'skills');
        return;
      case '/cron':
        onNavigate('settings', 'cron');
        return;
      case '/logs':
        onNavigate('logs');
        return;
      case '/stop':
      case '/interrupt':
        if (rpc && activeRuntimeSession) {
          try { await rpc.interrupt(activeRuntimeSession); setInfoModal({ title: 'Interrupt', body: 'Stop signal sent to the session.' }); }
          catch (e: any) { setErr(e.message); }
        } else {
          setInfoModal({ title: 'Interrupt', body: 'No active session running.' });
        }
        return;
      case '/usage':
        await execSlashOnBackend(name, raw);
        return;
      case '/help':
      case '/commands': {
        const list = catalog.length ? catalog : [];
        setInfoModal({
          title: 'Perintah slash',
          body: list.length
            ? list.map(c => `${c.name} — ${c.description}`).join('\n')
            : 'Command catalog not loaded yet.'
        });
        return;
      }
      default: {
        const inCatalog = catalog.some(c => c.name.toLowerCase() === name);
        if (!inCatalog || SLASH_LOCAL_ONLY.has(name)) {
          setInfoModal({
            title: name,
            body: inCatalog
              ? `Command ${name} needs another surface (terminal/editor); not supported in Cockpit yet.`
              : `Unknown command ${name}. Type /help for the command list.`
          });
          return;
        }
        // Command katalog: jalankan lewat RPC `slash.exec`. Penting — jangan pakai
        // prompt.submit: itu cuma nerusin teks ke model, command-nya nggak dieksekusi.
        await execSlashOnBackend(name, raw);
      }
    }
  };

  const openRename = (id: string, title: string) => {
    if (!id) return;
    setEditError('');
    setRenameValue(title || '');
    setRenameTarget({ id, title: title || '' });
  };

  const confirmDelete = async () => {
    if (!rest || !deleteTarget || deleting) return;
    const version = sessionTargetVersionRef.current;
    setDeleting(true); setEditError('');
    try {
      await rest.deleteSession(deleteTarget.id);
      setSessions((prev: SessionSummary[]) => prev.filter(s => sessionId(s) !== deleteTarget.id));
      if (version === sessionTargetVersionRef.current && activeSession === deleteTarget.id) {
        changeChat();
        setBusy(false);
        setLoadingMessages(false);
        setActiveSession(''); setActiveRuntimeSession(''); setSessionModelInfo(null); setMessages([]);
        clearLastSessionId(storageScope).catch(() => undefined);
      }
      setDeleteTarget(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e: any) {
      setEditError(sessionError(e, 'Could not update this chat. Try again.'));
    } finally {
      setDeleting(false);
    }
  };

  const submitRename = async () => {
    if (!rest || !renameTarget || renaming) return;
    const title = renameValue.trim();
    if (!title) return;
    setRenaming(true); setEditError('');
    try {
      await rest.renameSession(renameTarget.id, title);
      setSessions((prev: SessionSummary[]) => prev.map(s => (sessionId(s) === renameTarget.id ? { ...s, title } : s)));
      setRenameTarget(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e: any) {
      setEditError(sessionError(e, 'Could not update this chat. Try again.'));
    } finally {
      setRenaming(false);
    }
  };

  const submit = async (retryMessage?: Message) => {
    const version = sessionTargetVersionRef.current;
    if (sendingRef.current === version || loadingMessages || !connected || !rpc) return;
    const retry = retryMessage?.retry;
    const pendingAttachments = retry?.attachments ?? attachments;
    if (isListeningRef.current) {
      stopListening();
    }
    const raw = (retry?.text ?? prompt).trim();
    if (!raw && !pendingAttachments.length) return;
    if (!retry && raw.startsWith('/') && !pendingAttachments.length) {
      setPrompt('');
      await runSlash(raw);
      return;
    }
    if (busy && pendingAttachments.length) {
      setErr('Attachments cannot be queued yet — send after this turn finishes.');
      return;
    }
    sendingRef.current = version;
    setSubmitting(true);
    let storedSid = activeSession;
    let runtimeSid = activeRuntimeSession;
    const wasBusyBeforeSubmit = busy;
    const prevTurnStart = storedSid ? (turnStartTimesRef.current[storedSid] || 0) : 0;
    setBusy(true); setErr('');
    // Tahan semua heuristik "turn selesai" sampai pesan user baru benar-benar
    // ter-commit di transcript (kalau tidak: processing → all clear → processing).
    submitGraceUntilRef.current = Date.now() + 3500;
    terminalTurnStartRef.current = 0; // turn baru: buka lagi penilaian selesai
    turnDoneRef.current = false;
    tailSigRef.current = { sig: '', hits: 0 };
    setShowJumpToLatest(false);
    stickToBottomRef.current = true;
    if (storedSid) {
      turnStartTimesRef.current[storedSid] = Date.now();
      if (sessionReasoningMapRef?.current) sessionReasoningMapRef.current[storedSid] = '';
    }
    setThinkingSeconds(1);
    setStreamingReasoning?.('');
    flushReasoningBuffer?.('clear'); // buang sisa delta turn sebelumnya
    scrollToBottom(false);
    const pendingId = retryMessage?.id || makeId();
    const submissionId = retry?.submissionId || globalThis.crypto?.randomUUID?.() || `cockpit-${pendingId}`;
    const isCurrent = () => sessionTargetVersionRef.current === version;
    try {
      const liveRpc = () => {
        if (!isCurrent()) throw new Error('Chat changed during submission');
        return getRpc?.() || rpc;
      };
      const reattachSession = async (client: any) => {
        const r: any = storedSid ? await resumeSessionHydrated(storedSid, client) : await client.createSession();
        if (!isCurrent()) throw new Error('Chat changed during submission');
        runtimeSid = runtimeIdFromRpc(r);
        storedSid = storedIdFromRpc(r) || storedSid || runtimeSid;
        setActiveRuntimeSession(runtimeSid);
        setActiveSession(storedSid);
        if (storedSid) saveLastSessionId(storedSid, storageScope).catch(() => undefined);
        return r;
      };
      const ensureSession = async () => {
        let client = liveRpc();
        if (!client?.connected && onReconnect) {
          await onReconnect();
          client = liveRpc();
          runtimeSid = '';
        }
        if (!client) throw new Error('Hermes WebSocket is not connected');
        if (!runtimeSid) {
          const r: any = await reattachSession(client);
          if (r?.messages && messages.length === 0) setMessages(normalizeMessages(r.messages));
        }
        return runtimeSid;
      };

      await ensureSession();

      // Execute an RPC action on the live session, auto-recovering if the socket closed or lost subscription
      const withSessionRetry = async <T,>(action: (client: any, sid: string) => Promise<T>): Promise<T> => {
        try {
          let client = liveRpc();
          if (!client?.connected && onReconnect) {
            await onReconnect();
            client = liveRpc();
            await reattachSession(client);
          }
          if (!client) throw new Error('Hermes WebSocket is not connected');
          return await action(client, runtimeSid);
        } catch (err: any) {
          if (!isCurrent()) throw err;
          if (/not connected|not open|socket closed/i.test(err?.message)) {
            if (onReconnect) await onReconnect();
            const client = liveRpc();
            if (!client) throw err;
            await reattachSession(client);
            return await action(client, runtimeSid);
          }
          if (/session not found|permission_denied|resume required/i.test(err?.message)) {
            const client = liveRpc();
            if (!client) throw err;
            await reattachSession(client);
            return await action(client, runtimeSid);
          }
          throw err;
        }
      };

      // Upload / stage attachments via RPC if any
      const fileRefs: string[] = [];
      for (const att of pendingAttachments) {
        if (att.type === 'image') {
          await withSessionRetry((client, sid) => client.attachImageBytes(sid, att.name, att.base64));
        } else {
          const res: any = await withSessionRetry((client, sid) => client.attachFile(sid, att.name, att.dataUrl));
          if (res?.ref_text) {
            fileRefs.push(res.ref_text);
          }
        }
      }

      if (!isCurrent()) return;
      const text = raw;
      const promptToSend = [...fileRefs, text].filter(Boolean).join('\n\n') || (pendingAttachments.some(a => a.type === 'image') ? 'Apa yang lo lihat di gambar ini?' : '');
      // Dipakai poller untuk memastikan baris `user` di transcript memang prompt KITA,
      // bukan prompt turn sebelumnya (yang bikin status "selesai" menembak terlalu awal).
      lastSubmittedTextRef.current = promptToSend;

      const userDisplay = text
        ? (pendingAttachments.length ? `${pendingAttachments.map(a => `📎 ${a.name}`).join('\n')}\n\n${text}` : text)
        : pendingAttachments.map(a => `📎 ${a.name}`).join('\n');

      const optimistic: Message = {
        id: pendingId, role: 'user', text: userDisplay, parts: [{ kind: 'text', text: userDisplay }], at: Date.now(),
      };
      setMessages((prev: Message[]) => [...prev.filter(m => m.id !== pendingId), optimistic]);
      if (!retry) {
        setPrompt((draft: string) => draft === prompt ? '' : draft);
        setAttachments(prev => prev.filter(item => !pendingAttachments.includes(item)));
      }
      const receipt: any = await withSessionRetry((client, sid) => client.submitPrompt(sid, promptToSend, submissionId));
      if (!isCurrent()) return;
      // A sidebar refresh failure does not mean Hermes rejected the prompt.
      void refresh().catch(() => undefined);
      // Prompt sudah diterima gateway: grace boleh lebih pendek, tapi tetap beri
      // ruang sampai baris user baru muncul di transcript.
      submitGraceUntilRef.current = Math.max(submitGraceUntilRef.current, Date.now() + 3000);
      const qDecision = classifySubmitReceipt({
        status: receipt?.status,
        admission_id: receipt?.admission_id,
        wasBusyBeforeSubmit,
      });
      if (qDecision.isCandidate) {
        const admissionId = String(receipt.admission_id);
        clearQueuedProbe();
        if (lastClaimedAdmissionRef.current === admissionId) {
          // session.info sudah meng-claim admission ini sebelum response RPC pulang.
          pendingSubmitRef.current = null;
          armSafetyBusyTimer();
          return;
        }
        const trackedSid = storedSid || runtimeSid;
        pendingSubmitRef.current = {
          sessionId: trackedSid,
          admissionId,
          text: promptToSend,
          prevTurnStart,
          wasBusy: wasBusyBeforeSubmit,
        };
        if (qDecision.showImmediately) {
          // Turn lain memang sedang jalan: pulihkan turnStart turn aktif & jangan ganggu safety timer-nya.
          if (storedSid && prevTurnStart) turnStartTimesRef.current[storedSid] = prevTurnStart;
          setQueuedAdmission({ admission_id: admissionId, text: promptToSend });
          return;
        }
        // Sesi tampak idle: Hermes tetap return status 'queued' sebelum claim ~20-40ms.
        // Pertahankan turnStart baru, pasang safety timer, dan cek ulang lewat prompt.receipt.
        armSafetyBusyTimer();
        const probeSid = runtimeSid || storedSid;
        queuedProbeTimerRef.current = setTimeout(async () => {
          queuedProbeTimerRef.current = null;
          if (pendingSubmitRef.current?.admissionId !== admissionId) return;
          try {
            const client = liveRpc();
            if (!client?.connected || !probeSid) return;
            const latest: any = await client.promptReceipt(probeSid, admissionId);
            if (pendingSubmitRef.current?.admissionId !== admissionId) return;
            if (latest?.status === 'queued') {
              if (storedSid && prevTurnStart) turnStartTimesRef.current[storedSid] = prevTurnStart;
              setQueuedAdmission({ admission_id: admissionId, text: promptToSend });
            }
          } catch {}
          if (pendingSubmitRef.current?.admissionId === admissionId) {
            pendingSubmitRef.current = null;
          }
        }, 450);
        return;
      }
      clearQueuedProbe();
      pendingSubmitRef.current = null;
      armSafetyBusyTimer();
    } catch (e: any) {
      if (!isCurrent()) return;
      setErr(sessionError(e, 'Failed to send message.'));
      setMessages((prev: Message[]) => prev.map(m => m.id === pendingId
        ? { ...m, retry: { text: raw, attachments: pendingAttachments, submissionId } }
        : m));
      setBusy(wasBusyBeforeSubmit);
    } finally {
      if (sendingRef.current === version) {
        sendingRef.current = null;
        setSubmitting(false);
      }
    }
  };

  // Auto-restore previous active session or latest user chat on connect
  useEffect(() => {
    if (!rest || !connected) return;
    let cancelled = false;

    const restore = async () => {
      const version = sessionTargetVersionRef.current;
      const curSession = activeSession || activeSessionRef?.current;
      const curMsgCount = Math.max(messages.length, messagesRef?.current?.length || 0);
      if (curSession || curMsgCount > 0) return;

      try {
        const lastId = await loadLastSessionId(storageScope);
        if (cancelled || version !== sessionTargetVersionRef.current) return;
        // A saved chat may be older than the first page, or a runtime-only /new.
        const raw = await rest.sessions(10, 0, 'include');
        if (cancelled || version !== sessionTargetVersionRef.current) return;
        const list = Array.isArray(raw) ? raw : (raw?.sessions || []);
        let targetId = lastId;
        if (lastId && !list.some((s: SessionSummary) => sessionId(s) === lastId)) {
          try {
            const saved = await rest.sessionDetail(lastId);
            if (!saved || !isUserFacingSession(saved)) targetId = null;
          } catch { targetId = null; }
        }
        if (!targetId) {
          const latest = list.find((s: SessionSummary) => isUserFacingSession(s) && !isCronSession(s));
          targetId = latest ? sessionId(latest) : null;
        }
        if (targetId && !cancelled && version === sessionTargetVersionRef.current && !activeSessionRef.current && sendingRef.current === null) {
          await openSession(targetId);
        }
      } catch {}
    };

    restore();
    return () => { cancelled = true; };
  }, [rest, connected]);

  // Follow new messages / streaming deltas smoothly while pinned to bottom.
  const latestMessage = visibleMessages[visibleMessages.length - 1];
  const latestMessageText = latestMessage?.text || '';
  const latestMessagePartsLen = latestMessage?.parts?.length || 0;

  useEffect(() => {
    // Selama turn aktif (streaming/tool), lompat instan: smooth-scroll selalu
    // ketinggalan karena konten tumbuh lebih cepat dari durasi animasinya.
    if (stickToBottomRef.current) autoScrollToBottom(!(busy || isResponding));
  }, [
    visibleMessages.length,
    latestMessageText,
    latestMessagePartsLen,
    streamingReasoning,
    busy,
    isResponding,
    autoScrollToBottom
  ]);

  // A freshly opened session starts at the newest message.
  useEffect(() => {
    if (!loadingMessages) {
      stickToBottomRef.current = true;
      const timer = setTimeout(() => scrollToBottom(false), 50);
      return () => clearTimeout(timer);
    }
  }, [activeSession, loadingMessages, scrollToBottom]);

  // Keep the composer visible when the on-screen keyboard opens (native).
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener('keyboardDidShow', () => { if (stickToBottomRef.current) setTimeout(() => scrollToBottom(true), 60); });
    return () => show.remove();
  }, [scrollToBottom]);

  // Re-pin to bottom when the chat tab becomes visible again (e.g. after viewing
  // Logs/Pulse/Settings on desktop). Hidden via display:none, onLayout won't fire.
  useEffect(() => {
    if (showDesktopSidebar && activeTab === 'chat' && stickToBottomRef.current) {
      const timer = setTimeout(() => scrollToBottom(false), 60);
      return () => clearTimeout(timer);
    }
  }, [activeTab, showDesktopSidebar, scrollToBottom]);

  const renderSessionBrowser = (isDrawer: boolean) => (
    <>
      {onProfilePress ? (
        <Pressable
          onPress={() => (isDrawer ? closeDrawer(() => onProfilePress()) : onProfilePress())}
          style={({ pressed, hovered }: any) => [
            styles.profilePill,
            { alignSelf: 'flex-start', maxWidth: '100%' },
            hovered && styles.iconButtonHover,
            pressed && { opacity: 0.72, transform: [{ scale: 0.97 }] },
          ]}
          accessibilityLabel="Switch Hermes profile"
        >
          <Ionicons name="person-circle-outline" size={14} color={colors.primary} />
          <Text style={styles.profilePillText} numberOfLines={1}>{currentProfileName}</Text>
          <Ionicons name="chevron-down" size={11} color={colors.muted} />
        </Pressable>
      ) : null}
      <Button
        text="New chat"
        disabled={!connected}
        icon="add-outline"
        onPress={() => (isDrawer ? closeDrawer(() => { void newSession(); }) : void newSession())}
      />
      <View style={[styles.drawerFilterRow, { gap: 0 }]}>
        <SlidingThumb count={2} index={drawerMode === 'chats' ? 0 : 1} borderRadius={8} />
        <Pressable
          onPress={() => { setDrawerMode('chats'); void syncRunningSessions(); loadSessions(true, 0, 'chats').catch(e => setErr(e.message)); }}
          style={({ pressed }: any) => [styles.drawerFilterPill, pressed && { opacity: 0.8 }]}
        >
          <Text style={[styles.drawerFilterText, drawerMode !== 'chats' && { color: colors.muted }]}>Chat</Text>
        </Pressable>
        <Pressable
          onPress={() => { setDrawerMode('cron'); void syncRunningSessions(); loadSessions(true, 0, 'cron').catch(e => setErr(e.message)); }}
          style={({ pressed }: any) => [styles.drawerFilterPill, pressed && { opacity: 0.8 }]}
        >
          <Text style={[styles.drawerFilterText, drawerMode !== 'cron' && { color: colors.muted }]}>Cron</Text>
        </Pressable>
      </View>
      <View style={styles.sidebarSearchWrap}>
        <Ionicons name="search-outline" size={14} color={colors.muted} />
        <TextInput
          accessibilityLabel={drawerMode === 'cron' ? 'Search cron' : 'Search sessions'}
          ref={isDrawer ? undefined : sidebarSearchRef}
          value={drawerQuery}
          onChangeText={setDrawerQuery}
          placeholder={drawerMode === 'cron' ? 'Search cron…' : (isDrawer ? 'Search sessions…' : 'Search sessions… (Ctrl+K)')}
          placeholderTextColor={colors.faint}
          style={styles.chatSearchInput}
        />
        {drawerQuery ? (
          <Pressable accessibilityLabel="Clear session search" onPress={() => setDrawerQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={14} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {loadingSessions && drawerSessions.length === 0 ? <LoadingBlock label="Loading sessions…" compact /> : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 4, paddingBottom: 20 }}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => { if (isNearScrollEnd(event)) loadSessions(false).catch(e => setErr(e.message)); }}
          scrollEventThrottle={240}
        >
          {drawerSessions.map(s => {
            const sid = sessionId(s);
            const isRunning = isSessionRunning(sid);
            const isSel = activeSession === sid;
            return (
              <View key={sid} style={[styles.drawerItem, isSel && styles.drawerItemSelected]}>
                <Pressable
                  style={({ pressed }: any) => [{ flex: 1, minWidth: 0 }, pressed && { opacity: 0.72 }]}
                  onPress={() => {
                    if (isDrawer) closeDrawer();
                    void openSession(sid);
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {isRunning ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3.5, backgroundColor: isDark ? 'rgba(34,197,94,0.18)' : 'rgba(22,163,74,0.12)', paddingHorizontal: 5, paddingVertical: 1.5, borderRadius: 99 }}>
                        <View style={{ width: 5, height: 5, borderRadius: 99, backgroundColor: '#22c55e' }} />
                        <Text style={{ fontSize: 8.5, fontWeight: '800', color: isDark ? '#4ade80' : '#16a34a', letterSpacing: 0.3 }}>{isDrawer ? 'RUNNING' : 'RUN'}</Text>
                      </View>
                    ) : null}
                    <Text style={[styles.listTitle, { flexShrink: 1 }, isSel && { color: colors.primary }]} numberOfLines={1}>{titleOf(s)}</Text>
                  </View>
                  <Text style={styles.listSub} numberOfLines={1}>{shortId(sid)} · {safeText(s.message_count ?? 0)} msgs</Text>
                </Pressable>
                <Pressable
                  onPress={() => openRename(sid, titleOf(s))}
                  style={({ pressed, hovered }: any) => [
                    styles.drawerRenameBtn,
                    hovered && styles.iconButtonHover,
                    pressed && { opacity: 0.65, transform: [{ scale: 0.92 }] },
                  ]}
                  accessibilityLabel="Edit session"
                >
                  <Ionicons name="create-outline" size={15} color={colors.muted} />
                </Pressable>
              </View>
            );
          })}
          {!loadingSessions && !drawerSessions.length ? (
            <Text style={[styles.mutedCenter, { paddingVertical: 14 }]}>
              {drawerQuery.trim() ? 'No matching sessions.' : drawerMode === 'cron' ? 'No cron sessions yet.' : 'No chats yet.'}
            </Text>
          ) : null}
          {loadingMoreSessions ? <LoadingBlock label="Loading more…" compact /> : sessionsHasMore ? <Button text="Load more sessions" secondary onPress={() => loadSessions(false).catch(e => setErr(e.message))} /> : null}
        </ScrollView>
      )}
    </>
  );

  return <View style={[styles.chatRoot, showDesktopSidebar && { flexDirection: 'row' }]}>
    {showDesktopSidebar ? (
      <View
        nativeID="cockpit-desktop-sidebar"
        pointerEvents={desktopSidebarHidden ? 'none' : 'auto'}
        accessibilityElementsHidden={!!desktopSidebarHidden}
        style={[
          styles.desktopSidebar,
          desktopSidebarHidden && styles.desktopSidebarHidden,
          Platform.OS === 'web'
            ? ({ visibility: desktopSidebarHidden ? 'hidden' : 'visible' } as any)
            : desktopSidebarHidden && { display: 'none' },
        ]}
        {...(Platform.OS === 'web' ? ({ 'aria-hidden': !!desktopSidebarHidden } as any) : {})}
      >
        <View
          nativeID="cockpit-desktop-sidebar-inner"
          style={[
            styles.desktopSidebarInner,
            desktopSidebarHidden && { transform: [{ translateX: -10 }] },
          ]}
        >
          <View style={styles.desktopNavRow}>
            <SlidingThumb
              count={tabs.length}
              index={Math.max(0, tabs.findIndex(t => t.id === (activeTab === 'logs' || activeTab === 'pulse' || activeTab === 'settings' ? activeTab : 'chat')))}
              borderRadius={8}
            />
            {tabs.map(t => {
              const isActive = (activeTab === 'logs' || activeTab === 'pulse' || activeTab === 'settings' ? activeTab : 'chat') === t.id;
              return (
                <Pressable
                  key={t.id}
                  aria-pressed={isActive}
                  accessibilityLabel={t.label}
                  onPress={() => onSelectTab?.(t.id)}
                  style={({ pressed }: any) => [
                    styles.desktopNavBtn,
                    pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
                  ]}
                >
                  <Ionicons name={t.icon} size={15} color={isActive ? colors.primary : colors.muted} />
                  <Text style={[styles.desktopNavText, isActive && styles.desktopNavTextActive]} numberOfLines={1}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {renderSessionBrowser(false)}
        </View>
      </View>
    ) : null}
    <Animated.View style={[{ flex: 1, minWidth: 0 }, showDesktopSidebar && activeTab !== 'chat' && { display: 'none' }, chatTabAnimStyle]}>
    <View nativeID="cockpit-chat-topbar" style={styles.chatTopBar}>
      {!showDesktopSidebar ? (
        <Pressable
          onPress={openDrawer}
          hitSlop={6}
          style={({ pressed, hovered }: any) => [
            styles.iconButton,
            hovered && styles.iconButtonHover,
            pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
          ]}
          accessibilityLabel="Open chats"
        >
          <Ionicons name="menu-outline" size={22} color={colors.text} />
        </Pressable>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Pressable
          disabled={!activeSession}
          accessibilityLabel={`Edit chat, ${activeSessionTitle}`}
          onPress={() => activeSession && openRename(activeSession, activeSessionTitle)}
          style={({ pressed }: any) => [styles.chatTitleRow, pressed && activeSession && { opacity: 0.7 }]}
        >
          <Text style={styles.chatTitle} numberOfLines={1}>{activeSessionTitle}</Text>
          {activeSession ? <Ionicons name="create-outline" size={13} color={colors.faint} /> : null}
        </Pressable>
        <View style={styles.chatSubRow}>
          {status === 'error' ? (
            <>
              <View style={[styles.statusIndicatorDot, { backgroundColor: isDark ? '#ef4444' : '#dc2626' }]} />
              <Text style={[styles.statusIndicatorText, { color: isDark ? '#f87171' : '#dc2626' }]} numberOfLines={1}>
                Disconnected
              </Text>
            </>
          ) : !connected ? (
            <>
              <View style={[styles.statusIndicatorDot, { backgroundColor: isDark ? '#f59e0b' : '#d97706' }]} />
              <Text style={[styles.statusIndicatorText, { color: isDark ? '#fbbf24' : '#d97706' }]} numberOfLines={1}>
                {wasConnectedRef.current ? 'Reconnecting…' : 'Connecting…'}
              </Text>
            </>
          ) : allClear ? (
            <>
              <View style={[styles.statusIndicatorDot, { backgroundColor: colors.good }]} />
              <Text style={[styles.statusIndicatorText, { color: colors.muted }]} numberOfLines={1}>
                Ready
              </Text>
            </>
          ) : isResponding ? (
            <>
              <Animated.View style={[styles.statusIndicatorDot, { backgroundColor: colors.primary2, opacity: beaconPulse }]} />
              <Text style={[styles.statusIndicatorText, { color: colors.primary2 }]} numberOfLines={1}>
                Streaming
              </Text>
            </>
          ) : isProcessing ? (
            <>
              <Animated.View style={[styles.statusIndicatorDot, { backgroundColor: colors.primary, opacity: beaconPulse }]} />
              <Text style={[styles.statusIndicatorText, { color: colors.primary }]} numberOfLines={1}>
                Processing
              </Text>
            </>
          ) : (
            <>
              <View style={[styles.statusIndicatorDot, { backgroundColor: colors.faint }]} />
              <Text style={[styles.statusIndicatorText, { color: colors.muted }]} numberOfLines={1}>
                Idle
              </Text>
            </>
          )}
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Pressable
          onPress={() => setSearchOpen(prev => !prev)}
          hitSlop={6}
          style={({ pressed, hovered }: any) => [
            styles.iconButton,
            searchOpen && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
            hovered && styles.iconButtonHover,
            pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
          ]}
          accessibilityLabel={searchOpen ? "Close search" : "Search chats"}
          aria-expanded={searchOpen}
        >
          <Ionicons name={searchOpen ? "close-outline" : "search-outline"} size={19} color={searchOpen ? colors.primary : colors.text} />
        </Pressable>
        <Pressable
          onPress={newSession}
          disabled={!connected}
          hitSlop={6}
          style={({ pressed, hovered }: any) => [
            styles.iconButton,
            hovered && connected && styles.iconButtonHover,
            pressed && connected && { opacity: 0.65, transform: [{ scale: 0.94 }] },
          ]}
          accessibilityLabel="New chat"
        >
          <Ionicons name="add-outline" size={22} color={connected ? colors.text : colors.faint} />
        </Pressable>
      </View>
    </View>
    {searchOpen ? (
      <View style={[styles.chatSearchBar, webEnterAnim('searchBarEnter', 180)]}>
        <View style={styles.chatSearchInputWrapper}>
          <Ionicons name="search-outline" size={14} color={colors.primary} />
          <TextInput
            value={searchQuery}
            onChangeText={(text) => {
              setSearchQuery(text);
              setSearchMatchIndex(0);
              setHasSubmittedSearch(false);
            }}
            accessibilityLabel="Search messages in this session"
            placeholder="Search messages in this session…"
            blurOnSubmit={false}
            placeholderTextColor={colors.faint}
            style={styles.chatSearchInput}
            autoFocus
            returnKeyType="search"
            onSubmitEditing={handleSearchSubmit}
          />
          {searchQuery ? (
            <Pressable
              accessibilityLabel="Clear message search"
              onPress={() => {
                setSearchQuery('');
                setHasSubmittedSearch(false);
              }}
              hitSlop={8}
              style={{ padding: 2 }}
            >
              <Ionicons name="close-circle" size={15} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>

        {searchMatches.length > 1 ? (
          <View style={styles.searchNavControls}>
            <Text style={[styles.chatSearchBadgeText, TABULAR_NUMS_STYLE]}>
              {searchMatchIndex + 1}/{searchMatches.length}
            </Text>
            <Pressable
              onPress={() => scrollToMatch(searchMatchIndex - 1)}
              hitSlop={8}
              style={({ pressed }: any) => [styles.searchNavBtn, pressed && { opacity: 0.65 }]}
              accessibilityLabel="Previous"
            >
              <Ionicons name="chevron-up" size={15} color={colors.text} />
            </Pressable>
            <Pressable
              onPress={() => scrollToMatch(searchMatchIndex + 1)}
              hitSlop={8}
              style={({ pressed }: any) => [styles.searchNavBtn, pressed && { opacity: 0.65 }]}
              accessibilityLabel="Next"
            >
              <Ionicons name="chevron-down" size={15} color={colors.text} />
            </Pressable>
          </View>
        ) : searchMatches.length === 1 ? (
          <View style={styles.chatSearchBadge}>
            <Text style={styles.chatSearchBadgeText}>1 match</Text>
          </View>
        ) : searchQuery.trim() ? (
          <View style={styles.chatSearchBadge}>
            <Text style={[styles.chatSearchBadgeText, { color: colors.muted }]}>No matches</Text>
          </View>
        ) : null}
      </View>
    ) : null}
    {err ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6 }}>
        <Text role="alert" style={[styles.errorInline, { flex: 1, paddingHorizontal: 0, paddingBottom: 0 }]}>{err}</Text>
        <Pressable accessibilityLabel="Dismiss error" style={styles.iconButton} onPress={() => setErr('')}>
          <Ionicons name="close-outline" size={18} color={colors.muted} />
        </Pressable>
      </View>
    ) : null}
    {!online || (wasConnectedRef.current && !connected && status !== 'testing' && status !== 'error') ? (
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 8,
        paddingHorizontal: 12, paddingVertical: 7,
        backgroundColor: !online
          ? (isDark ? 'rgba(239,68,68,0.15)' : 'rgba(220,38,38,0.1)')
          : (isDark ? 'rgba(245,158,11,0.15)' : 'rgba(217,119,6,0.1)'),
        borderBottomWidth: 1,
        borderBottomColor: !online
          ? (isDark ? 'rgba(239,68,68,0.3)' : 'rgba(220,38,38,0.2)')
          : (isDark ? 'rgba(245,158,11,0.3)' : 'rgba(217,119,6,0.2)'),
      }}>
        <Ionicons
          name={!online ? 'cloud-offline-outline' : 'sync-outline'}
          size={14}
          color={!online ? (isDark ? '#f87171' : '#dc2626') : (isDark ? '#fbbf24' : '#d97706')}
        />
        <Text style={{
          flex: 1, fontSize: 11, fontWeight: '600',
          color: !online ? (isDark ? '#f87171' : '#dc2626') : (isDark ? '#fbbf24' : '#d97706'),
        }}>
          {!online ? 'No internet connection' : 'Server disconnected · reconnecting…'}
        </Text>
        {online ? (
          <Pressable
            onPress={() => void onReconnect?.()}
            hitSlop={8}
            style={({ pressed }: any) => [{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: isDark ? '#fbbf24' : '#d97706' }, pressed && { opacity: 0.65 }]}
          >
            <Text style={{ fontSize: 10, fontWeight: '700', color: isDark ? '#fbbf24' : '#d97706' }}>Reconnect</Text>
          </Pressable>
        ) : null}
      </View>
    ) : null}
    <View style={{ flex: 1, position: 'relative' }}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.chatMessages,
          searchOpen && { paddingTop: 18 },
          isDesktop && { maxWidth: 820, width: '100%', alignSelf: 'center', paddingHorizontal: 24 },
          Platform.OS === 'web' && textScale !== 1 ? ({ zoom: textScale } as any) : null,
        ]}
        onScroll={onChatScroll}
        scrollEventThrottle={60}
        onTouchStart={() => { isUserTouchingRef.current = true; }}
        onTouchEnd={() => { isUserTouchingRef.current = false; }}
        onScrollBeginDrag={() => { isUserTouchingRef.current = true; }}
        onScrollEndDrag={() => { isUserTouchingRef.current = false; }}
        onContentSizeChange={(_w: number, h: number) => {
          const grew = h > contentHeightRef.current;
          contentHeightRef.current = h;
          if (grew && stickToBottomRef.current) autoScrollToBottom(!(busy || isResponding));
        }}
        onLayout={() => { if (stickToBottomRef.current) autoScrollToBottom(false); }}
      >
        {searchOpen ? <View style={{ height: 8 }} /> : null}
        {status === 'testing' ? (
          <LoadingBlock label="Connecting to Hermes…" />
        ) : (loadingMessages && visibleMessages.length === 0) ? (
          <LoadingBlock label="Loading chat…" />
        ) : visibleMessages.length ? (
          renderMessages()
        ) : (
          <View style={styles.centerPane}>
            <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: colors.card2, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }}>
              <Ionicons name="chatbubble-ellipses-outline" size={24} color={colors.muted} />
            </View>
            <Text style={styles.sectionTitle}>How can Hermes help?</Text>
            <Text style={styles.mutedCenter}>Start typing below, or open sessions to resume an earlier thread.</Text>
          </View>
        )}
        {isBusyOrActive ? (
          <View style={{ marginVertical: 3 }}>
            <ActivitySummaryLine
              parts={currentTurnToolCalls}
              tokens={liveTurnTokens}
              model={pillModel}
              isLive={true}
            />
            {isThinking && !isResponding ? (
              <ThinkingProcessCard
                seconds={thinkingSeconds}
                label={turn.remote ? 'Running on another device…' : (liveActivity.active ? liveActivity.label : undefined)}
                reasoningText={streamingReasoning}
              />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      {showJumpToLatest ? (
        <Pressable
          onPress={() => { stickToBottomRef.current = true; setShowJumpToLatest(false); scrollToBottom(true); }}
          style={({ pressed, hovered }: any) => [
            styles.jumpLatestPill,
            webEnterAnim('floatPillEnter', 180),
            hovered && { borderColor: colors.primary2 },
            pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
          ]}
        >
          <Ionicons name="arrow-down" size={13} color={colors.primary} />
          <Text style={{ fontSize: 11.5, fontWeight: '600', color: colors.text }}>Latest</Text>
        </Pressable>
      ) : null}
    </View>
    <View style={isDesktop ? { width: '100%', maxWidth: 820, alignSelf: 'center', paddingHorizontal: 10 } : undefined}>
      {queuedAdmission ? (
      <View style={[
        webEnterAnim('floatPillEnter', 180),
        {
          flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginBottom: 6,
          paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12,
          backgroundColor: colors.modalBg, borderWidth: 1, borderColor: colors.warn,
        }
      ]}>
        <Ionicons name="time-outline" size={14} color={colors.warn} />
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 11.5, color: colors.text }}>
          Queued: {queuedAdmission.text.slice(0, 70)}
        </Text>
        <Pressable accessibilityLabel="Send queued message now" onPress={() => void steerQueuedNow()} style={({ pressed }: any) => [{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 7, backgroundColor: isDark && colors.primary.toLowerCase() === '#3b82f6' ? '#2563eb' : colors.primary }, pressed && { opacity: 0.75 }]}>
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.primaryInk }}>Send now</Text>
        </Pressable>
        <Pressable accessibilityLabel="Cancel queued message" onPress={() => void cancelQueuedNow()} style={({ pressed }: any) => [{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 7, borderWidth: 1, borderColor: colors.bad }, pressed && { opacity: 0.75 }]}>
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.bad }}>Cancel</Text>
        </Pressable>
      </View>
    ) : null}
    {slashMatches.length ? (
      <View style={[styles.slashPalette, webEnterAnim('floatPillEnter', 160)]}>
        {slashMatches.map((c, idx) => (
          <Pressable
            key={c.name}
            onPress={() => { setPrompt(''); void runSlash(c.name); }}
            style={({ pressed, hovered }: any) => [
              styles.slashRow,
              idx === 0 && { borderTopWidth: 0 },
              hovered && { backgroundColor: colors.card2 },
              pressed && { opacity: 0.75 },
            ]}
          >
            <Text style={styles.slashName}>{c.name}</Text>
            <Text style={styles.slashDesc} numberOfLines={1}>{c.description}</Text>
          </Pressable>
        ))}
      </View>
    ) : null}
    {attachments.length ? (
      <View style={styles.attachmentBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.attachmentScroll}>
          {attachments.map(att => (
            <View key={att.id} style={styles.attachmentChip}>
              <Ionicons name={att.type === 'image' ? 'image-outline' : 'document-text-outline'} size={15} color={colors.primary} />
              <Text style={styles.attachmentName} numberOfLines={1}>{att.name}</Text>
              <Text style={styles.attachmentSize}>({Math.round(att.size / 1024) || 1} KB)</Text>
              <Pressable accessibilityLabel={`Remove ${att.name}`} onPress={() => removeAttachment(att.id)} style={({ pressed }: any) => [styles.attachmentRemove, pressed && { opacity: 0.6 }]}>
                <Ionicons name="close" size={12} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </View>
    ) : null}

    {/* Approval Card (Inline Gatekeeper) */}
    {activeApproval ? (
      <View style={[
        webEnterAnim('floatPillEnter', 180),
        {
          zIndex: 10,
          marginHorizontal: 10,
          marginBottom: 8,
          padding: 13,
          borderRadius: 14,
          backgroundColor: colors.modalBg,
          borderWidth: 1.5,
          borderColor: colors.warn,
          opacity: respondingControl ? 0.6 : 1,
          shadowColor: '#000',
          shadowOpacity: 0.15,
          shadowRadius: 8,
          elevation: 4,
        }
      ]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
          <Ionicons name="shield-half-outline" size={18} color={colors.warn} />
          <Text style={{ fontSize: 12, fontWeight: '800', color: colors.warn, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            Approval Required
          </Text>
        </View>
        <Text style={{ fontSize: 13, color: colors.text, fontWeight: '600', marginBottom: 2 }}>
          {activeApproval.payload?.description || 'Hermes meminta izin eksekusi perintah:'}
        </Text>
        {activeApproval.payload?.command ? (
          <View style={{
            backgroundColor: isDark ? 'rgba(0,0,0,0.35)' : 'rgba(15,23,42,0.04)',
            padding: 9,
            borderRadius: 8,
            marginVertical: 6,
            borderLeftWidth: 3,
            borderLeftColor: colors.warn
          }}>
            <Text style={{ fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 11.5, color: colors.text }}>
              {activeApproval.payload.command}
            </Text>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
          <Pressable
            disabled={respondingControl}
            onPress={() => void handleApprovalRespond('once')}
            style={({ pressed }) => [{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              backgroundColor: colors.primary,
              paddingHorizontal: 13,
              paddingVertical: 8,
              borderRadius: 9
            }, (pressed || respondingControl) && { opacity: 0.68, transform: [{ scale: 0.97 }] }]}
          >
            {approvalChoicePending === 'once'
              ? <ActivityIndicator size="small" color={colors.primaryInk} />
              : <Ionicons name="checkmark" size={15} color={colors.primaryInk} />}
            <Text style={{ color: colors.primaryInk, fontSize: 12, fontWeight: '700' }}>
              {approvalChoicePending === 'once' ? 'Approving…' : 'Approve Once'}
            </Text>
          </Pressable>
          <Pressable
            disabled={respondingControl}
            onPress={() => void handleApprovalRespond('session')}
            style={({ pressed }) => [{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: colors.stroke
            }, (pressed || respondingControl) && { opacity: 0.68, transform: [{ scale: 0.97 }] }]}
          >
            {approvalChoicePending === 'session'
              ? <ActivityIndicator size="small" color={colors.text} />
              : <Ionicons name="infinite-outline" size={15} color={colors.text} />}
            <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
              {approvalChoicePending === 'session' ? 'Allowing…' : 'For Session'}
            </Text>
          </Pressable>
          <Pressable
            disabled={respondingControl}
            onPress={() => void handleApprovalRespond('deny')}
            style={({ pressed }) => [{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              backgroundColor: 'rgba(239, 68, 68, 0.14)',
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: colors.bad
            }, (pressed || respondingControl) && { opacity: 0.68, transform: [{ scale: 0.97 }] }]}
          >
            {approvalChoicePending === 'deny'
              ? <ActivityIndicator size="small" color={colors.bad} />
              : <Ionicons name="close" size={15} color={colors.bad} />}
            <Text style={{ color: colors.bad, fontSize: 12, fontWeight: '700' }}>
              {approvalChoicePending === 'deny' ? 'Denying…' : 'Deny'}
            </Text>
          </Pressable>
        </View>
      </View>
    ) : null}

    {/* Approval confirmation flash (optimistic, auto-hides ~3.2s) */}
    {approvalFlash && !activeApproval ? (
      <View style={[
        webEnterAnim('floatPillEnter', 160),
        {
          marginHorizontal: 10,
          marginBottom: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 10,
          backgroundColor: colors.modalBg,
          borderWidth: 1,
          borderColor: approvalFlash.choice === 'deny' ? colors.bad : colors.good,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }
      ]}>
        <Ionicons
          name={approvalFlash.choice === 'deny' ? 'close-circle' : 'checkmark-circle'}
          size={16}
          color={approvalFlash.choice === 'deny' ? colors.bad : colors.good}
        />
        <Text style={{ fontSize: 12, fontWeight: '700', color: approvalFlash.choice === 'deny' ? colors.bad : colors.good }}>
          {approvalFlash.choice === 'deny' ? 'Denied — command blocked' : 'Approved — executing'}
        </Text>
      </View>
    ) : null}

    {/* Clarify Modal (Interactive Choice/Questionnaire) */}
    {activeClarify ? (
      <View style={[
        webEnterAnim('floatPillEnter', 180),
        {
          zIndex: 10,
          marginHorizontal: 10,
          marginBottom: 8,
          padding: 13,
          borderRadius: 14,
          backgroundColor: colors.modalBg,
          borderWidth: 1.5,
          borderColor: colors.primary,
          shadowColor: '#000',
          shadowOpacity: 0.15,
          shadowRadius: 8,
          elevation: 4,
        }
      ]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
          <Ionicons name="help-circle-outline" size={18} color={colors.primary} />
          <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            Clarification Needed
          </Text>
        </View>
        <Text style={{ fontSize: 13.5, color: colors.text, fontWeight: '600', marginBottom: 8 }}>
          {activeClarify.payload?.question || 'Hermes needs your input:'}
        </Text>
        {Array.isArray(activeClarify.payload?.choices) && activeClarify.payload.choices.length > 0 ? (
          <View style={{ gap: 6, marginBottom: 8 }}>
            {activeClarify.payload.choices.map((choice: string, idx: number) => {
              const selected = clarifySelectedChoices.includes(choice);
              return (
                <Pressable
                  key={idx}
                  onPress={() => {
                    setClarifyAnswerText('');
                    if (activeClarify.payload?.multi_select) {
                      setClarifySelectedChoices(prev => selected ? prev.filter(c => c !== choice) : [...prev, choice]);
                    } else {
                      setClarifySelectedChoices([choice]);
                    }
                  }}
                  style={({ pressed }: any) => [{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    padding: 9,
                    borderRadius: 10,
                    backgroundColor: selected ? colors.card2 : (isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'),
                    borderWidth: 1,
                    borderColor: selected ? colors.primary : colors.stroke
                  }, pressed && { opacity: 0.78 }]}
                >
                  <Ionicons
                    name={selected ? (activeClarify.payload?.multi_select ? 'checkbox' : 'radio-button-on') : (activeClarify.payload?.multi_select ? 'square-outline' : 'radio-button-off')}
                    size={16}
                    color={selected ? colors.primary : colors.muted}
                  />
                  <Text style={{ fontSize: 12.5, color: colors.text, flex: 1 }}>{choice}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <TextInput
            value={clarifyAnswerText}
            onChangeText={(txt) => {
              setClarifyAnswerText(txt);
              if (txt && !activeClarify.payload?.multi_select) {
                setClarifySelectedChoices([]);
              }
            }}
            placeholder={activeClarify.payload?.choices?.length ? 'Atau ketik jawaban lain…' : 'Ketik jawaban klarifikasi…'}
            placeholderTextColor={colors.faint}
            style={{
              flex: 1,
              fontSize: 12.5,
              color: colors.text,
              backgroundColor: colors.inputBg,
              borderRadius: 9,
              paddingHorizontal: 11,
              paddingVertical: 7,
              borderWidth: 1,
              borderColor: colors.stroke
            }}
          />
          <Pressable
            disabled={respondingControl}
            onPress={() => void handleClarifySubmit('')}
            style={({ pressed }: any) => [{
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: colors.stroke,
              backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)',
              alignItems: 'center',
              justifyContent: 'center'
            }, pressed && { opacity: 0.7 }]}
          >
            <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>Skip</Text>
          </Pressable>
          <Pressable
            disabled={respondingControl}
            onPress={() => void handleClarifySubmit()}
            style={({ pressed }: any) => [{
              backgroundColor: colors.primary,
              paddingHorizontal: 13,
              paddingVertical: 8,
              borderRadius: 9,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5
            }, pressed && { opacity: 0.75, transform: [{ scale: 0.97 }] }]}
          >
            <Ionicons name="send" size={13} color={colors.primaryInk} />
            <Text style={{ color: colors.primaryInk, fontSize: 12, fontWeight: '700' }}>Submit</Text>
          </Pressable>
        </View>
      </View>
    ) : null}
    </View>

    <View nativeID="cockpit-composer-dock" style={styles.composerDock}>
      <View>
      <View style={styles.composerControlBar}>
        {/* Left: Model Selector */}
        {onModelPress ? (
          <Pressable
            disabled={!connected}
            accessibilityLabel={`Select AI model, ${shortModel}`}
            onPress={onModelPress}
            style={({ pressed, hovered }: any) => [
              styles.composerModelPill,
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Ionicons name="hardware-chip-outline" size={12} color={colors.muted} />
            <Text style={styles.composerModelPillText} numberOfLines={1}>{shortModel}</Text>
            <Ionicons name="chevron-down" size={11} color={colors.faint} />
          </Pressable>
        ) : null}

        {/* Right: Session Context Window & Stop */}
        <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {sessionContext ? <View style={styles.sessionMetricsBadge} accessibilityLabel="Session context window">
            <Text style={[styles.sessionMetricsText, TABULAR_NUMS_STYLE]}>
              {formatContextTokens(sessionContext.used)}
              <Text style={{ color: colors.faint }}> / </Text>
              {formatContextWindow(sessionContext.total || modelInfo?.effective_context_length || 1048576)}
              {sessionContext.used > 0 ? (
                <Text style={{ color: colors.faint, fontSize: 10 }}>{` · ${sessionContext.pct}%`}</Text>
              ) : null}
            </Text>
          </View> : null}

          {busy || isThinking ? (
            <Pressable
              onPress={async () => {
                try {
                  if (rpc && activeRuntimeSession) {
                    await rpc.interrupt(activeRuntimeSession);
                  }
                } catch {}
                setBusy(false);
                void syncMessages();
              }}
              style={({ pressed }: any) => [
                styles.composerStopBtn,
                pressed && { opacity: 0.7, transform: [{ scale: 0.95 }] },
              ]}
            >
              <Ionicons name="stop-circle" size={12} color={colors.bad} />
              <Text style={styles.composerStopText}>Stop</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <View style={styles.composer}>
        {Platform.OS === 'web' ? (
          <input
            ref={fileInputRef as any}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        ) : null}
        <Pressable
          onPress={pickFiles}
          disabled={busy || !connected}
          hitSlop={6}
          style={({ pressed, hovered }: any) => [
            styles.attachBtn,
            (!connected || busy) && { opacity: 0.45 },
            hovered && connected && !busy && styles.iconButtonHover,
            pressed && connected && !busy && { opacity: 0.65, transform: [{ scale: 0.94 }] },
          ]}
          accessibilityLabel="Attach file"
        >
          <Ionicons name="attach-outline" size={19} color={colors.text} />
        </Pressable>
        <TextInput
          nativeID="cockpit-composer-input"
          accessibilityLabel="Message Hermes"
          value={prompt}
          onChangeText={setPrompt}
          placeholder={width < 360 ? "Message…" : attachments.length ? "Add a message…" : "Message Hermes…"}
          placeholderTextColor={colors.faint}
          style={styles.composerInput}
          multiline
          numberOfLines={1}
          onKeyPress={Platform.OS === 'web' && isDesktop ? ((e: any) => {
            const ne = e?.nativeEvent || e;
            if (ne?.key === 'Enter' && !ne?.shiftKey && !e?.shiftKey && !ne?.isComposing) {
              e.preventDefault?.();
              if (connected && (prompt.trim() || attachments.length)) {
                void submit();
              }
            }
          }) : undefined}
        />
        <Pressable
          onPressIn={handleMicDown}
          onPressOut={handleMicUp}
          onPress={handleMicClick}
          disabled={busy || !connected}
          hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
          pressRetentionOffset={{ top: 150, bottom: 150, left: 150, right: 150 }}
          style={({ pressed, hovered }: any) => [
            styles.micBtn,
            isListening && styles.micBtnActive,
            (!connected || busy) && { opacity: 0.45 },
            hovered && connected && !busy && !isListening && styles.iconButtonHover,
            pressed && connected && !busy && !isListening && { opacity: 0.7 },
          ]}
          {...(Platform.OS === 'web' ? ({
            onContextMenu: (e: any) => e.preventDefault(),
            onPointerDown: handleMicDown,
            onPointerUp: handleMicUp,
            onPointerCancel: () => stopListening(),
          } as any) : {})}
          accessibilityLabel="Voice input"
        >
          <Ionicons
            name={isListening ? "mic" : "mic-outline"}
            size={18}
            color={isListening ? "#ef4444" : colors.text}
          />
        </Pressable>
        <Pressable
          onPress={() => void submit()}
          hitSlop={6}
          // Boleh kirim saat busy: gateway memasukkan pesan ke FIFO (status 'queued').
          disabled={submitting || loadingMessages || !connected || (!prompt.trim() && !attachments.length)}
          style={({ pressed }: any) => [
            styles.send,
            (submitting || loadingMessages || !connected || (!prompt.trim() && !attachments.length)) && { opacity: 0.42 },
            pressed && connected && (prompt.trim() || attachments.length) && { opacity: 0.82, transform: [{ scale: 0.93 }] },
          ]}
          accessibilityLabel="Send message"
        >
          {submitting ? <ActivityIndicator size="small" color={colors.primaryInk} /> : <Ionicons name="send" color={colors.primaryInk} size={15} />}
        </Pressable>
      </View>
    </View>
    </View>
    </Animated.View>
    <SmoothModal
      visible={drawerVisible}
      onRequestClose={() => closeDrawer()}
      variant="drawer"
      scrimStyle={[styles.drawerScrim, Platform.OS !== 'web' && { opacity: scrimOpacity }]}
      panelStyle={[styles.drawer, Platform.OS !== 'web' && { transform: [{ translateX: drawerTranslateX }] }]}
      panelNativeID="cockpit-drawer"
    >
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Sessions</Text>
          <Pressable
            accessibilityLabel="Close sessions"
            onPress={() => closeDrawer()}
            hitSlop={8}
            style={({ pressed, hovered }: any) => [
              styles.iconButton,
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
            ]}
          >
            <Ionicons name="close-outline" size={20} color={colors.text} />
          </Pressable>
        </View>
        {renderSessionBrowser(true)}
        <View style={styles.drawerNavFooter} nativeID="cockpit-drawer-nav">
          <View style={styles.desktopNavRow}>
            <SlidingThumb
              count={tabs.length}
              index={Math.max(0, tabs.findIndex(t => t.id === (activeTab === 'logs' || activeTab === 'pulse' || activeTab === 'settings' ? activeTab : 'chat')))}
              borderRadius={8}
            />
            {tabs.map(t => {
              const isActive = (activeTab === 'logs' || activeTab === 'pulse' || activeTab === 'settings' ? activeTab : 'chat') === t.id;
              return (
                <Pressable
                  key={t.id}
                  aria-pressed={isActive}
                  onPress={() => {
                    onSelectTab?.(t.id);
                    closeDrawer();
                  }}
                  style={({ pressed }: any) => [
                    styles.desktopNavBtn,
                    pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
                  ]}
                  accessibilityLabel={t.label}
                >
                  <Ionicons name={t.icon} size={15} color={isActive ? colors.primary : colors.muted} />
                  <Text style={[styles.desktopNavText, isActive && styles.desktopNavTextActive]} numberOfLines={1}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
    </SmoothModal>

    <SmoothModal
      visible={!!infoModal}
      onRequestClose={() => setInfoModal(null)}
      variant="dialog"
      scrimStyle={styles.drawerScrim}
      panelStyle={styles.renameModal}
    >
      <Text style={styles.sectionTitle}>{infoModalView?.title}</Text>
      <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ paddingBottom: 6 }}>
        <Text style={styles.text} selectable>{infoModalView?.body || ''}</Text>
      </ScrollView>
      <Button text="Close" secondary onPress={() => setInfoModal(null)} />
    </SmoothModal>

    <SmoothModal
      visible={!!deleteTarget}
      onRequestClose={() => { if (!deleting) setDeleteTarget(null); }}
      variant="dialog"
      scrimStyle={styles.drawerScrim}
      panelStyle={styles.renameModal}
    >
      <Text style={styles.sectionTitle}>Delete chat?</Text>
      {editError ? <Text role="alert" style={styles.error}>{editError}</Text> : null}
      <Text style={styles.muted} numberOfLines={4}>“{deleteTargetView?.title}” will be permanently deleted from Hermes. This cannot be undone.</Text>
      <View style={styles.row}>
        <Button text="Cancel" secondary disabled={deleting} onPress={() => setDeleteTarget(null)} />
        <Pressable
          disabled={deleting}
          onPress={() => void confirmDelete()}
          style={({ pressed }: any) => [styles.deleteDangerBtn, deleting && { opacity: 0.5 }, pressed && { opacity: 0.72, transform: [{ scale: 0.97 }] }]}
        >
          <Ionicons name="trash-outline" size={16} color={colors.bad} />
          <Text style={styles.deleteDangerText}>{deleting ? 'Deleting…' : 'Delete'}</Text>
        </Pressable>
      </View>
    </SmoothModal>

    <SmoothModal
      visible={!!renameTarget}
      onRequestClose={() => { if (!renaming) setRenameTarget(null); }}
      variant="dialog"
      scrimStyle={styles.drawerScrim}
      panelStyle={styles.renameModal}
    >
          <Text style={styles.sectionTitle}>Edit chat</Text>
          <Text style={styles.muted}>Rename this session or delete the conversation.</Text>
          <TextInput
            value={renameValue}
            onChangeText={setRenameValue}
            accessibilityLabel="Chat title"
            placeholder="Chat title"
            placeholderTextColor={colors.faint}
            style={styles.renameInput}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void submitRename()}
          />
          {editError ? <Text role="alert" style={styles.error}>{editError}</Text> : null}
          <View style={[styles.row, { alignItems: 'center' }]}>
            <Pressable
              disabled={renaming}
              accessibilityLabel="Delete chat"
              onPress={() => {
                if (renameTarget) {
                  setEditError('');
                  setDeleteTarget(renameTarget);
                  setRenameTarget(null);
                }
              }}
              style={({ pressed }: any) => [styles.deleteDangerBtn, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
            >
              <Ionicons name="trash-outline" size={16} color={colors.bad} />
              <Text style={styles.deleteDangerText}>Delete</Text>
            </Pressable>
            <View style={[styles.row, { marginLeft: 'auto' }]}>
              <Button text="Cancel" secondary disabled={renaming} onPress={() => setRenameTarget(null)} />
              <Button text={renaming ? 'Saving…' : 'Save'} disabled={renaming || !renameValue.trim()} onPress={() => void submitRename()} />
            </View>
          </View>
    </SmoothModal>
  </View>;
}

function formatThoughtDuration(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return 'a moment';
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins > 0 && secs > 0) return `${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m`;
  return `${secs}s`;
}

function formatMessageTime(at: number): string {
  if (!at || at <= 0) return '';
  const d = new Date(at);
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function ThinkingProcessCard({
  seconds,
  label,
  reasoningText,
}: {
  seconds: number;
  label?: string;
  reasoningText?: string;
}) {
  const { colors, styles } = useTheme();
  const [expanded, setExpanded] = useState(true);
  const streamScrollRef = useRef<any>(null);

  const enterAnim = useRef(new Animated.Value(Platform.OS === 'web' ? 1 : 0)).current;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [enterAnim]);

  const reasoningLines = useMemo(() => {
    return parseReasoningLines(reasoningText || '');
  }, [reasoningText]);

  // Plafon baris: teks reasoning bisa jadi 90+ baris, dan semuanya dirender ulang tiap
  // flush. Cuma 8 baris terakhir yang relevan (streaming), sisanya diringkas jadi counter.
  const MAX_VISIBLE_REASONING_LINES = 8;
  const visibleReasoningLines = reasoningLines.length > MAX_VISIBLE_REASONING_LINES
    ? reasoningLines.slice(-MAX_VISIBLE_REASONING_LINES)
    : reasoningLines;
  const hiddenReasoningCount = reasoningLines.length - visibleReasoningLines.length;

  useEffect(() => {
    if (expanded && reasoningLines.length && streamScrollRef.current) {
      streamScrollRef.current.scrollToEnd({ animated: true });
    }
  }, [reasoningLines.length, expanded]);

  if (!expanded) {
    return (
      <Pressable
        onPress={() => setExpanded(true)}
        style={({ pressed, hovered }: any) => [
          styles.thinkingPillCollapsed,
          hovered && { borderColor: colors.strokeStrong },
          pressed && { opacity: 0.72, transform: [{ scale: 0.98 }] },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Ionicons name="ellipse" size={6} color={colors.primary2} />
          <Text style={[styles.thinkingPillText, TABULAR_NUMS_STYLE]}>
            Thought for {formatThoughtDuration(seconds)}
            {reasoningLines.length ? ` · ${reasoningLines.length} steps` : ''}
          </Text>
        </View>
        <Ionicons name="chevron-down" size={13} color={colors.primary2} />
      </Pressable>
    );
  }

  return (
    <Animated.View style={[styles.thinkingCard, Platform.OS === 'web' ? webEnterAnim('searchBarEnter', 200) : { opacity: enterAnim }]}>
      <Pressable
        onPress={() => setExpanded(false)}
        style={({ pressed }: any) => [styles.thinkingHeaderRow, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.thinkingHeaderLeft}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.thinkingTitle}>Thinking</Text>
          <Text style={[styles.thinkingTimer, TABULAR_NUMS_STYLE]}>{formatThoughtDuration(seconds)}</Text>
        </View>
        <Ionicons name="chevron-up" size={14} color={colors.muted} />
      </Pressable>

      {label ? (
        <View style={styles.thinkingStepRow}>
          <View style={styles.thinkingDot} />
          <Text style={styles.thinkingStepText} numberOfLines={2}>{label}</Text>
        </View>
      ) : null}

      {reasoningLines.length ? (
        <ScrollView
          ref={streamScrollRef}
          style={styles.thinkingStreamBox}
          nestedScrollEnabled
          onContentSizeChange={() => {
            if (streamScrollRef.current) {
              streamScrollRef.current.scrollToEnd({ animated: false });
            }
          }}
        >
          {hiddenReasoningCount > 0 ? (
            <Text style={{ color: colors.muted, fontSize: 10, fontWeight: '600', marginBottom: 3 }}>
              …{hiddenReasoningCount} previous steps
            </Text>
          ) : null}
          {visibleReasoningLines.map((line, idx) => {
            const isLast = idx === visibleReasoningLines.length - 1;
            return (
              <View key={`rl-${idx}`} style={styles.thinkingLineRow}>
                <Text style={styles.thinkingLinePrefix}>›</Text>
                <Text style={styles.thinkingLineText}>
                  {line}
                  {isLast ? <Text style={{ color: colors.primary }}> ▍</Text> : null}
                </Text>
              </View>
            );
          })}
        </ScrollView>
      ) : null}
    </Animated.View>
  );
}

function BlinkingCursor({ color }: { color: string }) {
  const cursorAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(cursorAnim, { toValue: 0.15, duration: 420, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(cursorAnim, { toValue: 1, duration: 420, useNativeDriver: Platform.OS !== 'web' }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [cursorAnim]);

  return (
    <Animated.Text style={{ color, opacity: cursorAnim, fontWeight: '900', fontSize: 15 }}>
      {' '}▍
    </Animated.Text>
  );
}

// memo(): tanpa ini, tiap flush delta turn baru bikin ulang semua kartu lama.
// Teks reasoning-nya sendiri nggak berubah, jadi cukup di-skip.
const FinishedThinkingAccordion = memo(function FinishedThinkingAccordion({
  reasoning,
  duration,
}: {
  reasoning: string;
  duration?: number;
}) {
  const { colors, styles } = useTheme();
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => parseReasoningLines(reasoning), [reasoning]);
  // Plafon 40 baris saat dibuka: reasoning panjang bisa jadi 100+ baris, dan semuanya
  // dibuat sekaligus di dalam satu ScrollView. Sisanya diringkas jadi counter.
  const MAX_OPEN_LINES = 40;
  const shown = lines.length > MAX_OPEN_LINES ? lines.slice(-MAX_OPEN_LINES) : lines;
  const hidden = lines.length - shown.length;

  if (!reasoning || !reasoning.trim()) return null;

  const durationStr = duration && duration > 0 ? `Thought for ${formatThoughtDuration(duration)}` : 'Thought process';

  return (
    <View style={{ marginVertical: 2 }}>
      <Pressable
        onPress={() => setOpen(prev => !prev)}
        style={({ pressed, hovered }: any) => [
          styles.thinkingPillCollapsed,
          hovered && { borderColor: colors.strokeStrong },
          pressed && { opacity: 0.72, transform: [{ scale: 0.98 }] },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Ionicons name="ellipse" size={6} color={colors.primary2} />
          <Text style={[styles.thinkingPillText, TABULAR_NUMS_STYLE]}>
            {durationStr} · {lines.length} steps
          </Text>
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={13} color={colors.primary2} />
      </Pressable>
      {open ? (
        <View style={[styles.thinkingCard, webEnterAnim('searchBarEnter', 160), { marginTop: 4, width: '100%', maxWidth: '100%' }]}>
          <ScrollView nestedScrollEnabled style={styles.thinkingStreamBox} contentContainerStyle={{ gap: 4 }}>
            {hidden > 0 ? (
              <Text style={{ color: colors.muted, fontSize: 10, fontWeight: '600', marginBottom: 2 }}>
                …{hidden} previous steps
              </Text>
            ) : null}
            {shown.map((l, idx) => (
              <View key={`r-${idx}`} style={styles.thinkingLineRow}>
                <Text style={styles.thinkingLinePrefix}>›</Text>
                <Text style={styles.thinkingLineText}>{l}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
});

// memo(): dengan prop yang stabil (lihat handleMessageLayout + NO_TOOL_PARTS), bubble lama
// di-skip total tiap flush delta turn baru — cuma bubble yang lagi streaming yang render.
const MessageBubble = memo(function MessageBubble({
  message,
  isStreaming = false,
  defaultModel,
  extraToolParts = [],
  isCurrentMatch = false,
  isAnyMatch = false,
  onLayoutY,
  duration,
  onRetry,
}: {
  message: Message;
  isStreaming?: boolean;
  defaultModel?: string;
  extraToolParts?: NonTextPart[];
  isCurrentMatch?: boolean;
  isAnyMatch?: boolean;
  onLayoutY?: (id: string, y: number) => void;
  duration?: number;
  onRetry?: () => void;
}) {
  const { colors, styles, isDark } = useTheme();
  const [copiedMsg, setCopiedMsg] = useState(false);
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';
  const isReview = isSystem && (message.text.includes('Self-improvement') || message.text.includes('💾'));
  const parts = message.parts?.length ? message.parts : parseMessageParts(message.text, message.role);
  const textParts = parts.filter(p => p.kind === 'text') as Extract<MessagePart, { kind: 'text' }>[];
  const toolParts = parts.filter(p => p.kind !== 'text') as NonTextPart[];
  const allToolParts = [...extraToolParts, ...toolParts];
  const copyableText = textParts.map(p => p.text).join('\n\n').trim();

  const handleCopyMessage = async () => {
    if (!copyableText) return;
    try {
      await Clipboard.setStringAsync(copyableText);
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 1800);
    } catch {}
  };

  const enterAnim = useRef(new Animated.Value(Platform.OS === 'web' ? 1 : 0)).current;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [enterAnim]);

  const actionModel = message.model || defaultModel;
  const actionTokens = message.tokenCount || estimateActionTokens(allToolParts, message.text);

  if (!textParts.length && allToolParts.length) {
    return (
      <View
        nativeID={`msg-${message.id}`}
        onLayout={(e) => onLayoutY?.(message.id, e.nativeEvent.layout.y)}
      >
        <ActivitySummaryLine parts={allToolParts} tokens={actionTokens} estimated={!message.tokenCount} model={actionModel} duration={duration} />
      </View>
    );
  }
  return (
    <Animated.View
      nativeID={`msg-${message.id}`}
      onLayout={(e) => onLayoutY?.(message.id, e.nativeEvent.layout.y)}
      style={[
        styles.messageWrap,
        isUser && styles.messageWrapUser,
        isCurrentMatch && styles.messageHighlightActive,
        isAnyMatch && !isCurrentMatch && styles.messageHighlight,
        Platform.OS === 'web'
          ? webEnterAnim('chatBubbleEnter', 220)
          : {
              opacity: enterAnim,
              transform: [{
                translateY: enterAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [6, 0],
                })
              }]
            }
      ]}
    >
      <View style={[
        styles.bubble,
        isUser ? styles.userBubble : styles.assistantBubble,
        isSystem && {
          backgroundColor: isDark ? 'rgba(30, 41, 59, 0.75)' : 'rgba(241, 245, 249, 0.95)',
          borderColor: isDark ? 'rgba(56, 189, 248, 0.35)' : 'rgba(14, 165, 233, 0.35)',
          borderWidth: 1,
        }
      ]}>
        {!isUser ? (
          <View style={styles.bubbleRoleRow}>
            <Text style={[styles.bubbleRole, isSystem && { color: colors.primary2 }]}>
              {isReview ? '💾 SELF-IMPROVEMENT REVIEW' : (isSystem ? 'SYSTEM NOTICE' : 'HERMES AGENT')}
            </Text>
            {copyableText && !isStreaming ? (
              <Pressable
                onPress={() => void handleCopyMessage()}
                hitSlop={8}
                style={({ pressed, hovered }: any) => [
                  { padding: 3, borderRadius: 6, opacity: copiedMsg ? 1 : (hovered ? 0.9 : 0.45) },
                  pressed && { opacity: 0.75, transform: [{ scale: 0.92 }] },
                ]}
                accessibilityLabel="Copy message"
              >
                <Ionicons
                  name={copiedMsg ? 'checkmark-outline' : 'copy-outline'}
                  size={13}
                  color={copiedMsg ? colors.good : colors.muted}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {!isUser && message.reasoning ? (
          <FinishedThinkingAccordion reasoning={message.reasoning} duration={duration} />
        ) : null}
        {textParts.map((p, i) => (
          isUser ? (
            <Text key={`t-${i}`} style={[styles.text, styles.userBubbleText]}>{p.text}</Text>
          ) : (
            <View key={`t-${i}`}>
              <MarkdownView content={p.text} colors={colors} isDark={isDark} />
              {isStreaming && i === textParts.length - 1 ? (
                <BlinkingCursor color={colors.primary} />
              ) : null}
            </View>
          )
        ))}
        {!textParts.length && !allToolParts.length ? <Text style={styles.muted}>Nothing to display.</Text> : null}

        {message.retry ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <Ionicons name="alert-circle" size={13} color={colors.bad} />
            <Text style={{ fontSize: 10.5, fontWeight: '600', color: colors.bad, flex: 1 }}>Failed to send</Text>
            {onRetry ? (
              <Pressable
                onPress={onRetry}
                hitSlop={6}
                style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: colors.bad }}
              >
                <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.bad }}>Retry</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* WhatsApp-style bottom-right timestamp */}
        {message.at ? (
          <View style={{ alignSelf: 'flex-end', marginTop: 1, marginBottom: -1, marginRight: -2 }}>
            <Text style={{
              fontSize: 9.2,
              fontWeight: '500',
              color: isUser
                ? (isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.45)')
                : (isDark ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.4)'),
              letterSpacing: 0.2
            }}>
              {formatMessageTime(message.at)}
            </Text>
          </View>
        ) : null}
      </View>

      {/* FINAL tools - tokens - model displayed right underneath HERMES AGENT response window */}
      {!isUser && !isSystem ? (
        <View style={{ marginTop: 2, paddingHorizontal: 4 }}>
          <ActivitySummaryLine
            parts={allToolParts}
            tokens={actionTokens}
            estimated={!message.tokenCount}
            model={actionModel}
            duration={duration}
          />
        </View>
      ) : null}
    </Animated.View>
  );
});

function formatActionTokens(num: number): string {
  if (!num || num <= 0) return '0 Tk';
  if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M Tk`;
  if (num >= 1000) return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1).replace(/\.0$/, '')}k Tk`;
  return `${num} Tk`;
}

function formatContextTokens(num: number): string {
  if (!num || num <= 0) return '0';
  if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return `${num}`;
}

function formatContextWindow(num: number): string {
  if (!num || num <= 0) return '1M';
  if (num >= 1048576) {
    const mb = num / 1048576;
    return mb % 1 === 0 ? `${mb}M` : `${mb.toFixed(1)}M`;
  }
  if (num >= 1000000) {
    const mb = num / 1000000;
    return mb % 1 === 0 ? `${mb}M` : `${mb.toFixed(1)}M`;
  }
  if (num >= 1000) return `${Math.round(num / 1000)}k`;
  return `${num}`;
}

function formatActionModel(rawModel?: string): string {
  if (!rawModel) return 'Model';
  let m = rawModel.split('/').pop() || rawModel;
  m = m.replace(/-(?:high|medium|low)$/i, '');
  if (/^deepseek/i.test(m)) {
    m = m.replace(/^deepseek-?/i, 'DeepSeek ').replace(/-/g, ' ');
  } else if (/^gemini/i.test(m)) {
    m = m.replace(/^gemini-?/i, 'Gemini ').replace(/-/g, ' ');
  } else if (/^claude/i.test(m)) {
    m = m.replace(/^claude-?/i, 'Claude ').replace(/-/g, ' ');
  } else if (/^gpt/i.test(m)) {
    m = m.toUpperCase();
  } else {
    m = m.replace(/-/g, ' ');
  }
  return m.replace(/\b([a-z])/g, (_, c) => c.toUpperCase()).trim();
}

function estimateActionTokens(parts: NonTextPart[] = [], text = '', rawTokenCount = 0): number {
  if (rawTokenCount > 0) return rawTokenCount;
  let charCount = text.length;
  for (const p of parts) {
    charCount += (p.name?.length || 0) + (p.summary?.length || 0) + (p.detail?.length || 0);
  }
  const toolOverhead = parts.length * 1150;
  return Math.max(1, Math.round(charCount / 3.6) + toolOverhead);
}

function ActivitySummaryLine({
  parts,
  tokens,
  estimated = false,
  model,
  isLive = false,
  duration,
}: {
  parts: NonTextPart[];
  tokens: number;
  estimated?: boolean;
  model?: string;
  isLive?: boolean;
  duration?: number;
}) {
  const { colors, styles, isDark } = useTheme();
  const toolCount = parts.filter(p => p.kind === 'tool' || p.kind === 'skill').length;
  const toolText = toolCount > 0 ? `${toolCount} Tool${toolCount === 1 ? '' : 's'}` : '';
  const tokenText = (estimated || isLive ? '~' : '') + formatActionTokens(tokens);
  const modelText = formatActionModel(model);
  const durationText = duration && duration > 0 ? `Thought For ${formatThoughtDuration(duration)}` : '';

  const summaryItems = [
    durationText,
    toolText,
    tokenText,
    modelText,
  ].filter(Boolean);

  const mainSummary = summaryItems.join(' · ');

  return (
    <View style={styles.actionSummaryRow}>
      {isLive ? <View style={styles.actionLiveDot} /> : null}
      <Text style={[styles.activityLine, isLive && { color: isDark ? colors.primary2 : colors.primary }]} numberOfLines={1}>
        {mainSummary}
      </Text>
    </View>
  );
}

function ToolCallCard({ part }: { part: NonTextPart }) {
  const { colors, styles } = useTheme();
  const isSkill = part.kind === 'skill';
  const color = part.status === 'error' ? colors.bad : isSkill ? colors.primary2 : colors.primary;
  const icon: keyof typeof Ionicons.glyphMap = isSkill ? 'library-outline' : part.status === 'error' ? 'warning-outline' : 'terminal-outline';
  return <View style={[styles.toolCard, isSkill && styles.skillCard, part.status === 'error' && styles.toolCardError]}>
    <View style={styles.toolGlyph}>{part.status === 'running' ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={icon} size={17} color={color} />}</View>
    <View style={{ flex: 1 }}>
      <Text style={styles.toolTitle}>{isSkill ? 'Skill' : 'Tool'} · {toolTitle(part.name)}</Text>
      <Text style={styles.toolSub} numberOfLines={2}>{part.status === 'running' ? 'Running…' : part.status === 'error' ? 'Perlu perhatian' : 'Completed'}{part.summary ? ` · ${part.summary}` : ''}</Text>
      {part.detail ? <Text style={styles.toolDetail}>{part.detail}</Text> : null}
    </View>
  </View>;
}


function SubScreenBackBar({ onBack, label = 'Back to Settings' }: { onBack?: () => void; label?: string }) {
  const { colors, styles } = useTheme();
  if (!onBack) return null;
  return (
    <Pressable
      onPress={onBack}
      style={({ pressed, hovered }: any) => [
        {
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 11,
          paddingVertical: 6,
          borderRadius: 999,
          backgroundColor: colors.pillBg,
          borderWidth: 1,
          borderColor: colors.stroke,
          marginBottom: 2,
        },
        hovered && styles.iconButtonHover,
        pressed && { opacity: 0.72, transform: [{ scale: 0.97 }] },
      ]}
    >
      <Ionicons name="arrow-back" size={15} color={colors.primary} />
      <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>{label}</Text>
    </Pressable>
  );
}

function PulseScreen({ rest, onOpenChat, onBack }: {
  rest: HermesRestClient | null;
  onOpenChat: (id: string) => void;
  onBack?: () => void;
}) {
  const { colors, styles } = useTheme();
  const [delivered, setDelivered] = useState<PulseItem[]>([]);
  const [selected, setSelected] = useState<PulseItem | null>(null);
  const selectedView = useModalSnapshot(selected);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  // Tab ini murni RIWAYAT: approval/clarify sudah tampil inline di chat, jadi
  // daftar "Perhatian"/"Running" di sini cuma menduplikasi dan bikin bingung.
  const loadPulse = async (reset = false) => {
    if (!rest) return;
    const nextOffset = reset ? 0 : offset;
    if (!reset && (!hasMore || loading || loadingMore)) return;
    reset ? setLoading(true) : setLoadingMore(true);
    try {
      const data = await rest.sessions(PULSE_SESSION_PAGE_SIZE, nextOffset, 'include', 'source=cron');
      const sessions = Array.isArray(data) ? data : data.sessions || [];
      const total = Array.isArray(data) ? undefined : data.total;

      const results = await Promise.allSettled(
        sessions.map(async (s: any) => {
          if (!isUserFacingSession(s)) return null;
          const sid = sessionId(s);
          const raw = await rest.sessionMessages(sid, 5);
          const messages = normalizeMessages(raw).filter(isUserFacingBriefMessage).sort((a, b) => b.at - a.at);
          const latest = messages[0];
          if (!latest) return null;
          return {
            id: `brief-${sid}-${latest.id}`,
            status: 'delivered' as const,
            title: briefTitle(latest.text, titleOf(s)),
            meta: `Delivered ${formatArtifactTime(latest.at || sessionTime(s))} · Automation`,
            summary: briefPreview(latest.text),
            at: latest.at || sessionTime(s),
            sourceId: sid,
            text: latest.text
          };
        })
      );

      const out: PulseItem[] = [];
      for (const res of results) {
        if (res.status === 'fulfilled' && res.value) {
          out.push(res.value);
        }
      }

      setDelivered(prev => {
        const byId = new Map<string, PulseItem>();
        for (const item of (reset && !prev.length ? out : [...prev, ...out])) byId.set(item.id, item);
        const sorted = Array.from(byId.values()).sort((a, b) => b.at - a.at);
        return sorted;
      });
      const advanced = nextOffset + sessions.length;
      setOffset(advanced);
      setHasMore(sessions.length === PULSE_SESSION_PAGE_SIZE && (typeof total !== 'number' || advanced < total));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };
  useEffect(() => { loadPulse(true).catch(e => setErr(e.message)); }, [rest]);
  const openChat = (item: PulseItem) => {
    if (!item.sourceId) return;
    setSelected(null);
    onOpenChat(item.sourceId);
  };
  const shown = delivered;
  const renderActions = (item: PulseItem) => (
    <>
      <Button text="Read" icon="reader-outline" secondary onPress={() => setSelected(item)} />
      <Button text="Open chat" icon="chatbubble-outline" secondary onPress={() => openChat(item)} />
    </>
  );
  const renderItem = (item: PulseItem) => <Card key={item.id}>
    <View style={styles.rowBetween}><Text style={styles.eyebrow}>{item.status}</Text><Text style={styles.listSub}>{formatArtifactTime(item.at)}</Text></View>
    <Text style={styles.listTitle} numberOfLines={2}>{item.title}</Text>
    <Text style={styles.listSub} numberOfLines={1}>{item.meta}</Text>
    <Text style={styles.muted} numberOfLines={4}>{item.summary}</Text>
    <View style={styles.row}>{renderActions(item)}</View>
  </Card>;
  return <>
    <ScrollView contentContainerStyle={styles.screen} onScroll={(event) => { if (isNearScrollEnd(event)) loadPulse(false).catch(e => setErr(e.message)); }} scrollEventThrottle={240}>
      <SubScreenBackBar onBack={onBack} />
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Activity history</Text>
          {delivered.length ? <Text style={styles.listSub}>{delivered.length}</Text> : null}
        </View>
        <Text style={styles.muted}>Completed runs and automation briefs.</Text>
        {err ? <Text style={styles.error}>{err}</Text> : null}
      </Card>
      {loading && !shown.length
        ? <LoadingBlock label="Loading history…" />
        : shown.length
          ? shown.map(renderItem)
          : <Empty title="No activity yet" body="Completed briefs and scheduled runs will appear here." />}
      {loadingMore ? <LoadingBlock label="Loading more…" /> : hasMore && shown.length ? <Text style={styles.mutedCenter}>Scroll to load more</Text> : null}
    </ScrollView>
    <SmoothModal
      visible={!!selected}
      onRequestClose={() => setSelected(null)}
      variant="dialog"
      scrimStyle={styles.drawerScrim}
      panelStyle={styles.briefModal}
    >
      <View style={styles.rowBetween}>
        <Text style={[styles.sectionTitle, { flex: 1 }]} numberOfLines={2}>{selectedView?.title}</Text>
        <Pressable
          accessibilityLabel="Close brief"
          onPress={() => setSelected(null)}
          style={({ pressed, hovered }: any) => [
            styles.iconButton,
            hovered && styles.iconButtonHover,
            pressed && { opacity: 0.65, transform: [{ scale: 0.94 }] },
          ]}
        >
          <Ionicons name="close-outline" size={20} color={colors.text} />
        </Pressable>
      </View>
      <Text style={styles.listSub}>{selectedView?.meta}</Text>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
        <Text style={styles.text} selectable>{selectedView?.text}</Text>
      </ScrollView>
      {selectedView?.sourceId ? <Button text="Continue in chat" icon="chatbubble-outline" onPress={() => openChat(selectedView)} /> : null}
    </SmoothModal>
  </>;
}


function ArtifactsScreen({ rest, onBack }: { rest: HermesRestClient | null; onBack?: () => void }) {
  const { colors, styles } = useTheme();
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [artifactOffset, setArtifactOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const seenRef = useRef(new Set<string>());
  const loadPage = async (reset = false) => {
    if (!rest) return;
    const offset = reset ? 0 : artifactOffset;
    if (!reset && (!hasMore || loading || loadingMore)) return;
    reset ? setLoading(true) : setLoadingMore(true);
    try {
      if (reset) {
        seenRef.current = new Set<string>();
        setItems([]);
      }
      const data = await rest.sessions(12, offset, 'include');
      const sessions = Array.isArray(data) ? data : data.sessions || [];
      const total = Array.isArray(data) ? undefined : data.total;
      const out: ArtifactItem[] = [];

      const batch = sessions.filter(isUserFacingSession);
      const results = await Promise.allSettled(
        batch.map(async (s: any) => {
          const sid = sessionId(s);
          const m = await rest.sessionMessages(sid, 35);
          const messages = (m?.messages || m || []).slice().reverse();
          const list: ArtifactItem[] = [];
          for (const msg of messages) {
            for (const item of extractArtifactItems(msg, titleOf(s), sessionTime(s), isCronSession(s))) {
              list.push(item);
            }
          }
          return list;
        })
      );

      for (const res of results) {
        if (res.status === 'fulfilled') {
          for (const item of res.value) {
            const key = `${item.kind}:${item.value}`;
            if (seenRef.current.has(key)) continue;
            seenRef.current.add(key);
            out.push(item);
          }
        }
      }

      setItems(prev => {
        const merged = (reset && !prev.length) ? out : [...prev, ...out];
        const byKey = new Map<string, ArtifactItem>();
        for (const item of merged) {
          const key = `${item.kind}:${item.value}`;
          if (!byKey.has(key)) byKey.set(key, item);
        }
        const sorted = Array.from(byKey.values()).sort((a, b) => b.at - a.at);
        return sorted;
      });
      const nextOffset = offset + sessions.length;
      setArtifactOffset(nextOffset);
      setHasMore(sessions.length === 12 && (typeof total !== 'number' || nextOffset < total));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };
  useEffect(()=>{ loadPage(true).catch(e=>setErr(e.message)); }, [rest]);
  return (
    <ScrollView contentContainerStyle={styles.screen} onScroll={(event) => { if (isNearScrollEnd(event)) loadPage(false).catch(e=>setErr(e.message)); }} scrollEventThrottle={240}>
      <SubScreenBackBar onBack={onBack} />
      <Card>
        <Text style={styles.sectionTitle}>Artifacts & Media</Text>
        <Text style={styles.muted}>Files, links, images, and documents produced during the session.</Text>
        {err ? <Text style={styles.error}>{err}</Text> : null}
      </Card>
      {loading && !items.length ? (
        <LoadingBlock label="Loading artifacts…" />
      ) : items.length ? (
        items.map((it, i) => <ArtifactCard key={`${it.kind}-${it.value}-${i}`} item={it} />)
      ) : (
        <Empty title="No artifacts found" body="Shared files, links, images, and MEDIA attachments will appear here." />
      )}
      {loadingMore ? <LoadingBlock label="Loading more…" /> : hasMore && items.length ? <Text style={styles.mutedCenter}>Scroll to latest</Text> : null}
    </ScrollView>
  );
}

const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const URL_RE = /https?:\/\/[^\s<>"')\]\*]+/g;
const PATH_RE = /(^|[\s("'`])((?:MEDIA:)?(?:\/|~\/|\.\.?\/)[^\s"'`<>]+(?:\.[a-z0-9]{1,8})?)/gi;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp)(?:\?.*)?$/i;
const FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|pdf|txt|json|md|csv|zip|tar|gz|mp3|wav|mp4|mov)(?:\?.*)?$/i;

function normalizeArtifactValue(value: string): string {
  return value
    .trim()
    .replace(/\\n/g, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/[\]}>]+$/g, '')
    .replace(/[\\),.;]+$/g, '')
    .replace(/^\*+|\*+$/g, '')
    .trim();
}
function looksLikePathOrUrl(value: string): boolean { return /^(?:https?:\/\/|file:\/\/|data:image\/|MEDIA:|\/|\.\.?\/|~\/)/i.test(value); }
function looksLikeArtifact(value: string): boolean { return /^(?:https?:\/\/|data:image\/)/i.test(value) || (looksLikePathOrUrl(value) && FILE_EXT_RE.test(value.replace(/^MEDIA:/, ''))); }
function artifactKind(value: string): ArtifactKind { return IMAGE_EXT_RE.test(value.replace(/^MEDIA:/, '')) || value.startsWith('data:image/') ? 'image' : /^(?:https?:\/\/)/i.test(value) ? 'link' : 'file'; }
function artifactHref(value: string): string {
  const clean = value.replace(/^MEDIA:/, '');
  if (/^(?:https?:\/\/|file:\/\/|data:)/i.test(clean)) return clean;
  if (clean.startsWith('/')) return `file://${encodeURI(clean)}`;
  return clean;
}
function artifactLabel(value: string): string {
  const clean = value.replace(/^MEDIA:/, '');
  try { const url = new URL(clean); return url.pathname.split('/').filter(Boolean).pop() || clean; }
  catch { return clean.split(/[\\/]/).filter(Boolean).pop() || clean; }
}
function canOpenArtifact(value: string): boolean { return /^(?:https?:\/\/|data:image\/)/i.test(value.replace(/^MEDIA:/, '')); }

function extractArtifactItems(raw: any, session: string, sessionFallback = 0, allowHermesProduced = false): ArtifactItem[] {
  const role = safeText(raw?.role).toLowerCase();
  const isUserGiven = role === 'user';
  const isHermesProduced = allowHermesProduced && role === 'assistant';
  if (!isUserGiven && !isHermesProduced) return [];
  const msg = messageFromRaw(raw, 0);
  if (!isVisibleMessage(msg)) return [];
  const text = msg.text || safeText(raw?.content ?? raw?.text ?? raw?.message ?? '');
  if (!text || isInternalContextBlob(text)) return [];
  const at = messageTime(raw, sessionFallback);
  const origin: ArtifactOrigin = isHermesProduced ? 'produced' : 'given';
  const items: ArtifactItem[] = [];
  const add = (value: string) => {
    const clean = normalizeArtifactValue(value);
    if (!clean || !looksLikeArtifact(clean) || isInternalContextBlob(clean)) return;
    items.push({ session, kind: artifactKind(clean), label: artifactLabel(clean), value: clean, href: artifactHref(clean), canOpen: canOpenArtifact(clean), at, origin });
  };
  for (const match of text.matchAll(MARKDOWN_IMAGE_RE)) add(match[2] || '');
  for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
    const start = match.index ?? 0;
    if (start > 0 && text[start - 1] === '!') continue;
    add(match[2] || '');
  }
  for (const match of text.matchAll(URL_RE)) add(match[0] || '');
  for (const match of text.matchAll(/MEDIA:([^\s)]+)/g)) add(`MEDIA:${match[1]}`);
  for (const match of text.matchAll(PATH_RE)) add(match[2] || '');
  const directUrl = safeText(raw?.url || raw?.href || raw?.link);
  const directPath = safeText(raw?.path || raw?.file_path || raw?.filename);
  if (directUrl) add(directUrl);
  if (directPath) add(directPath);
  return items;
}

function ArtifactCard({ item }: { item: ArtifactItem }) {
  const { colors, styles } = useTheme();
  const [copied, setCopied] = useState(false);
  const icon: keyof typeof Ionicons.glyphMap = item.kind === 'image' ? 'image-outline' : item.kind === 'link' ? 'link-outline' : 'document-attach-outline';
  const [copyError, setCopyError] = useState(false);
  const copy = async () => {
    try {
      await Clipboard.setStringAsync(item.value);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
    setTimeout(() => { setCopied(false); setCopyError(false); }, 2000);
  };
  const open = () => Linking.openURL(item.href).catch(copy);
  return (
    <Card>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>{item.kind}</Text>
          <Text style={styles.listTitle} numberOfLines={1}>{item.label}</Text>
          <Text style={styles.listSub} numberOfLines={1}>{item.session}</Text>
          <Text style={styles.listSub}>{item.origin === 'produced' ? 'Produced' : 'Given'} {formatArtifactTime(item.at)}</Text>
        </View>
        <Ionicons name={icon} size={22} color={colors.primary2} />
      </View>
      <Text style={styles.muted} numberOfLines={2}>{item.value}</Text>
      <View style={styles.row}>
        {item.canOpen && item.href.startsWith('http') ? (
          <Button text="Open Link" icon="open-outline" secondary onPress={open} />
        ) : null}
        <Button
          text={copyError ? 'Copy failed' : copied ? 'Copied' : item.href.startsWith('http') ? 'Copy link' : 'Copy path'}
          icon={copied ? 'checkmark-outline' : 'copy-outline'}
          secondary
          onPress={copy}
        />
      </View>
    </Card>
  );
}

function LogsScreen({ rest }: any) {
  const { colors, styles, isDark } = useTheme();
  const [lines, setLines] = useState<string[]>([]);
  const [file, setFile] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [live, setLive] = useState(true);

  const load = async (silent = false) => {
    if (!rest) return;
    if (!silent) setLoading(true);
    if (!silent) setNotice('');
    try {
      const data = await rest.logs(250);
      const raw = Array.isArray(data?.lines) ? data.lines : Array.isArray(data) ? data : [];
      setErr('');
      setLines(raw.map((line: any) => safeText(line).trimEnd()).reverse());
      setFile(safeText(data?.file));
    } catch (e: any) {
      setErr(e.message || 'Could not load logs.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load().catch(() => undefined);
    if (!live || !rest) return;
    const timer = setInterval(() => {
      load(true).catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [rest, live]);

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(lines.join('\n'));
      setNotice('Log copied to clipboard.');
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={styles.sectionTitle}>Agent log</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: live ? colors.good : colors.faint }} />
              <Text style={{ fontSize: 11, fontWeight: '500', color: colors.muted }}>{live ? 'Live' : 'Paused'}</Text>
            </View>
          </View>

          <Pressable
            role="switch"
            aria-checked={live}
            accessibilityLabel="Live log updates"
            onPress={() => setLive(prev => !prev)}
            style={({ pressed }: any) => [{ flexDirection: 'row', alignItems: 'center', gap: 8 }, pressed && { opacity: 0.75 }]}
          >
            <Text style={{ fontSize: 12, fontWeight: '500', color: colors.muted }}>Tail</Text>
            <View style={[styles.toggle, live && styles.toggleOn]}>
              <View style={[styles.knob, live && styles.knobOn]} />
            </View>
          </Pressable>
        </View>

        <View style={[styles.rowBetween, { flexWrap: 'wrap' }]}>
          <View style={styles.row}>
            <Button text="Refresh" secondary icon="refresh-outline" onPress={() => void load()} />
            <Button text="Copy" disabled={!lines.length} secondary icon="copy-outline" onPress={() => void copy()} />
          </View>
          <Text style={[styles.listSub, TABULAR_NUMS_STYLE]}>{lines.length} {lines.length === 1 ? 'line' : 'lines'}</Text>
        </View>

        {notice ? <Text style={styles.success}>{notice}</Text> : null}
        {err ? <Text style={styles.error}>{err}</Text> : null}
      </Card>

      {loading && !lines.length ? (
        <LoadingBlock label="Loading logs…" />
      ) : (
        <Card>
          <Text style={styles.logText} selectable>{lines.join('\n') || 'No logs yet.'}</Text>
        </Card>
      )}
    </ScrollView>
  );
}

function SkillsScreen({ rest, onBack }: { rest: HermesRestClient | null; onBack?: () => void }) {
  const { styles } = useTheme();
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [tools, setTools] = useState<ToolsetInfo[]>([]);
  const [query, setQuery] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const load = async () => {
    if (!rest) return;
    setLoading(true);
    setErr('');
    try {
      const [s, t] = await Promise.all([rest.skills(), rest.toolsets()]);
      setSkills(Array.isArray(s) ? s : []);
      setTools(Array.isArray(t) ? t : []);
    } catch (e: any) {
      setErr(e.message || 'Could not load skills and toolsets.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, [rest]);

  const toggle = async (item: SkillInfo | ToolsetInfo, kind: 'skill' | 'toolset') => {
    if (!rest || loading) return;
    setLoading(true);
    try {
      if (kind === 'skill') await rest.toggleSkill(item.name, !item.enabled);
      else await rest.toggleToolset(item.name, !item.enabled);
      await load();
    } catch (e: any) {
      setErr(e.message || 'Could not update ' + item.name + '.');
      setLoading(false);
    }
  };
  const q = query.trim().toLowerCase();
  const matches = (item: SkillInfo | ToolsetInfo) =>
    [item.name, item.description, item.category, item.label].some(v => safeText(v).toLowerCase().includes(q));
  const filteredSkills = skills.filter(matches);
  const filteredTools = tools.filter(matches);
  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <SubScreenBackBar onBack={onBack} />
      <Card>
        <Text style={styles.sectionTitle}>Skills + tools</Text>
        <Input accessibilityLabel="Search skills and toolsets" value={query} onChangeText={setQuery} placeholder="Search skills and toolsets…" />
        {err ? <>
          <Text role="alert" style={styles.error}>{err}</Text>
          <Button text="Retry" secondary disabled={loading} onPress={load} />
        </> : null}
      </Card>
      {loading ? <LoadingBlock label="Loading skills…" /> : <>
        {filteredTools.length ? (
          <Card>
            <Text style={styles.sectionTitle}>Toolsets</Text>
            {filteredTools.map(t => (
              <ToggleRow key={t.name} title={safeText(t.label || t.name)}
                sub={[t.tools?.length === 1 ? '1 tool' : (t.tools?.length || 0) + ' tools', safeText(t.platform_label || t.provider)].filter(Boolean).join(' · ')}
                on={!!t.enabled} onPress={() => void toggle(t, 'toolset')} />
            ))}
          </Card>
        ) : null}
        {filteredSkills.length ? (
          <Card>
            <Text style={styles.sectionTitle}>Skills</Text>
            {filteredSkills.map(s => (
              <ToggleRow key={s.name} title={s.name} sub={safeText(s.description || s.category)}
                on={!!s.enabled} onPress={() => void toggle(s, 'skill')} />
            ))}
          </Card>
        ) : null}
        {!err && !filteredSkills.length && !filteredTools.length ? (
          <Card><Text style={styles.muted}>{q ? 'No matching skills or toolsets.' : 'No skills or toolsets available for this profile.'}</Text></Card>
        ) : null}
      </>}
    </ScrollView>
  );
}

function McpScreen({ rest, onBack }: { rest: HermesRestClient | null; onBack?: () => void }) {
  const { colors, styles } = useTheme();
  const [servers,setServers]=useState<McpServer[]>([]);
  const [catalog,setCatalog]=useState<McpCatalogEntry[]>([]);
  const [err,setErr]=useState('');
  const [notice,setNotice]=useState('');
  const [loading,setLoading]=useState(false);
  const [name,setName]=useState('');
  const [transport,setTransport]=useState<'http'|'stdio'>('http');
  const [url,setUrl]=useState('');
  const [command,setCommand]=useState('');
  const [args,setArgs]=useState('');
  const [env,setEnv]=useState('{}');
  const [auth,setAuth]=useState('');
  const [expanded,setExpanded]=useState('');
  const [catalogSearch,setCatalogSearch]=useState('');
  const [catalogLimit,setCatalogLimit]=useState(15);
  const normalizeServers=(raw:any):McpServer[]=>Array.isArray(raw)?raw:(Array.isArray(raw?.servers)?raw.servers:[]);
  const normalizeCatalog=(raw:any):McpCatalogEntry[]=>Array.isArray(raw)?raw:(Array.isArray(raw?.entries)?raw.entries:Array.isArray(raw?.servers)?raw.servers:Array.isArray(raw?.items)?raw.items:[]);
  const load=async()=>{ if(!rest)return; setLoading(true); setErr(''); try { const [s,c]=await Promise.all([rest.mcpServers(), rest.mcpCatalog().catch(()=>({ entries: [] })) as any]); setServers(normalizeServers(s)); setCatalog(normalizeCatalog(c)); } catch(e:any) { setErr(e.message); } finally { setLoading(false); } };
  useEffect(()=>{ load().catch(e=>setErr(e.message));},[rest]);
  const [confirmRemove, setConfirmRemove] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');

  const create = async () => {
    if (!rest || pending) return;
    setFormError('');
    setErr('');
    setNotice('');
    const serverName = name.trim();
    const body: Record<string, unknown> = { name: serverName };
    if (!serverName) return setFormError('Enter a server name.');
    if (transport === 'http') {
      if (!url.trim()) return setFormError('Enter the MCP server URL.');
      body.url = url.trim();
      if (auth.trim()) {
        body.auth = 'header';
        body.bearer_token = auth.trim();
      }
    } else {
      if (!command.trim()) return setFormError('Enter a command.');
      body.command = command.trim();
      body.args = args.trim() ? args.trim().split(/\s+/) : [];
      try {
        const vars = JSON.parse(env.trim() || '{}');
        if (!vars || Array.isArray(vars) || typeof vars !== 'object' ||
            Object.values(vars).some(v => typeof v !== 'string')) throw new Error();
        body.env = vars;
      } catch {
        return setFormError('Enter a JSON object with string values for the environment.');
      }
    }
    setPending(true);
    try {
      await rest.createMcpServer(body);
      setName('');
      setUrl('');
      setCommand('');
      setArgs('');
      setAuth('');
      setEnv('{}');
      setNotice(serverName + ' added. Start a new turn to use its tools.');
      await load();
    } catch (e: any) {
      setFormError(e.message || 'Could not add this server.');
    } finally {
      setPending(false);
    }
  };

  const runAction = async (action: () => Promise<void>) => {
    if (pending || !rest) return;
    setErr('');
    setNotice('');
    setPending(true);
    try {
      await action();
    } catch (e: any) {
      setNotice('');
      setErr(e.message || 'Could not update the MCP server.');
    } finally {
      setPending(false);
    }
  };
  const remove = (serverName: string) => runAction(async () => {
    if (confirmRemove !== serverName) return;
    await rest?.deleteMcpServer(serverName);
    setConfirmRemove('');
    setExpanded('');
    setNotice('Removed ' + serverName + '.');
    await load();
  });
  const toggle = (server: McpServer) => runAction(async () => {
    await rest?.setMcpEnabled(server.name, server.enabled === false);
    await load();
  });
  const test = (serverName: string) => runAction(async () => {
    setNotice('Testing ' + serverName + '…');
    const result = await rest?.testMcpServer(serverName);
    if (!result?.ok) throw new Error(safeText(result?.error) || 'Connection failed.');
    const count = Array.isArray(result.tools) ? result.tools.length : 0;
    setNotice(serverName + ' connected · ' + count + (count === 1 ? ' tool' : ' tools'));
  });
  const install = (entry: McpCatalogEntry) => runAction(async () => {
    setNotice('Installing ' + entry.name + '…');
    await rest?.installMcp({ name: entry.name, enable: true });
    setNotice(entry.name + ' installed. Configure its environment before use.');
    await load();
  });
  const serverSub=(s:McpServer)=>`${safeText(s.transport || (s.url?'http':s.command?'stdio':'unknown'))}${s.url?` · ${s.url}`:s.command?` · ${s.command}`:''}${s.tools?` · ${Array.isArray(s.tools)?s.tools.length:'all'} tools`:''}`;
  const filteredCatalog = catalog.filter(e => {
    const q = catalogSearch.toLowerCase().trim();
    if (!q) return true;
    return (e.name || '').toLowerCase().includes(q) || (e.description || '').toLowerCase().includes(q);
  });
  const visibleCatalog = filteredCatalog.slice(0, catalogLimit);
  return <ScrollView contentContainerStyle={styles.screen}>
    <SubScreenBackBar onBack={onBack} />
    {loading ? <LoadingBlock label="Loading MCP…" /> : <>
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>MCP servers</Text>
          <Text style={styles.listSub}>{servers.length} installed</Text>
        </View>
        {err ? <Text role="alert" style={styles.error}>{err}</Text> : null}
        {notice ? <Text style={styles.success}>{notice}</Text> : null}
        {!servers.length && !err ? <Text style={styles.muted}>No MCP servers installed yet.</Text> : null}
        {servers.map(s => (
          <View key={s.name} style={styles.compactListItem}>
            <Pressable
              accessibilityLabel={s.name}
              aria-expanded={expanded === s.name}
              onPress={() => { setConfirmRemove(''); setExpanded(expanded === s.name ? '' : s.name); }}
              style={styles.compactMain}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.listTitle}>{s.name}</Text>
                <Text style={styles.listSub} numberOfLines={1}>{serverSub(s)}</Text>
              </View>
              <View style={[styles.statusDot, s.enabled === false && styles.statusDotOff]} />
              <Ionicons name={expanded === s.name ? 'chevron-down' : 'chevron-forward'} size={18} color={colors.muted} />
            </Pressable>
            {expanded === s.name ? (
              <View style={styles.detailsPanel}>
                {s.env && Object.keys(s.env).length ? <Text style={styles.muted}>Environment variables · {Object.keys(s.env).join(', ')}</Text> : null}
                {confirmRemove === s.name ? (
                  <>
                    <Text style={styles.text}>Remove {s.name} from this profile?</Text>
                    <View style={styles.row}>
                      <Button text="Cancel" secondary disabled={pending} onPress={() => setConfirmRemove('')} />
                      <Button text="Confirm delete" icon="trash-outline" disabled={pending} onPress={() => void remove(s.name)} />
                    </View>
                  </>
                ) : (
                  <View style={styles.row}>
                    <Button text="Test" secondary icon="flash-outline" disabled={pending} onPress={() => void test(s.name)} />
                    <Button text={s.enabled === false ? 'Enable' : 'Disable'} secondary icon="power-outline" disabled={pending} onPress={() => void toggle(s)} />
                    {s.source !== 'plugin' ? <Button text="Delete" secondary icon="trash-outline" disabled={pending} onPress={() => setConfirmRemove(s.name)} /> : null}
                  </View>
                )}
              </View>
            ) : null}
          </View>
        ))}
      </Card>
      <Card>
        <Text style={styles.sectionTitle}>Add MCP server</Text>
        <Label text="Name" />
        <Input accessibilityLabel="Server name" value={name} onChangeText={setName} placeholder="filesystem" />
        <View style={styles.row}>
          <Button text="HTTP" secondary={transport !== 'http'} icon="globe-outline" onPress={() => { setTransport('http'); setFormError(''); }} />
          <Button text="Stdio" secondary={transport !== 'stdio'} icon="terminal-outline" onPress={() => { setTransport('stdio'); setFormError(''); }} />
        </View>
        {transport === 'http' ? (
          <>
            <Label text="URL" />
            <Input accessibilityLabel="Server URL" value={url} onChangeText={setUrl} placeholder="https://example.com/mcp" autoCapitalize="none" />
            <Label text="Bearer token (optional)" />
            <Input accessibilityLabel="Bearer token" value={auth} onChangeText={setAuth} autoCapitalize="none" autoComplete="off" secureTextEntry />
          </>
        ) : (
          <>
            <Label text="Command" />
            <Input accessibilityLabel="Command" value={command} onChangeText={setCommand} placeholder="npx" autoCapitalize="none" />
            <Label text="Arguments" />
            <Input accessibilityLabel="Arguments" value={args} onChangeText={setArgs} placeholder="-y @modelcontextprotocol/server-filesystem" autoCapitalize="none" />
            <Label text="Environment (JSON)" />
            <Input accessibilityLabel="Environment (JSON)" value={env} onChangeText={setEnv} multiline autoCapitalize="none" autoCorrect={false} />
          </>
        )}
        {formError ? <Text role="alert" style={styles.error}>{formError}</Text> : null}
        <Button text="Add server" icon="add-outline" disabled={pending} onPress={create} />
      </Card>
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>MCP catalog (optional)</Text>
          <Text style={styles.listSub}>{catalogSearch ? `${filteredCatalog.length} of ${catalog.length}` : `${catalog.length} available`}</Text>
        </View>
        <Input value={catalogSearch} onChangeText={(t: string)=>{ setCatalogSearch(t); setCatalogLimit(15); }} accessibilityLabel="Search MCP catalog" placeholder="Search MCP catalog…" autoCapitalize="none" style={{ marginBottom: 10 }} />
        {visibleCatalog.length === 0 ? (
          <Text style={styles.muted}>{catalogSearch ? 'No MCP servers match your search.' : 'Catalog is empty.'}</Text>
        ) : (
          visibleCatalog.map(entry=><View key={entry.name} style={styles.compactListItem}><View style={styles.compactMain}><View style={{ flex: 1 }}><Text style={styles.listTitle}>{safeText(entry.name)}</Text><Text style={styles.listSub} numberOfLines={2}>{safeText(entry.description||entry.transport||'Catalog entry')}</Text>{Array.isArray(entry.env)&&entry.env.length?<Text style={styles.muted}>env: {entry.env.join(', ')}</Text>:null}</View><Button text="Install" secondary icon="download-outline" disabled={pending} onPress={()=>void install(entry)}/></View></View>)
        )}
        {filteredCatalog.length > catalogLimit ? (
          <View style={{ marginTop: 8 }}>
            <Button text={`Show more (${filteredCatalog.length - catalogLimit} left)`} secondary icon="chevron-down-outline" onPress={()=>setCatalogLimit(prev=>prev+20)}/>
          </View>
        ) : null}
      </Card>
    </>}
  </ScrollView>;
}


function CronScreen({ rest, onBack }: { rest: HermesRestClient | null; onBack?: () => void }) {
  const { colors, styles } = useTheme();
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [name, setName] = useState('');
  const [schedule, setSchedule] = useState('every 4h');
  const [prompt, setPrompt] = useState('');
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyJob, setBusyJob] = useState<{ id: string; action: 'pause' | 'run' | 'delete' } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const load = async () => {
    if (!rest) return;
    setLoading(true);
    try {
      const data = await rest.cronJobs();
      const list = Array.isArray(data) ? data : [];
      setJobs(list);
    } catch(e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load().catch(e => setErr(e.message)); }, [rest]);
  const create = async () => {
    if (!rest || creating || !schedule.trim() || !prompt.trim()) return;
    setCreating(true);
    try {
      setErr(''); setNotice('');
      await rest.createCronJob({ name: name.trim(), schedule: schedule.trim(), prompt });
      setName('');
      setPrompt('');
      setNotice(name.trim() ? `Created cron "${name.trim()}".` : 'Cron job created.');
      await load();
    } catch(e: any) { setErr(e.message); }
    finally { setCreating(false); }
  };
  const togglePause = async (job: CronJob) => {
    const jid = safeText(job.job_id || job.id);
    const jName = safeText(job.name || jid);
    const currentlyPaused = job.enabled === false || (job as any).state === 'paused' || (job as any).paused;
    const targetPaused = !currentlyPaused;

    // Optimistic UI update: langsung ubah tombol seketika tanpa nunggu network roundtrip
    setJobs(prev => {
      const updated = prev.map(item => {
        if (safeText(item.job_id || item.id) === jid) {
          return { ...item, enabled: !targetPaused, state: targetPaused ? 'paused' : 'scheduled', paused: targetPaused };
        }
        return item;
      });
      return updated;
    });
    setBusyJob({ id: jid, action: 'pause' });
    setNotice(targetPaused ? `"${jName}" paused.` : `"${jName}" enabled.`);
    setErr('');

    try {
      if (targetPaused) {
        await rest?.pauseCronJob(jid);
      } else {
        await rest?.resumeCronJob(jid);
      }
      const data = await rest?.cronJobs();
      if (Array.isArray(data)) {
        setJobs(data);
      }
    } catch (e: any) {
      setErr(`Failed to update cron status: ${e.message}`);
      void load();
    } finally {
      setBusyJob(prev => (prev?.id === jid ? null : prev));
    }
  };
  const runJob = async (job: CronJob) => {
    const jid = safeText(job.job_id || job.id);
    const jName = safeText(job.name || jid);
    setBusyJob({ id: jid, action: 'run' });
    setNotice(`Running cron "${jName}"…`);
    setErr('');
    try {
      await rest?.triggerCronJob(jid);
      setNotice(`Cron "${jName}" triggered.`);
    } catch (e: any) {
      if (e?.message?.includes('timeout')) {
        setNotice(`Cron "${jName}" did not respond in time. Check its status before retrying.`);
      } else {
        setErr(`Failed to run cron: ${e.message}`);
      }
    } finally {
      setBusyJob(prev => (prev?.id === jid ? null : prev));
      void load();
    }
  };
  const confirmAndRemoveJob = async (job: CronJob) => {
    const jid = safeText(job.job_id || job.id);
    const jName = safeText(job.name || jid);
    setConfirmDeleteId(null);
    setBusyJob({ id: jid, action: 'delete' });
    try {
      setNotice(`Deleting "${jName}"…`);
      setErr('');
      await rest?.deleteCronJob(jid);
      setJobs(prev => {
        const updated = prev.filter(item => safeText(item.job_id || item.id) !== jid);
        return updated;
      });
      setNotice(`Deleted cron "${jName}".`);
      await load();
    } catch (e: any) {
      setErr(`Failed to delete cron: ${e.message}`);
    } finally {
      setBusyJob(prev => (prev?.id === jid ? null : prev));
    }
  };
  return <ScrollView contentContainerStyle={styles.screen}>
    <SubScreenBackBar onBack={onBack} />
    <Card>
      <View style={styles.rowBetween}>
        <Text style={styles.sectionTitle}>Cron Schedule</Text>
        <Text style={styles.listSub}>{jobs.length} scheduled</Text>
      </View>
      {err ? <Text style={styles.error}>{err}</Text> : null}
      {notice && !err ? <Text style={styles.success}>{notice}</Text> : null}
      <Label text="Name (optional)" /><Input accessibilityLabel="Cron name" value={name} onChangeText={setName} placeholder="Morning operator brief" />
      <Label text="Schedule" /><Input accessibilityLabel="Schedule" value={schedule} onChangeText={setSchedule} />
      <Label text="Prompt" /><Input accessibilityLabel="Cron prompt" value={prompt} onChangeText={setPrompt} placeholder="What should Hermes do?" multiline />
      <Button text={creating ? 'Creating…' : 'Create cron'} icon="add-outline" disabled={creating || !schedule.trim() || !prompt.trim()} onPress={create} />
    </Card>
    {loading && !jobs.length ? (
      <LoadingBlock label="Loading cron jobs…" />
    ) : jobs.length === 0 ? (
      <Card><Text style={styles.muted}>No active cron jobs.</Text></Card>
    ) : (
      jobs.map((j, idx) => {
        const id = safeText(j.job_id || j.id);
        const scheduleText = safeText((j as any).schedule_display || (typeof j.schedule === 'object' ? (j.schedule as any).display : j.schedule));
        const isPaused = j.enabled === false || (j as any).state === 'paused' || (j as any).paused;
        const jobBusy = busyJob?.id === id ? busyJob.action : null;
        const isConfirmingDelete = confirmDeleteId === id;
        return <Card key={id || `cron-${idx}`}>
          <Text style={styles.listTitle}>{safeText(j.name || id)}</Text>
          <Text style={styles.listSub}>{scheduleText || 'no schedule'} · {isPaused ? 'paused' : 'enabled'}</Text>
          <Text style={styles.muted}>{safeText(j.prompt).slice(0, 160)}</Text>
          {isConfirmingDelete ? (
            <View style={styles.row}>
              <Button text="Confirm delete" icon="trash-outline" disabled={Boolean(jobBusy)} onPress={() => void confirmAndRemoveJob(j)} />
              <Button text="Cancel" secondary disabled={Boolean(jobBusy)} onPress={() => setConfirmDeleteId(null)} />
            </View>
          ) : (
            <View style={styles.row}>
              <Button
                text={jobBusy === 'pause' ? 'Updating…' : (isPaused ? 'Resume' : 'Pause')}
                secondary
                icon={isPaused ? 'play-circle-outline' : 'pause-outline'}
                disabled={Boolean(jobBusy)}
                onPress={() => void togglePause(j)}
              />
              <Button
                text={jobBusy === 'run' ? 'Running…' : 'Run'}
                secondary
                icon="play-outline"
                disabled={Boolean(jobBusy)}
                onPress={() => void runJob(j)}
              />
              <Button
                text={jobBusy === 'delete' ? 'Deleting…' : 'Delete'}
                secondary
                icon="trash-outline"
                disabled={Boolean(jobBusy)}
                onPress={() => setConfirmDeleteId(id)}
              />
            </View>
          )}
        </Card>;
      })
    )}
  </ScrollView>;
}

function QuotaProgressLine({
  label,
  resetText,
  pct,
}: {
  label: string;
  resetText?: string | null;
  pct?: number | null;
}) {
  const { colors, styles } = useTheme();
  const safePct = percent(pct);
  const barColor = safePct === null ? colors.faint : safePct < 20 ? colors.bad : safePct < 50 ? colors.warn : colors.good;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: 110, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text style={{ fontSize: 10.5, color: colors.muted, fontWeight: '600' }}>{label}</Text>
        {resetText ? (
          <Text style={[{ fontSize: 9.5, color: colors.primary2 }, TABULAR_NUMS_STYLE]} numberOfLines={1}>
            · {resetText}
          </Text>
        ) : null}
      </View>
      <View style={[styles.hostProgressTrack, { flex: 1, height: 3.5, marginTop: 0 }]}>
        <View
          style={[
            styles.hostProgressFill,
            {
              width: `${safePct ?? 0}%`,
              backgroundColor: barColor,
            },
          ]}
        />
      </View>
      <Text style={[{ fontSize: 10.5, fontWeight: '700', color: colors.text, width: 36, textAlign: 'right' }, TABULAR_NUMS_STYLE]}>
        {safePct == null ? '—' : `${safePct}%`}
      </Text>
    </View>
  );
}

function SettingsScreen({
  rest,
  profile,
  connected,
  onOpenSubScreen,
  onDisconnect,
}: {
  rest: HermesRestClient | null;
  profile: ConnectionProfile | null;
  connected: boolean;
  onOpenSubScreen: (sub: SettingsSubScreen) => void;
  onDisconnect?: () => void;
}) {
  const { colors, styles, isDark } = useTheme();
  const [stats, setStats] = useState<any>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [router9Stats, setRouter9Stats] = useState<any>(null);
  const [loading9Router, setLoading9Router] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  useEffect(() => {
    loadSoundEnabled().then(setSoundEnabled);
  }, []);
  const [textScale, setTextScale] = useState(1);
  useEffect(() => {
    loadTextScale().then(setTextScale).catch(() => undefined);
  }, []);

  const fetchHostStats = useCallback(async () => {
    if (!rest) return;
    setLoadingStats(true);
    try {
      setStats(await rest.systemStats());
    } catch {
      setStats(null);
    } finally {
      setLoadingStats(false);
    }
  }, [rest]);

  const fetch9RouterStats = useCallback(async () => {
    if (!rest) return;
    setLoading9Router(true);
    try {
      setRouter9Stats(await rest.router9Telemetry());
    } catch {
      setRouter9Stats(null);
    } finally {
      setLoading9Router(false);
    }
  }, [rest]);

  useEffect(() => {
    fetchHostStats().catch(() => undefined);
    fetch9RouterStats().catch(() => undefined);
  }, [fetchHostStats, fetch9RouterStats]);

  const host = hostSummary(stats);

  const tonalSurface = isDark ? 'rgba(255, 255, 255, 0.035)' : 'rgba(15, 23, 42, 0.03)';
  const hairlineSep = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(15, 23, 42, 0.065)';

  const quotaProviders = [
    {
      key: 'antigravity',
      name: 'Antigravity',
      icon: 'rocket-outline' as keyof typeof Ionicons.glyphMap,
      iconColor: '#F59E0B',
      active: router9Stats?.quotas?.antigravity?.active || 0,
      total: router9Stats?.quotas?.antigravity?.total || 0,
      bars: [
        {
          label: '5-Hour',
          resetText: formatResetCountdown(router9Stats?.quotas?.antigravity?.limit5hReset),
          pct: router9Stats?.quotas?.antigravity?.limit5h,
        },
        {
          label: 'Weekly',
          resetText: formatResetCountdown(router9Stats?.quotas?.antigravity?.limitWeeklyReset),
          pct: router9Stats?.quotas?.antigravity?.limitWeekly,
        },
      ],
    },
    {
      key: 'codebuddy',
      name: 'CodeBuddy',
      icon: 'code-slash-outline' as keyof typeof Ionicons.glyphMap,
      iconColor: '#3B82F6',
      active: router9Stats?.quotas?.codebuddy?.active || 0,
      total: router9Stats?.quotas?.codebuddy?.total || 0,
      bars: [
        {
          label: 'Monthly',
          resetText: formatResetCountdown(router9Stats?.quotas?.codebuddy?.monthly?.resetAt),
          pct: router9Stats?.quotas?.codebuddy?.monthly?.remainingPct,
        },
        {
          label: 'Bonus',
          resetText: formatResetCountdown(router9Stats?.quotas?.codebuddy?.bonus?.resetAt, 'exp '),
          pct: router9Stats?.quotas?.codebuddy?.bonus?.remainingPct,
        },
      ],
    },
    {
      key: 'qoder',
      name: 'Qoder',
      icon: 'rocket-outline' as keyof typeof Ionicons.glyphMap,
      iconColor: '#10B981',
      active: router9Stats?.quotas?.qoder?.active || 0,
      total: router9Stats?.quotas?.qoder?.total || 0,
      bars: [
        {
          label: 'Credits',
          resetText: formatResetCountdown(router9Stats?.quotas?.qoder?.credits?.resetAt),
          pct: router9Stats?.quotas?.qoder?.credits?.remainingPct,
        },
      ],
    },
  ].filter(provider => provider.total > 0);

  const moduleItems: {
    key: SettingsSubScreen;
    title: string;
    sub: string;
    icon: keyof typeof Ionicons.glyphMap;
    iconColor: string;
    iconBg: string;
  }[] = [
    {
      key: 'skills',
      title: 'Skills & toolsets',
      sub: 'Reusable tools and agent procedures',
      icon: 'library-outline',
      iconColor: colors.muted,
      iconBg: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.045)',
    },
    {
      key: 'artifacts',
      title: 'Artifacts & media',
      sub: 'Files, reports, and generated outputs',
      icon: 'cube-outline',
      iconColor: colors.muted,
      iconBg: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.045)',
    },
    {
      key: 'mcp',
      title: 'MCP servers',
      sub: 'Model Context Protocol integrations',
      icon: 'git-network-outline',
      iconColor: colors.muted,
      iconBg: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.045)',
    },
    {
      key: 'cron',
      title: 'Cron jobs',
      sub: 'Scheduled tasks and background triggers',
      icon: 'alarm-outline',
      iconColor: colors.muted,
      iconBg: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.045)',
    },
  ];

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      {/* 1. Host System Status at the top */}
      <View style={styles.hostCard}>
        <View style={styles.hostHeader}>
          <View style={styles.hostHeaderLeft}>
            <Ionicons name="server-outline" size={15} color={colors.muted} />
            <Text style={styles.hostTitle}>Host telemetry</Text>
            <View style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: host ? colors.good : colors.muted }} />
          </View>
          <Pressable
            disabled={loadingStats}
            onPress={fetchHostStats}
            style={({ pressed, hovered }: any) => [
              styles.compactIcon,
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.65, transform: [{ scale: 0.93 }] },
            ]}
            accessibilityLabel="Refresh host telemetry"
          >
            {loadingStats ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons name="refresh-outline" size={15} color={colors.muted} />
            )}
          </Pressable>
        </View>

        {host ? (
          <>
            {host.identity ? <Text style={styles.listSub}>{host.identity}</Text> : null}
            <View style={styles.hostGrid}>
              {host.tiles.map(tile => (
                <View key={tile.label} style={styles.hostTile}>
                  <Text style={styles.hostTileLabel}>{tile.label}</Text>
                  <Text style={[styles.hostTileValue, TABULAR_NUMS_STYLE]}>{tile.value}</Text>
                  {tile.pct !== null ? (
                    <View style={styles.hostProgressTrack}>
                      <View style={[styles.hostProgressFill, { width: `${tile.pct}%` }]} />
                    </View>
                  ) : null}
                  {tile.detail ? <Text style={[styles.hostTileSub, TABULAR_NUMS_STYLE]}>{tile.detail}</Text> : null}
                </View>
              ))}
            </View>
          </>
        ) : (
          <Text style={styles.muted} accessibilityLiveRegion="polite">
            {loadingStats ? 'Loading host data…' : 'Host data unavailable. Refresh to try again.'}
          </Text>
        )}
      </View>

      {/* 2. 9Router Usage Overview & Quota Tracker */}
      <View style={styles.hostCard}>
        <View style={styles.hostHeader}>
          <View style={styles.hostHeaderLeft}>
            <Ionicons name="git-network-outline" size={15} color={colors.muted} />
            <Text style={styles.hostTitle}>9Router usage</Text>
            <View style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: router9Stats?.available ? colors.good : colors.muted }} />
          </View>
          <Pressable
            disabled={loading9Router}
            onPress={fetch9RouterStats}
            style={({ pressed, hovered }: any) => [
              styles.compactIcon,
              hovered && styles.iconButtonHover,
              pressed && { opacity: 0.65, transform: [{ scale: 0.93 }] },
            ]}
            accessibilityLabel="Refresh 9Router telemetry"
          >
            {loading9Router ? (
              <ActivityIndicator size="small" color={colors.primary2} />
            ) : (
              <Ionicons name="refresh-outline" size={15} color={colors.muted} />
            )}
          </Pressable>
        </View>

        {!router9Stats?.available ? (
          <Text style={styles.muted} accessibilityLiveRegion="polite">
            {loading9Router ? 'Loading usage…' : '9Router data unavailable. Check the integration or refresh to try again.'}
          </Text>
        ) : (
          <>
            {router9Stats.port ? <Text style={styles.listSub}>Port {router9Stats.port}</Text> : null}
            {/* 4 Metrik Utama (Data Today) */}
            <View style={styles.hostGrid}>
              <View style={styles.hostTile}>
                <Text style={styles.hostTileLabel}>Requests</Text>
                <Text style={[styles.hostTileValue, TABULAR_NUMS_STYLE]}>{router9Stats?.today?.requests || 0}</Text>
                <Text style={styles.hostTileSub} numberOfLines={1}>Today</Text>
              </View>

              <View style={styles.hostTile}>
                <Text style={styles.hostTileLabel}>Input tokens</Text>
                <Text style={[styles.hostTileValue, TABULAR_NUMS_STYLE]}>{formatCompactNumber(router9Stats?.today?.promptTokens || 0)}</Text>
                <Text style={styles.hostTileSub} numberOfLines={1}>Prompt</Text>
              </View>

              <View style={styles.hostTile}>
                <Text style={styles.hostTileLabel}>Output tokens</Text>
                <Text style={[styles.hostTileValue, TABULAR_NUMS_STYLE]}>{formatCompactNumber(router9Stats?.today?.completionTokens || 0)}</Text>
                <Text style={styles.hostTileSub} numberOfLines={1}>Completion</Text>
              </View>

              <View style={styles.hostTile}>
                <Text style={styles.hostTileLabel}>Est. cost</Text>
                <Text style={[styles.hostTileValue, TABULAR_NUMS_STYLE]}>${Number(router9Stats?.today?.cost || 0).toFixed(2)}</Text>
                <Text style={styles.hostTileSub} numberOfLines={1}>Today</Text>
              </View>
            </View>

            {/* Recent Requests — hairline list directly on the card */}
            <View style={{ marginTop: 2, paddingTop: 12, borderTopWidth: 1, borderColor: hairlineSep, gap: 4 }}>
              <View style={styles.rowBetween}>
                <Text style={styles.label}>Recent models</Text>
                <Text style={{ fontSize: 10.5, color: colors.faint }}>Latest 3</Text>
              </View>

              {router9Stats?.recentRequests?.length ? (
                <View>
                  {router9Stats.recentRequests.slice(0, 3).map((req: any, idx: number) => (
                    <View key={req.id || idx} style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingVertical: 9,
                      borderTopWidth: idx > 0 ? 1 : 0,
                      borderColor: hairlineSep
                    }}>
                      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, marginRight: 8 }}>
                        <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text, flexShrink: 1 }} numberOfLines={1}>
                          {safeText(req.model || 'Unknown')}
                        </Text>
                        <Text style={[{ fontSize: 10.5, color: colors.faint, flexShrink: 0 }, TABULAR_NUMS_STYLE]} numberOfLines={1}>
                          {formatCompactNumber(req.promptTokens)} / {formatCompactNumber(req.completionTokens)}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={[{ fontSize: 10.5, color: colors.faint }, TABULAR_NUMS_STYLE]}>
                          {formatRelativeTime(req.timestamp)}
                        </Text>
                        <Text style={[{ fontSize: 11, fontWeight: '600', color: req.cost > 0 ? colors.text : colors.good }, TABULAR_NUMS_STYLE]}>
                          {req.cost > 0 ? `$${Number(req.cost).toFixed(3)}` : 'Free'}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={{ fontSize: 11.5, color: colors.faint, paddingVertical: 6 }}>
                  No requests recorded yet.
                </Text>
              )}
            </View>
            {quotaProviders.length > 0 ? (
              <View style={{ marginTop: 2, paddingTop: 12, borderTopWidth: 1, borderColor: hairlineSep, gap: 10 }}>
                <Text style={styles.label}>Provider quotas</Text>

                <View style={{ gap: 10 }}>
                  {quotaProviders.map((qp, idx) => (
                    <React.Fragment key={qp.key}>
                      {idx > 0 ? <View style={{ height: 1, backgroundColor: hairlineSep }} /> : null}
                      <View style={{ gap: 6 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Ionicons name={qp.icon} size={13} color={qp.iconColor} />
                            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>{qp.name}</Text>
                          </View>
                          <Text style={[{ fontSize: 10.5, fontWeight: '500', color: colors.faint }, TABULAR_NUMS_STYLE]}>
                            {qp.active}/{qp.total} active
                          </Text>
                        </View>
                        {qp.bars.map(b => (
                          <QuotaProgressLine key={b.label} label={b.label} resetText={b.resetText} pct={b.pct} />
                        ))}
                      </View>
                    </React.Fragment>
                  ))}
                </View>
              </View>
            ) : null}
          </>
        )}
      </View>

      {/* Modules */}
      <View style={styles.menuSection}>
        <Text style={styles.menuSectionTitle}>Modules</Text>
        <View style={styles.groupedCard}>
          {moduleItems.map((item, idx) => (
            <React.Fragment key={item.key}>
              {idx > 0 ? <View style={styles.groupedRowDivider} /> : null}
              <Pressable
                accessibilityLabel={item.title}
                onPress={() => onOpenSubScreen(item.key)}
                style={({ pressed, hovered }: any) => [
                  styles.groupedRow,
                  hovered && { backgroundColor: tonalSurface },
                  pressed && { opacity: 0.72, backgroundColor: tonalSurface },
                ]}
              >
                <View style={styles.menuItemIcon}>
                  <Ionicons name={item.icon} size={17} color={colors.muted} />
                </View>
                <View style={styles.menuItemText}>
                  <Text style={styles.listTitle}>{item.title}</Text>
                  <Text style={styles.listSub} numberOfLines={1}>{item.sub}</Text>
                </View>
                <Ionicons name="chevron-forward" size={15} color={colors.faint} />
              </Pressable>
            </React.Fragment>
          ))}
        </View>
      </View>

      {/* Preferences: combined Text size + Voice alerts */}
      <View style={styles.menuSection}>
        <Text style={styles.menuSectionTitle}>Preferences</Text>
        <View style={styles.groupedCard}>
          <View style={[styles.groupedRow, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
            <Text style={styles.listTitle}>Text size</Text>
            <View style={[styles.drawerFilterRow, { width: 178, flexShrink: 0, gap: 0 }]}>
              <SlidingThumb
                count={3}
                index={Math.max(0, [{ v: 0.9 }, { v: 1 }, { v: 1.15 }].findIndex(o => o.v === textScale))}
                borderRadius={8}
              />
              {[{ v: 0.9, l: 'Small' }, { v: 1, l: 'Default' }, { v: 1.15, l: 'Large' }].map(opt => (
                <Pressable
                  key={opt.v}
                  onPress={() => { setTextScale(opt.v); void saveTextScale(opt.v); }}
                  style={({ pressed }: any) => [
                    styles.drawerFilterPill,
                    { paddingVertical: 5 },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Text style={[styles.drawerFilterText, { fontSize: 11 }, textScale !== opt.v && { color: colors.muted }]}>{opt.l}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View style={[styles.groupedRowDivider, { marginLeft: 16 }]} />
          <View style={{ paddingHorizontal: 16, paddingVertical: 13.5, gap: 8 }}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.listTitle}>Voice alerts</Text>
                <Text style={styles.listSub}>Audio cues for thinking, streaming, and ready</Text>
              </View>
              <Pressable
                role="switch"
                aria-checked={soundEnabled}
                accessibilityLabel="Voice alerts"
                onPress={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  saveSoundEnabled(next);
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                }}
                style={({ pressed }: any) => [styles.toggle, soundEnabled && styles.toggleOn, pressed && { opacity: 0.8 }]}
              >
                <View style={[styles.knob, soundEnabled && styles.knobOn]} />
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
              <Pressable
                onPress={() => playVoiceAlert('processing', { provider: 'combos', model: 'MODELSPAN', reasoning: 'high' })}
                style={({ pressed }: any) => [pressed && { opacity: 0.6 }]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '500', color: colors.muted }}>Test processing</Text>
              </Pressable>
              <Pressable
                onPress={() => playVoiceAlert('streaming')}
                style={({ pressed }: any) => [pressed && { opacity: 0.6 }]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '500', color: colors.muted }}>Test streaming</Text>
              </Pressable>
              <Pressable
                onPress={() => playVoiceAlert('allclear')}
                style={({ pressed }: any) => [pressed && { opacity: 0.6 }]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '500', color: colors.muted }}>Test ready</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>

      {/* Connection */}
      <View style={styles.menuSection}>
        <Text style={styles.menuSectionTitle}>Connection</Text>
        <Card>
          <View style={styles.rowBetween}>
            <Text style={[styles.listTitle, { flex: 1 }]} numberOfLines={1}>{profile?.name || 'Hermes Agent'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: connected ? colors.good : colors.warn }} />
              <Text style={{ fontSize: 11, fontWeight: '500', color: colors.muted }}>{connected ? 'Connected' : 'Reconnecting…'}</Text>
            </View>
          </View>
          <Text style={styles.listSub}>{[profile?.baseUrl, profile?.username].filter(Boolean).join(' · ')}</Text>
          {onDisconnect ? (
            <View style={{ marginTop: 2, alignSelf: 'flex-start' }}>
              <Button text="Disconnect" secondary icon="log-out-outline" onPress={onDisconnect} />
            </View>
          ) : null}
        </Card>
      </View>

      {/* Profiles */}
      <View style={styles.menuSection}>
        <Text style={styles.menuSectionTitle}>Profiles</Text>
        <ProfileCopyPanel rest={rest} />
      </View>
    </ScrollView>
  );
}

function ProfileCopyPanel({ rest }: { rest: HermesRestClient | null }) {
  const { colors, styles } = useTheme();
  const [profiles,setProfiles]=useState<any[]>([]);
  const [source,setSource]=useState('default');
  const [newName,setNewName]=useState('founder-agent');
  const [installSource,setInstallSource]=useState('https://github.com/NousResearch/hermes-agent-profile');
  const [includeAlias,setIncludeAlias]=useState(true);
  const [cloneAll,setCloneAll]=useState(true);
  const [loading,setLoading]=useState(false);
  const [err,setErr]=useState('');
  const [notice,setNotice]=useState('');
  const normalizeProfiles=(raw:any):any[]=>Array.isArray(raw)?raw:(Array.isArray(raw?.profiles)?raw.profiles:[]);
  const load=async()=>{ if(!rest)return; setLoading(true); setErr(''); try { const rows=normalizeProfiles(await rest.profiles()); setProfiles(rows); if(rows.length && !rows.some((p:any)=>p.name===source)) setSource(safeText(rows[0].name||'default')); } catch(e:any){ setErr(e.message); } finally { setLoading(false); } };
  useEffect(()=>{ load().catch(e=>setErr(e.message)); },[rest]);
  const installCommand=()=>`hermes profile install ${installSource.trim() || '<source>'}${newName.trim()?` --name ${newName.trim()}`:''}${includeAlias?' --alias':''}`;
  const copyInstallCommand=async()=>{ await Clipboard.setStringAsync(installCommand()); setNotice('Install command copied with --alias.'); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(()=>undefined); };
  const copyExistingProfile=async()=>{ if(!rest)return; const name=newName.trim(); if(!name){setErr('New profile name is required.'); return;} setErr(''); setNotice(''); try { const result=await rest.createProfile({ name, clone_from: source, clone_all: cloneAll, description: `Copied from ${source} in Hermes Cockpit` }); const setup=await rest.profileSetupCommand(name).catch(()=>({ command: name === 'default' ? 'hermes setup' : `${name} setup` })); setNotice(`Created ${safeText(result?.name||name)}${includeAlias?' with alias wrapper when available':''}. Setup: ${safeText(setup.command)}`); await Clipboard.setStringAsync(includeAlias ? safeText(setup.command) : `hermes -p ${name}`); await load(); } catch(e:any){ setErr(e.message); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(()=>undefined); } };
  return <Card>
    <View style={styles.rowBetween}><Text style={styles.sectionTitle}>Profile</Text><Text style={styles.listSub}>{profiles.length} installed</Text></View>
    <Text style={styles.muted}>Copy a local profile into a new alias-ready profile, or copy the one-line distribution install command for sharing.</Text>
    {err?<Text style={styles.error}>{err}</Text>:null}{notice?<Text style={styles.success}>{notice}</Text>:null}
    {loading ? <LoadingBlock label="Loading profiles…" compact /> : profiles.map((p:any)=><View key={safeText(p.name)} style={styles.compactListItem}><View style={styles.compactMain}><View style={{ flex: 1 }}><Text style={styles.listTitle}>{safeText(p.name)}</Text><Text style={styles.listSub} numberOfLines={1}>{safeText(p.provider||'provider?')} · {safeText(p.model||'model?')} · {p.has_alias?'alias':'no alias'}</Text></View><Pressable onPress={()=>setSource(safeText(p.name))} style={[styles.miniPill, source===safeText(p.name)&&styles.miniPillActive]}><Text style={styles.miniPillText}>{source===safeText(p.name)?'Source':'Use'}</Text></Pressable></View></View>)}
    <Label text="Copy from"/><Input value={source} onChangeText={setSource} placeholder="default" autoCapitalize="none" />
    <Label text="New profile / alias"/><Input value={newName} onChangeText={setNewName} placeholder="founder-agent" autoCapitalize="none" />
    <View style={styles.drawerFilterRow}>
      <Pressable
        onPress={() => setCloneAll(v => !v)}
        style={({ pressed }: any) => [styles.drawerFilterPill, cloneAll && styles.drawerFilterPillActive, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.drawerFilterText}>{cloneAll ? 'Full copy' : 'Config only'}</Text>
      </Pressable>
      <Pressable
        onPress={() => setIncludeAlias(v => !v)}
        style={({ pressed }: any) => [styles.drawerFilterPill, includeAlias && styles.drawerFilterPillActive, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.drawerFilterText}>{includeAlias ? '--alias on' : '--alias off'}</Text>
      </Pressable>
    </View>
    <Button text="Copy profile + alias" icon="copy-outline" onPress={copyExistingProfile} />
    <View style={styles.divider} />
    <Label text="Distribution source"/><Input value={installSource} onChangeText={setInstallSource} placeholder="https://github.com/org/hermes-profile" autoCapitalize="none" />
    <Command text={installCommand()} />
    <Button text="Copy install --alias command" icon="terminal-outline" secondary onPress={copyInstallCommand} />
  </Card>;
}

function LoadingBlock({ label, compact }: { label: string; compact?: boolean }) { const { colors, styles } = useTheme(); return <View style={[styles.loading, compact && { padding: 12 }]}><ActivityIndicator color={colors.primary2} /><Text style={styles.muted}>{label}</Text></View>; }
function ToggleRow({ title, sub, on, onPress }: { title:string; sub:string; on:boolean; onPress:()=>void }) { const { styles } = useTheme(); return <Pressable role="switch" aria-checked={on} accessibilityLabel={title} style={({ pressed }: any) => [styles.listItem, pressed && { opacity: 0.78 }]} onPress={onPress}><View style={{flex:1}}><Text style={styles.listTitle}>{title}</Text><Text style={styles.listSub}>{sub}</Text></View><View style={[styles.toggle,on&&styles.toggleOn]}><View style={[styles.knob,on&&styles.knobOn]}/></View></Pressable>; }
function JsonCard({ title, data }: { title:string; data:any }) { const { styles } = useTheme(); return <Card><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.code}>{safeText(data ?? {}).slice(0,2200)}</Text></Card>; }
function Empty({ title, body }: { title:string; body:string }) { const { styles } = useTheme(); return <Card><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.muted}>{body}</Text></Card>; }
function Card({ children }: { children: React.ReactNode }) { const { styles } = useTheme(); return <View style={styles.card}>{children}</View>; }
function Label({ text }: { text:string }) { const { styles } = useTheme(); return <Text style={styles.label}>{text}</Text>; }
function Input(props: any) { const { colors, styles } = useTheme(); return <TextInput {...props} placeholderTextColor={colors.faint} style={[styles.input, props.multiline && { minHeight: 96, textAlignVertical: 'top' }, props.style]} />; }
function Button({ text, icon, onPress, secondary, disabled }: { text:string; icon?: keyof typeof Ionicons.glyphMap; onPress?:()=>void; secondary?:boolean; disabled?:boolean }) { const { colors, styles } = useTheme(); return <Pressable accessibilityLabel={text} disabled={disabled} onPress={onPress} style={({ pressed, hovered }: any) => [styles.button, secondary && styles.buttonSecondary, disabled && { opacity: 0.45 }, hovered && !disabled && { opacity: 0.9 }, pressed && !disabled && { opacity: 0.68, transform: [{ scale: 0.97 }] }]}>{icon?<Ionicons name={icon} size={15} color={secondary ? colors.text : colors.primaryInk}/>:null}<Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{text}</Text></Pressable>; }
function Command({ text }: { text:string }) { const { styles } = useTheme(); return <Text style={styles.code}>{text}</Text>; }

const styles = fallbackStyles;
const colors = fallbackColors;
