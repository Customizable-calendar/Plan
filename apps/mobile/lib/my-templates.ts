import AsyncStorage from '@react-native-async-storage/async-storage';
import { type Template, templates as builtIn } from '@noteapp/shared';
import { useEffect, useState } from 'react';

// 나만의 양식: 사용자가 문서를 고쳐 저장한 양식(나중에는 AI로 만든 양식도). 이 기기에만 저장해요.
// 앱에 들어 있는 양식(packages/shared/src/templates)과 합쳐서, 양식을 찾을 때는 여기 함수만 써요.
// 계정 동기화(docs_templates 표)는 나중에 붙여요. 다른 기기에서는 이 양식으로 쓴 문서가 양식 없이 열려요.

const KEY = 'templates.mine';
/** 나만의 양식 id 머리. 앱 양식 id와 겹치지 않게 해요. */
export const MY_TEMPLATE_PREFIX = 'mine-';

let mine: Template[] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      mine = Array.isArray(list) ? (list as Template[]) : [];
    })
    .catch(() => {
      mine = [];
    });
  return loading;
}

async function write(next: Template[]): Promise<void> {
  mine = next;
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  for (const fn of listeners) fn();
}

export function isMyTemplate(template: Pick<Template, 'id'> | undefined): boolean {
  return Boolean(template?.id.startsWith(MY_TEMPLATE_PREFIX));
}

/** 앱 양식 다음에 나만의 양식(최근에 만든 것이 앞)을 붙여요. */
export async function listAllTemplates(): Promise<Template[]> {
  await load();
  return [...builtIn, ...mine];
}

export async function findTemplate(id: string | null | undefined): Promise<Template | undefined> {
  if (!id) return undefined;
  await load();
  return builtIn.find((t) => t.id === id) ?? mine.find((t) => t.id === id);
}

/** 새 나만의 양식 id. 시간과 무작위 글자로 만들어요. */
export function newMyTemplateId(): string {
  return `${MY_TEMPLATE_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 나만의 양식을 저장해요. 같은 id가 있으면 바꾸고, 없으면 맨 앞에 넣어요. */
export async function saveMyTemplate(template: Template): Promise<void> {
  if (!isMyTemplate(template)) throw new Error('나만의 양식 id가 아니에요.');
  await load();
  const rest = mine.filter((t) => t.id !== template.id);
  await write([template, ...rest]);
}

export async function removeMyTemplate(id: string): Promise<void> {
  await load();
  await write(mine.filter((t) => t.id !== id));
}

/** 화면에서 쓰는 양식 목록. 나만의 양식을 저장하거나 지우면 다시 그려요. */
export function useAllTemplates(): Template[] {
  const [list, setList] = useState<Template[]>(builtIn);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void listAllTemplates().then((all) => alive && setList(all));
    };
    refresh();
    listeners.add(refresh);
    return () => {
      alive = false;
      listeners.delete(refresh);
    };
  }, []);
  return list;
}
