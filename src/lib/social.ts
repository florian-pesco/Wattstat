import { supabase } from './supabase';

export interface ProfileLite {
  user_id: string;
  username: string;
}

export interface Friendship {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted';
  created_at: string;
}

export interface GameSummary {
  finalA: number;
  finalB: number;
  won: boolean;
  teamA: string[];
  teamB: string[];
  targetScore: number;
  source: 'wattblock' | 'online';
}

export interface Post {
  id: string;
  author_id: string;
  game_id: string | null;
  body: string | null;
  photo_path: string | null;
  game_summary: GameSummary | null;
  created_at: string;
  likes: Array<{ user_id: string }>;
}

export interface PlayerSummary {
  games: number;
  wins: number;
  onlineGames: number;
  pointsScored: number;
  pointsConceded: number;
  lastPlayedAt: string | null;
}

function client() {
  if (!supabase) throw new Error('Supabase ist nicht konfiguriert.');
  return supabase;
}

export async function searchProfiles(query: string): Promise<ProfileLite[]> {
  const { data, error } = await client().rpc('search_profiles', { query });
  if (error) throw error;
  return (data ?? []) as ProfileLite[];
}

export async function getProfiles(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client().rpc('get_profiles', { ids });
  if (error) throw error;
  return new Map(((data ?? []) as ProfileLite[]).map((p) => [p.user_id, p.username]));
}

export async function listFriendships(): Promise<Friendship[]> {
  const { data, error } = await client().from('friendships').select('*').order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Friendship[];
}

export async function requestFriend(myId: string, otherId: string): Promise<void> {
  const { error } = await client().from('friendships').insert({ requester_id: myId, addressee_id: otherId });
  if (error) {
    if (String(error.code) === '23505') throw new Error('Ihr seid schon verbunden oder eine Anfrage läuft.');
    throw error;
  }
}

export async function acceptFriend(id: string): Promise<void> {
  const { error } = await client().from('friendships').update({ status: 'accepted' }).eq('id', id);
  if (error) throw error;
}

export async function removeFriendship(id: string): Promise<void> {
  const { error } = await client().from('friendships').delete().eq('id', id);
  if (error) throw error;
}

export async function getPlayerSummary(userId: string): Promise<PlayerSummary | null> {
  const { data, error } = await client().rpc('get_player_summary', { target: userId });
  if (error) throw error;
  return (data ?? null) as PlayerSummary | null;
}

export async function listFeed(limit = 30): Promise<Post[]> {
  // RLS limits this to my own posts and my friends' posts.
  const { data, error } = await client()
    .from('posts')
    .select('*, likes:post_likes(user_id)')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as Post[];
}

const MAX_PHOTO_EDGE = 1600;

/** Downscale to keep uploads small (phones produce 5–12 MB photos). */
async function compressImage(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', 0.82));
}

export async function createPost(input: {
  authorId: string;
  body: string;
  photo: File | null;
  gameId?: string | null;
  gameSummary?: GameSummary | null;
}): Promise<void> {
  let photoPath: string | null = null;
  if (input.photo) {
    const blob = await compressImage(input.photo);
    photoPath = `${input.authorId}/${crypto.randomUUID()}.jpg`;
    const { error } = await client().storage.from('photos').upload(photoPath, blob, { contentType: 'image/jpeg' });
    if (error) throw error;
  }
  const { error } = await client()
    .from('posts')
    .insert({
      author_id: input.authorId,
      body: input.body.trim() || null,
      photo_path: photoPath,
      game_id: input.gameId ?? null,
      game_summary: input.gameSummary ?? null,
    });
  if (error) throw error;
}

export async function deletePost(post: Post): Promise<void> {
  const { error } = await client().from('posts').delete().eq('id', post.id);
  if (error) throw error;
  if (post.photo_path) {
    await client().storage.from('photos').remove([post.photo_path]);
  }
}

export async function signedPhotoUrls(paths: string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map();
  const { data, error } = await client().storage.from('photos').createSignedUrls(paths, 60 * 60);
  if (error) throw error;
  const map = new Map<string, string>();
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) map.set(entry.path, entry.signedUrl);
  }
  return map;
}

export async function toggleLike(postId: string, userId: string, liked: boolean): Promise<void> {
  if (liked) {
    const { error } = await client().from('post_likes').delete().eq('post_id', postId).eq('user_id', userId);
    if (error) throw error;
  } else {
    const { error } = await client().from('post_likes').insert({ post_id: postId, user_id: userId });
    if (error) throw error;
  }
}
