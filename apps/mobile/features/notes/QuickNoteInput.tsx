import type { Note } from '@noteapp/shared';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';

import {
  type PickedImage,
  photoAccess,
  pickImages,
  takePhoto,
  uploadPhoto,
} from '@/features/editor';

import { useThemeColors } from '@/lib/theme';

import { saveNote } from './data';
import { withPhotos } from './photos';

interface Props {
  /** 저장한 뒤 할 일. 글을 돌려주면 입력창 아래에 안내로 보여줘요. */
  onSaved?: (note: Note) => Promise<string | void> | void;
  autoFocus?: boolean;
}

/** 한 메모에 붙일 수 있는 사진 수 */
const MAX_PHOTOS = 10;

/**
 * 막 쓰기 입력창: 글쓰기, 사진 찍기·고르기, 저장이 있어요.
 * 사진은 저장할 때 사진함에 올리고 메모 글 끝에 사진 줄로 붙여요(./photos.ts).
 * 리마인드, 공동 작업자, 해시태그, 체크리스트는 메모 화면에서 기록을 꾹 누르면 정해요.
 */
export function QuickNoteInput({ onSaved, autoFocus }: Props) {
  const { colors } = useThemeColors();
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<PickedImage[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canSave = (text.trim().length > 0 || photos.length > 0) && !saving;

  /** 사진은 사진함에 올라가서 로그인해야 붙일 수 있어요. */
  const addPhotos = async (from: 'camera' | 'library') => {
    setError(null);
    try {
      const access = await photoAccess();
      if (access !== 'ready') {
        setError(
          access === 'signed-out'
            ? '로그인한 뒤에 사진을 붙일 수 있어요.'
            : '이 버전에서는 사진을 붙일 수 없어요.',
        );
        return;
      }
      const picked =
        from === 'camera' ? [await takePhoto()].filter((p) => p !== null) : await pickImages();
      setPhotos((prev) => [...prev, ...picked].slice(0, MAX_PHOTOS));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      const ids: string[] = [];
      for (const photo of photos) ids.push(await uploadPhoto(photo));
      const note = await saveNote({ text: withPhotos(text, ids) });
      setText('');
      setPhotos([]);
      setMessage((await onSaved?.(note)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="gap-2 border-b border-border pb-3">
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        autoFocus={autoFocus}
        editable={!saving}
        placeholder="생각나는 대로 적어 보세요"
        placeholderTextColor={colors.mutedForeground}
        accessibilityLabel="메모 입력"
        textAlignVertical="top"
        className="min-h-20 text-lg leading-7 text-foreground"
      />

      {photos.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {photos.map((photo, i) => (
            <View key={`${photo.uri}-${i}`} className="h-16 w-16 overflow-hidden rounded-lg">
              <Image source={{ uri: photo.uri }} className="h-16 w-16" resizeMode="cover" />
              <Pressable
                onPress={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="사진 빼기"
                hitSlop={6}
                className="absolute right-0.5 top-0.5 h-5 w-5 items-center justify-center rounded-full bg-foreground/60"
              >
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={12}
                  tintColor={colors.background}
                />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <View className="flex-row items-center gap-2">
        <PhotoButton
          label="사진 찍기"
          icon={{ ios: 'camera', android: 'photo_camera', web: 'photo_camera' }}
          disabled={saving || photos.length >= MAX_PHOTOS}
          onPress={() => void addPhotos('camera')}
        />
        <PhotoButton
          label="사진 넣기"
          icon={{ ios: 'photo', android: 'image', web: 'image' }}
          disabled={saving || photos.length >= MAX_PHOTOS}
          onPress={() => void addPhotos('library')}
        />
        <Text
          className={`flex-1 text-[13px] ${error ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {error ?? (saving && photos.length ? '사진을 올리는 중' : message)}
        </Text>
        <Pressable
          onPress={() => void submit()}
          disabled={!canSave}
          accessibilityRole="button"
          className={`h-9 justify-center rounded-md bg-primary px-4 ${canSave ? '' : 'opacity-40'}`}
        >
          <Text className="text-sm font-semibold text-primary-foreground">저장</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PhotoButton(props: {
  label: string;
  icon: SymbolViewProps['name'];
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useThemeColors();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={6}
      className={`h-9 w-9 items-center justify-center rounded-md border border-border active:bg-muted ${
        props.disabled ? 'opacity-40' : ''
      }`}
    >
      <SymbolView name={props.icon} size={18} tintColor={colors.foreground} />
    </Pressable>
  );
}
