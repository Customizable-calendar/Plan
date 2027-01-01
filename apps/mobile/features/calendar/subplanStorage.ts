import { Directory, File, Paths } from 'expo-file-system';

import {
  decodePackedInt8Vectors,
  encodePackedInt8Vectors,
  type PackedVectorEntry,
  type SubplanEpisode,
  type TaskSubplan,
} from './subplanEngine';

/**
 * 네이티브(Android/iOS) 세부 계획 전용 파일 저장소.
 * Android AsyncStorage(RKStorage) 6MB 상한을 전혀 쓰지 않고 Paths.document/subplans 아래에 원자적으로 저장해요.
 */

export interface PersistedSubplanSnapshot {
  version: 1;
  episodes: SubplanEpisode[];
  activeSubplans: Record<string, TaskSubplan>;
}

const EMPTY_SNAPSHOT: PersistedSubplanSnapshot = {
  version: 1,
  episodes: [],
  activeSubplans: {},
};

const writeQueues = new Map<string, Promise<unknown>>();

function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (writeQueues.get(key) ?? Promise.resolve()).then(task, task);
  writeQueues.set(
    key,
    next.catch(() => {}),
  );
  return next;
}

function safeOwnerName(owner: string): string {
  const cleaned = owner.replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : 'guest';
}

function ownerDir(owner: string): Directory {
  return new Directory(Paths.document, 'subplans', safeOwnerName(owner));
}

function ensureOwnerDir(owner: string): Directory {
  const dir = ownerDir(owner);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export async function readSubplanSnapshot(owner: string): Promise<PersistedSubplanSnapshot> {
  return serial(`owner:${owner}`, async () => {
    try {
      const file = new File(ownerDir(owner), 'episodes.json');
      if (!file.exists) return { ...EMPTY_SNAPSHOT, activeSubplans: {} };
      const raw = await file.text();
      if (!raw) return { ...EMPTY_SNAPSHOT, activeSubplans: {} };
      const parsed = JSON.parse(raw) as Partial<PersistedSubplanSnapshot>;
      return {
        version: 1,
        episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
        activeSubplans:
          parsed.activeSubplans && typeof parsed.activeSubplans === 'object'
            ? parsed.activeSubplans
            : {},
      };
    } catch {
      return { ...EMPTY_SNAPSHOT, activeSubplans: {} };
    }
  });
}

export async function writeSubplanSnapshot(
  owner: string,
  snapshot: PersistedSubplanSnapshot,
): Promise<void> {
  return serial(`owner:${owner}`, async () => {
    try {
      const dir = ensureOwnerDir(owner);
      const dest = new File(dir, 'episodes.json');
      const tmp = new File(dir, 'episodes.json.tmp');
      if (tmp.exists) tmp.delete();
      await tmp.write(JSON.stringify(snapshot));
      await tmp.move(dest, { overwrite: true });
    } catch {
      // 디스크 여유 공간 부족 등 일시적 실패 시 인메모리 상태는 유지해요.
    }
  });
}

export async function readSubplanVectors(owner: string): Promise<PackedVectorEntry[]> {
  return serial(`owner:${owner}`, async () => {
    try {
      const file = new File(ownerDir(owner), 'vectors.i8.bin');
      if (!file.exists) return [];
      const bytes = await file.bytes();
      return decodePackedInt8Vectors(bytes);
    } catch {
      return [];
    }
  });
}

export async function writeSubplanVectors(
  owner: string,
  entries: readonly PackedVectorEntry[],
): Promise<void> {
  return serial(`owner:${owner}`, async () => {
    try {
      const dir = ensureOwnerDir(owner);
      const dest = new File(dir, 'vectors.i8.bin');
      const tmp = new File(dir, 'vectors.i8.bin.tmp');
      if (tmp.exists) tmp.delete();
      const packed = encodePackedInt8Vectors(entries);
      await tmp.write(packed);
      await tmp.move(dest, { overwrite: true });
    } catch {
      // 벡터 캐시는 재계산 가능하므로 쓰기 실패 시 조용히 넘어가요.
    }
  });
}

export async function clearSubplanOwnerStorage(owner: string): Promise<void> {
  return serial(`owner:${owner}`, async () => {
    try {
      const dir = ownerDir(owner);
      if (dir.exists) dir.delete();
    } catch {
      // 무시
    }
  });
}
