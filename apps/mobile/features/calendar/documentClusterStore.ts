import AsyncStorage from '@react-native-async-storage/async-storage';

import { currentUserId } from '@/lib/local-first';

import type { DocumentClusterSnapshot } from './documentClustering';

const STORAGE_PREFIX = 'calendar:doc-clusters:v1:';
const GUEST_OWNER = 'guest';

async function resolveStorageKey(): Promise<string> {
  try {
    const owner = (await currentUserId()) ?? GUEST_OWNER;
    return `${STORAGE_PREFIX}${owner}`;
  } catch {
    return `${STORAGE_PREFIX}${GUEST_OWNER}`;
  }
}

export async function loadDocumentClusterSnapshot(): Promise<DocumentClusterSnapshot | null> {
  try {
    const key = await resolveStorageKey();
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DocumentClusterSnapshot;
    if (
      parsed?.version !== 1 ||
      typeof parsed.docAssignments !== 'object' ||
      !Array.isArray(parsed.centroids)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveDocumentClusterSnapshot(
  snapshot: DocumentClusterSnapshot,
): Promise<void> {
  try {
    const key = await resolveStorageKey();
    await AsyncStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // 저장 용량 초과 등 일시 오류 시 화면 동작은 계속 유지해요.
  }
}

export async function clearDocumentClusterSnapshot(): Promise<void> {
  try {
    const key = await resolveStorageKey();
    await AsyncStorage.removeItem(key);
  } catch {
    // 무시
  }
}
