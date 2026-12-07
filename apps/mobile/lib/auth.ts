import type { Session } from '@supabase/supabase-js';
import { useEffect, useSyncExternalStore } from 'react';

import { dataSource } from './data-source';
import { setDeveloperEligibility } from './dev-mode';
import { env } from './env';
import { getSupabase } from './supabase';

// 로그인 관련 호출은 이 파일에만 모아요. 인증 방식을 바꾸게 되면 이 파일만 고쳐요.
// 방식: 이메일로 받은 숫자 코드 (비밀번호 없음, 길이는 대시보드 Email OTP Length). docs/auth.md

/**
 * Supabase를 쓰는 기능이 하나라도 있으면 로그인할 수 있어요(설정의 계정 칸). 로그인하지 않아도 앱은 써요.
 * 예시 데이터만 쓰면 로그인 칸이 안 보여요.
 */
export const loginRequired =
  Boolean(env.supabaseUrl && env.supabaseKey) &&
  (dataSource === 'supabase' || String(env.supabaseFeatures).trim() !== '');

export async function getSession() {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw error;
  return data.session;
}

const normalize = (email: string) => email.trim().toLowerCase();

/** 이메일로 로그인 코드를 보내요. 처음 쓰는 이메일이면 계정이 같이 만들어져요. */
export async function sendLoginCode(email: string) {
  const { error } = await getSupabase().auth.signInWithOtp({
    email: normalize(email),
    options: { shouldCreateUser: true },
  });
  if (!error) return;
  if (error.status === 429)
    throw new Error('코드를 너무 자주 보냈어요. 1분쯤 뒤에 다시 해 주세요.');
  throw new Error(`코드를 보내지 못했어요. 이메일 주소를 확인해 주세요. (${error.message})`);
}

/** 받은 코드로 로그인해요. */
export async function verifyLoginCode(email: string, code: string) {
  const { error } = await getSupabase().auth.verifyOtp({
    email: normalize(email),
    token: code.trim(),
    type: 'email',
  });
  if (error) throw new Error('코드가 맞지 않거나 시간이 지났어요. 다시 받아 주세요.');
}

export async function signOut() {
  const { error } = await getSupabase().auth.signOut();
  if (error) throw error;
}

export type TeamRole = 'A' | 'B' | 'C' | 'D';

/**
 * noteapp 개발자 계정 이메일인지 판별해요.
 * 예: noteapp@gmail.com, noteapp+dev@..., noteapp.team@..., admin@noteapp.dev
 */
export function isNoteappDeveloperEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = normalize(email);
  const at = normalized.indexOf('@');
  if (at <= 0) return false;
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  return local === 'noteapp' || /^noteapp([+._-].*|\d.*)$/.test(local) || /^noteapp\./.test(domain);
}

/** 개발자 계정 여부: DB 팀원(team_members)이거나 noteapp 계정이면서 로그인 상태일 때 true예요. */
export function isDeveloperAccount(email?: string | null, teamRole?: TeamRole | null): boolean {
  return Boolean(teamRole) || isNoteappDeveloperEmail(email);
}

/** 팀원이면 'A'~'D', 아니면 null. 일지·퀴즈의 "누가"를 정해요. (DB 함수 my_team_role) */
export async function getMyTeamRole(): Promise<TeamRole | null> {
  const { data, error } = await getSupabase().rpc('my_team_role');
  if (error) throw error;
  return (data as TeamRole | null) ?? null;
}

// ── 공유 인증·개발자 권한 스토어 ──
// 화면마다 따로 세션을 읽지 않고, 로그인·로그아웃과 개발자 권한을 앱 전체에 즉시 동기화해요.

interface AuthSnapshot {
  session: Session | null | undefined;
  teamRole: TeamRole | null;
}

let authSnapshot: AuthSnapshot = {
  session: loginRequired ? undefined : null,
  teamRole: null,
};
let authStarted = false;
let roleRequestSeq = 0;
const authListeners = new Set<() => void>();

function emitAuth(next: AuthSnapshot) {
  authSnapshot = next;
  setDeveloperEligibility(isDeveloperAccount(next.session?.user.email, next.teamRole));
  authListeners.forEach((fn) => fn());
}

function applySession(nextSession: Session | null) {
  const prevUserId = authSnapshot.session?.user.id ?? null;
  const nextUserId = nextSession?.user.id ?? null;
  const nextRole = nextUserId && nextUserId === prevUserId ? authSnapshot.teamRole : null;
  emitAuth({ session: nextSession, teamRole: nextRole });

  if (!nextUserId) return;
  const seq = ++roleRequestSeq;
  getMyTeamRole().then(
    (role) => {
      if (seq !== roleRequestSeq) return;
      if (authSnapshot.session?.user.id !== nextUserId) return;
      if (authSnapshot.teamRole !== role) {
        emitAuth({ session: authSnapshot.session, teamRole: role });
      }
    },
    () => {
      if (seq !== roleRequestSeq) return;
      if (authSnapshot.session?.user.id !== nextUserId) return;
      if (authSnapshot.teamRole !== null) {
        emitAuth({ session: authSnapshot.session, teamRole: null });
      }
    },
  );
}

function ensureAuthStarted() {
  if (authStarted || !loginRequired) return;
  authStarted = true;
  const auth = getSupabase().auth;
  void auth
    .getSession()
    .then(({ data }) => applySession(data.session))
    .catch(() => applySession(null));
  auth.onAuthStateChange((_event, next) => applySession(next));
}

function subscribeAuth(listener: () => void) {
  ensureAuthStarted();
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

/** 로그인 상태. 처음 읽는 동안은 undefined, 로그아웃이면 null이에요. */
export function useSession(): Session | null | undefined {
  useEffect(() => {
    ensureAuthStarted();
  }, []);
  return useSyncExternalStore(
    subscribeAuth,
    () => authSnapshot.session,
    () => authSnapshot.session,
  );
}

/** 내 팀 역할. 읽는 동안·팀원이 아니면 null. 로그인이 바뀌면 다시 읽어요. */
export function useMyTeamRole(): TeamRole | null {
  useEffect(() => {
    ensureAuthStarted();
  }, []);
  return useSyncExternalStore(
    subscribeAuth,
    () => (authSnapshot.session?.user.id ? authSnapshot.teamRole : null),
    () => null,
  );
}

/** 현재 로그인 계정이 개발자 계정(noteapp 계정 또는 팀원)인지 여부. 일반 계정·로그아웃은 false예요. */
export function useIsDeveloper(): boolean {
  const session = useSession();
  const teamRole = useMyTeamRole();
  return isDeveloperAccount(session?.user.email, teamRole);
}

/** 개발자 계정 표시 이름. 일반 계정·로그아웃은 null이에요. */
export function useDeveloperLabel(): string | null {
  const session = useSession();
  const teamRole = useMyTeamRole();
  if (teamRole) return `팀원 ${teamRole}`;
  if (isNoteappDeveloperEmail(session?.user.email)) return 'noteapp 개발자 계정';
  return null;
}
