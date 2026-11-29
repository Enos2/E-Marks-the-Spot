/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/endpoints.ts  (IDENTICAL COPY: mobile/src/lib/endpoints.ts - keep both in sync, copy with Copy-Item)
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The typed list of EVERY server endpoint (except sign-in/sign-up/2FA, which are in api.ts) for the website and the mobile app: marks,
 *   photos, social, users, hunts, help ("I am lost"), AI, recommendations, admin and public meta. Screens call these functions and never use fetch.
 *
 * DETAILED EXPLANATION:
 *   HOW IT IS ORGANISED: one exported object per server module (marksApi, mediaApi, socialApi, usersApi, huntsApi, helpApi, aiApi,
 *   recommendationsApi, adminApi, metaApi). Each method is a thin call to apiRequest() (api.ts), which adds the session, refreshes tokens
 *   and turns errors into ApiError. The TypeScript interfaces describe exactly what the server returns, so screens get autocomplete and
 *   the compiler catches mistakes.
 *   PHOTOS: uploadMarkPhoto(markId, file) does the whole 3-step flow: ask our server for a signed upload (mediaApi.sign), send the picture
 *   straight to Cloudinary (uploadToCloudinary), then tell our server it is done (mediaApi.attach). The same works for avatars
 *   (uploadAvatar) and hunt checkpoint proof photos (uploadCheckpointPhoto). On the web `file` is a File/Blob; on the phone it is
 *   { uri, name, type } from the image picker.
 *   PAGING: list endpoints return { items, nextCursor }; pass the cursor back as params.cursor to load the next page.
 *   PRIVACY: these types contain only what the server already decided the viewer may see. Marks with a hidden location arrive with
 *   location.approximate = true; show them as an area, never as an exact pin.
 *
 * AI NOTE: When a server route is added or changed, update this file AND copy it to the other app. Query parameter types use
 *          "type" aliases (not interfaces) so they can be passed as query objects.
 */
import { ApiError, apiRequest } from "./api";

const A = { auth: true } as const;

/* ================================================================== */
/* Shared types                                                         */
/* ================================================================== */

export type Category = "nature" | "adventure" | "food" | "city" | "culture" | "event" | "general";
export type TransportMode = "walking" | "running" | "cycling" | "motorbike" | "car" | "matatu" | "bus" | "train" | "boat" | "flight" | "other";
export type Visibility = "private" | "friends" | "public";

export type Coordinate = { lat: number; lng: number; accuracy?: number };
export type TrailPoint = { lat: number; lng: number; t?: number };
export type PageParams = { limit?: number; cursor?: string };
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface PersonSummary {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface MediaItem {
  id: string;
  url: string;
  kind: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  sortOrder: number;
}

export interface PublicMark {
  id: string;
  owner: PersonSummary;
  title: string;
  description: string | null;
  location: { lat: number; lng: number; approximate: boolean };
  accuracyM: number | null;
  placeName: string | null;
  category: Category;
  transportMode: TransportMode | null;
  visibility: Visibility;
  hideExactLocation: boolean;
  visitedAt: string;
  tags: string[];
  stats: { likes: number; comments: number; reshares: number };
  trail: { available: boolean; shared: boolean; distanceM: number | null; durationS: number | null };
  media: MediaItem[];
  likedByMe: boolean;
  isMine: boolean;
  createdAt: string;
  updatedAt: string;
}

/* ================================================================== */
/* Marks                                                                */
/* ================================================================== */

export interface MarksMeta {
  categories: Category[];
  transportModes: TransportMode[];
  visibilities: Visibility[];
  limits: { title: number; description: number; tags: number; trailPointsPerRequest: number; marksPerDay: number; photosPerMark: number };
}

export interface CreateMarkInput {
  title: string;
  description?: string;
  location: Coordinate;
  placeName?: string;
  category?: Category;
  transportMode?: TransportMode;
  visibility?: Visibility;
  hideExactLocation?: boolean;
  shareTrail?: boolean;
  visitedAt?: string;
  tags?: string[];
  trail?: { points: TrailPoint[] };
}

export interface UpdateMarkInput {
  title?: string;
  description?: string | null;
  location?: Coordinate;
  placeName?: string | null;
  category?: Category;
  transportMode?: TransportMode | null;
  visibility?: Visibility;
  hideExactLocation?: boolean;
  shareTrail?: boolean;
  visitedAt?: string;
  tags?: string[];
}

export type MineParams = PageParams & { category?: Category; visibility?: Visibility; tag?: string; q?: string; trash?: boolean };
export type NearbyParams = { lat: number; lng: number; radius?: number; category?: Category; limit?: number };
export type SearchParams = PageParams & { q: string; category?: Category; tag?: string };
export type BBox = { minLat: number; minLng: number; maxLat: number; maxLng: number; limit?: number };

export interface NearbyMark extends PublicMark {
  distanceM: number;
}
export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  title: string;
  category: string;
  visibility: string;
  ownerUsername: string;
  thumbUrl: string | null;
}
export interface MarkStats {
  totals: {
    marks: number;
    public: number;
    friends: number;
    private: number;
    trailDistanceM: number;
    likesReceived: number;
    commentsReceived: number;
    firstVisit: string | null;
    lastVisit: string | null;
  };
  byCategory: Array<{ category: string; n: number }>;
  perMonth: Array<{ month: string; n: number }>;
  topTags: Array<{ tag: string; n: number }>;
}
export interface TrailResponse {
  trail: { type: "LineString"; coordinates: Array<[number, number]> };
  distanceM: number | null;
  durationS: number | null;
}
export interface ShareLink {
  id: string;
  token: string;
  url: string;
  expiresAt: string;
}
export interface ShareItem {
  id: string;
  expiresAt: string;
  revokedAt: string | null;
  views: number;
  createdAt: string;
  active: boolean;
}

export const marksApi = {
  meta: () => apiRequest<MarksMeta>("/marks/meta"),
  mine: (params: MineParams = {}) => apiRequest<Page<PublicMark>>("/marks/mine", { ...A, query: params }),
  nearby: (params: NearbyParams) => apiRequest<{ items: NearbyMark[] }>("/marks/nearby", { ...A, query: params }),
  map: (box: BBox) => apiRequest<{ items: MapPin[] }>("/marks/map", { ...A, query: box }),
  search: (params: SearchParams) => apiRequest<Page<PublicMark>>("/marks/search", { ...A, query: params }),
  memoriesToday: () => apiRequest<{ items: Array<PublicMark & { yearsAgo: number }> }>("/marks/memories/today", A),
  statsMe: () => apiRequest<MarkStats>("/marks/stats/me", A),
  byUser: (userId: string, params: PageParams = {}) => apiRequest<Page<PublicMark>>(`/marks/by-user/${userId}`, { ...A, query: params }),
  shared: (token: string) => apiRequest<{ mark: PublicMark; shared: boolean }>(`/marks/shared/${token}`, A),

  create: (input: CreateMarkInput) => apiRequest<{ mark: PublicMark }>("/marks", { ...A, method: "POST", body: input }),
  bulk: (input: { ids: string[]; action: "delete" | "restore" | "set_visibility"; visibility?: Visibility }) =>
    apiRequest<{ updated: number }>("/marks/bulk", { ...A, method: "POST", body: input }),
  get: (id: string) => apiRequest<{ mark: PublicMark }>(`/marks/${id}`, A),
  update: (id: string, patch: UpdateMarkInput) => apiRequest<{ mark: PublicMark }>(`/marks/${id}`, { ...A, method: "PATCH", body: patch }),
  remove: (id: string) => apiRequest<void>(`/marks/${id}`, { ...A, method: "DELETE" }),
  restore: (id: string) => apiRequest<{ mark: PublicMark }>(`/marks/${id}/restore`, { ...A, method: "POST", body: {} }),
  removePermanently: (id: string) => apiRequest<void>(`/marks/${id}/permanent`, { ...A, method: "DELETE" }),

  trail: (id: string) => apiRequest<TrailResponse>(`/marks/${id}/trail`, A),
  putTrail: (id: string, points: TrailPoint[]) =>
    apiRequest<{ distanceM: number; durationS: number | null }>(`/marks/${id}/trail`, { ...A, method: "PUT", body: { points } }),
  appendTrail: (id: string, points: TrailPoint[]) =>
    apiRequest<{ distanceM: number }>(`/marks/${id}/trail/points`, { ...A, method: "POST", body: { points } }),
  deleteTrail: (id: string) => apiRequest<void>(`/marks/${id}/trail`, { ...A, method: "DELETE" }),

  createShare: (id: string, expiresInDays = 30) => apiRequest<ShareLink>(`/marks/${id}/shares`, { ...A, method: "POST", body: { expiresInDays } }),
  shares: (id: string) => apiRequest<{ items: ShareItem[] }>(`/marks/${id}/shares`, A),
  revokeShare: (id: string, shareId: string) => apiRequest<void>(`/marks/${id}/shares/${shareId}`, { ...A, method: "DELETE" }),
};

/* ================================================================== */
/* Media (photos)                                                       */
/* ================================================================== */

export interface MediaStatus {
  enabled: boolean;
  maxPhotosPerMark: number;
  maxBytes: number;
  allowedFormats: string[];
}
export interface SignResponse {
  uploadUrl: string;
  publicId: string;
  fields: Record<string, string | number>;
  expiresInSeconds: number;
}
export type UploadPurpose = "mark" | "avatar" | "hunt" | "checkpoint";
/** On the web: a File/Blob. On the phone: { uri, name, type } from expo-image-picker. */
export type UploadFile = object;
export interface UploadedFile {
  publicId: string;
  width?: number;
  height?: number;
  bytes?: number;
}
export interface AttachedMedia {
  id: string;
  url: string;
  caption: string | null;
  sortOrder: number;
}

export const mediaApi = {
  status: () => apiRequest<MediaStatus>("/media/status"),
  sign: (purpose: UploadPurpose = "mark") => apiRequest<SignResponse>("/media/sign", { ...A, method: "POST", body: { purpose } }),
  attach: (input: { markId: string; publicId: string; width?: number; height?: number; bytes?: number; caption?: string }) =>
    apiRequest<{ media: AttachedMedia }>("/media/attach", { ...A, method: "POST", body: input }),
  setAvatar: (publicId: string) => apiRequest<{ avatarUrl: string }>("/media/avatar", { ...A, method: "POST", body: { publicId } }),
  update: (mediaId: string, patch: { caption?: string | null; sortOrder?: number }) =>
    apiRequest<{ ok: boolean }>(`/media/${mediaId}`, { ...A, method: "PATCH", body: patch }),
  reorder: (markId: string, mediaIds: string[]) => apiRequest<{ ok: boolean }>("/media/reorder", { ...A, method: "POST", body: { markId, mediaIds } }),
  remove: (mediaId: string) => apiRequest<void>(`/media/${mediaId}`, { ...A, method: "DELETE" }),
};

/** Sends the picture straight to Cloudinary using the fields from mediaApi.sign(). */
export async function uploadToCloudinary(sign: SignResponse, file: UploadFile): Promise<UploadedFile> {
  const form = new FormData();
  for (const [key, value] of Object.entries(sign.fields)) form.append(key, String(value));
  form.append("file", file as never);

  let response: Response;
  try {
    response = await fetch(sign.uploadUrl, { method: "POST", body: form });
  } catch {
    throw new ApiError(0, "network_error", "The photo could not be uploaded. Check your connection and try again.");
  }
  const data = (await response.json().catch(() => ({}))) as {
    public_id?: string;
    width?: number;
    height?: number;
    bytes?: number;
    error?: { message?: string };
  };
  if (!response.ok || !data.public_id) {
    throw new ApiError(response.status, "upload_failed", data.error?.message ?? "The photo could not be uploaded.");
  }
  return { publicId: data.public_id, width: data.width, height: data.height, bytes: data.bytes };
}

/** Full flow: sign -> upload to Cloudinary -> attach to the mark. */
export async function uploadMarkPhoto(markId: string, file: UploadFile, caption?: string): Promise<AttachedMedia> {
  const sign = await mediaApi.sign("mark");
  const uploaded = await uploadToCloudinary(sign, file);
  const result = await mediaApi.attach({
    markId,
    publicId: uploaded.publicId,
    ...(uploaded.width ? { width: uploaded.width } : {}),
    ...(uploaded.height ? { height: uploaded.height } : {}),
    ...(uploaded.bytes ? { bytes: uploaded.bytes } : {}),
    ...(caption ? { caption } : {}),
  });
  return result.media;
}

/** Full flow for the profile picture. Returns the new avatar URL. */
export async function uploadAvatar(file: UploadFile): Promise<string> {
  const sign = await mediaApi.sign("avatar");
  const uploaded = await uploadToCloudinary(sign, file);
  return (await mediaApi.setAvatar(uploaded.publicId)).avatarUrl;
}

/** Uploads a hunt checkpoint proof photo and returns its publicId (pass it to huntsApi.found as photoPublicId). */
export async function uploadCheckpointPhoto(file: UploadFile): Promise<string> {
  const sign = await mediaApi.sign("checkpoint");
  return (await uploadToCloudinary(sign, file)).publicId;
}

/* ================================================================== */
/* Social                                                               */
/* ================================================================== */

export interface CommentItem {
  id: string;
  parentId: string | null;
  body: string;
  createdAt: string;
  replyCount: number;
  isMine: boolean;
  author: PersonSummary;
}
export interface FeedItem {
  id: string;
  activityAt: string;
  reshare: { by: { id: string; username: string | null; displayName: string | null }; caption: string | null } | null;
  mark: PublicMark;
}
export type ReportTarget = "user" | "mark" | "comment" | "media";

export const socialApi = {
  like: (markId: string) => apiRequest<{ liked: boolean; likes: number }>(`/social/marks/${markId}/like`, { ...A, method: "POST", body: {} }),
  unlike: (markId: string) => apiRequest<{ liked: boolean; likes: number }>(`/social/marks/${markId}/like`, { ...A, method: "DELETE" }),
  likes: (markId: string, params: PageParams = {}) => apiRequest<Page<PersonSummary>>(`/social/marks/${markId}/likes`, { ...A, query: params }),

  comments: (markId: string, params: PageParams & { parentId?: string } = {}) =>
    apiRequest<Page<CommentItem>>(`/social/marks/${markId}/comments`, { ...A, query: params }),
  addComment: (markId: string, body: string, parentId?: string) =>
    apiRequest<{ comment: { id: string; parentId: string | null; body: string; isMine: boolean } }>(`/social/marks/${markId}/comments`, {
      ...A,
      method: "POST",
      body: parentId ? { body, parentId } : { body },
    }),
  deleteComment: (commentId: string) => apiRequest<void>(`/social/comments/${commentId}`, { ...A, method: "DELETE" }),

  reshare: (markId: string, caption?: string) =>
    apiRequest<{ reshared: boolean; reshares: number }>(`/social/marks/${markId}/reshare`, { ...A, method: "POST", body: caption ? { caption } : {} }),
  unreshare: (markId: string) => apiRequest<{ reshared: boolean; reshares: number }>(`/social/marks/${markId}/reshare`, { ...A, method: "DELETE" }),
  reshares: (markId: string, params: PageParams = {}) =>
    apiRequest<Page<{ id: string; caption: string | null; username: string; displayName: string; avatarUrl: string | null }>>(
      `/social/marks/${markId}/reshares`,
      { ...A, query: params },
    ),

  follow: (userId: string) => apiRequest<{ status: "accepted" | "pending" }>(`/social/users/${userId}/follow`, { ...A, method: "POST", body: {} }),
  unfollow: (userId: string) => apiRequest<void>(`/social/users/${userId}/follow`, { ...A, method: "DELETE" }),
  followRequests: (params: PageParams = {}) => apiRequest<Page<PersonSummary>>("/social/follow-requests", { ...A, query: params }),
  acceptRequest: (userId: string) => apiRequest<{ ok: boolean }>(`/social/follow-requests/${userId}/accept`, { ...A, method: "POST", body: {} }),
  rejectRequest: (userId: string) => apiRequest<void>(`/social/follow-requests/${userId}`, { ...A, method: "DELETE" }),
  removeFollower: (userId: string) => apiRequest<void>(`/social/followers/${userId}`, { ...A, method: "DELETE" }),
  followers: (userId: string, params: PageParams = {}) => apiRequest<Page<PersonSummary>>(`/social/users/${userId}/followers`, { ...A, query: params }),
  following: (userId: string, params: PageParams = {}) => apiRequest<Page<PersonSummary>>(`/social/users/${userId}/following`, { ...A, query: params }),
  friends: (params: PageParams = {}) => apiRequest<Page<PersonSummary>>("/social/friends", { ...A, query: params }),

  block: (userId: string) => apiRequest<void>(`/social/users/${userId}/block`, { ...A, method: "POST", body: {} }),
  unblock: (userId: string) => apiRequest<void>(`/social/users/${userId}/block`, { ...A, method: "DELETE" }),
  blocks: () => apiRequest<{ items: Array<PersonSummary & { blockedAt: string }> }>("/social/blocks", A),

  report: (targetType: ReportTarget, targetId: string, reason: string) =>
    apiRequest<{ ok: boolean; message: string }>("/social/reports", { ...A, method: "POST", body: { targetType, targetId, reason } }),

  feed: (params: PageParams = {}) => apiRequest<Page<FeedItem>>("/social/feed", { ...A, query: params }),
};

/* ================================================================== */
/* Users                                                                */
/* ================================================================== */

export interface MyProfile {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  defaultVisibility: Visibility;
  followPolicy: "open" | "approval";
  locale: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  role: string;
  isAdmin: boolean;
  createdAt: string;
  counts: { marks: number; followers: number; following: number; unreadNotifications: number };
}
export interface PublicProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  followPolicy: "open" | "approval";
  joinedAt: string;
  isMe: boolean;
  counts: { publicMarks: number; followers: number; following: number };
  relationship: { iFollow: boolean; iRequested: boolean; followsMe: boolean; isFriend: boolean; iBlocked: boolean };
}
export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}
export interface SessionItem {
  id: string;
  device: string | null;
  ipHint: string | null;
  lastActive: string;
}
export type HelpKind = "lost" | "directions" | "medical" | "safety";
export interface EmergencyContact {
  id: string;
  name: string;
  relationship: string | null;
  phone: string | null;
  email: string | null;
  linkedUsername: string | null;
  notifyKinds: HelpKind[];
  createdAt: string;
}
export interface ContactInput {
  name: string;
  relationship?: string;
  phone?: string;
  email?: string;
  linkedUsername?: string;
  notifyKinds?: HelpKind[];
}
export interface HelperSettings {
  enabled: boolean;
  radiusM: number;
  medicalTrained: boolean;
  lastSeenAt?: string | null;
}

export const usersApi = {
  me: () => apiRequest<{ user: MyProfile }>("/users/me", A),
  updateMe: (patch: { displayName?: string; bio?: string | null; defaultVisibility?: Visibility; followPolicy?: "open" | "approval"; locale?: string }) =>
    apiRequest<{ ok: boolean }>("/users/me", { ...A, method: "PATCH", body: patch }),
  search: (q: string) => apiRequest<{ items: PersonSummary[] }>("/users/search", { ...A, query: { q } }),
  profile: (username: string) => apiRequest<{ user: PublicProfile }>(`/users/${username}`, A),

  notifications: (params: PageParams & { unreadOnly?: boolean } = {}) => apiRequest<Page<NotificationItem>>("/users/me/notifications", { ...A, query: params }),
  unreadCount: () => apiRequest<{ unread: number }>("/users/me/notifications/unread-count", A),
  markRead: (input: { ids?: string[]; all?: boolean }) => apiRequest<{ updated: number }>("/users/me/notifications/read", { ...A, method: "POST", body: input }),
  deleteNotification: (id: string) => apiRequest<void>(`/users/me/notifications/${id}`, { ...A, method: "DELETE" }),
  registerPushToken: (input: { token: string; platform: "ios" | "android" | "web" }) =>
    apiRequest<void>("/users/me/push-tokens", { ...A, method: "POST", body: input }),
  removePushToken: (token: string) => apiRequest<void>("/users/me/push-tokens", { ...A, method: "DELETE", body: { token } }),

  sessions: () => apiRequest<{ items: SessionItem[] }>("/users/me/sessions", A),
  revokeSession: (familyId: string) => apiRequest<void>(`/users/me/sessions/${familyId}`, { ...A, method: "DELETE" }),

  contacts: () => apiRequest<{ items: EmergencyContact[]; max: number }>("/users/me/emergency-contacts", A),
  addContact: (input: ContactInput) => apiRequest<{ contact: EmergencyContact }>("/users/me/emergency-contacts", { ...A, method: "POST", body: input }),
  updateContact: (id: string, patch: Partial<ContactInput>) =>
    apiRequest<{ contact: EmergencyContact }>(`/users/me/emergency-contacts/${id}`, { ...A, method: "PATCH", body: patch }),
  deleteContact: (id: string) => apiRequest<void>(`/users/me/emergency-contacts/${id}`, { ...A, method: "DELETE" }),

  helper: () => apiRequest<{ helper: HelperSettings }>("/users/me/helper", A),
  setHelper: (input: { enabled: boolean; radiusM?: number; medicalTrained?: boolean }) =>
    apiRequest<{ helper: HelperSettings }>("/users/me/helper", { ...A, method: "PUT", body: input }),
  helperLocation: (location: Coordinate) => apiRequest<void>("/users/me/helper/location", { ...A, method: "POST", body: location }),

  exportData: (password: string) => apiRequest<Record<string, unknown>>("/users/me/export", { ...A, method: "POST", body: { password } }),
  deleteAccount: (password: string) => apiRequest<void>("/users/me/delete", { ...A, method: "POST", body: { password, confirm: "DELETE" } }),
};

/* ================================================================== */
/* Hunts                                                                */
/* ================================================================== */

export interface HuntSummary {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  visibility: "open" | "invite_only";
  status: "draft" | "active" | "ended";
  revealMode: "sequential" | "free";
  startsAt: string | null;
  endsAt: string | null;
  maxPlayers: number | null;
  areaHint: { lat: number; lng: number; radiusM: number | null } | null;
  owner: { id: string; username: string; displayName: string };
  counts: { players: number; checkpoints: number };
  me: { role: string | null; status: string | null; isOwner: boolean; isManager: boolean };
  createdAt: string;
  joinCodeSet?: boolean;
}
export interface CreateHuntInput {
  title: string;
  description?: string;
  visibility?: "open" | "invite_only";
  revealMode?: "sequential" | "free";
  startsAt?: string;
  endsAt?: string;
  maxPlayers?: number;
  areaHint?: { lat: number; lng: number; radiusM: number };
}
export interface UpdateHuntInput {
  title?: string;
  description?: string | null;
  visibility?: "open" | "invite_only";
  revealMode?: "sequential" | "free";
  startsAt?: string | null;
  endsAt?: string | null;
  maxPlayers?: number | null;
  areaHint?: { lat: number; lng: number; radiusM: number } | null;
}
export interface CheckpointAdmin {
  id: string;
  order: number;
  title: string;
  clue: string;
  location: { lat: number; lng: number };
  radiusM: number;
  points: number;
  requiresPhoto: boolean;
  hasSecretCode: boolean;
}
export interface CheckpointInput {
  title: string;
  clue: string;
  location: { lat: number; lng: number };
  radiusM?: number;
  secretCode?: string;
  points?: number;
  requiresPhoto?: boolean;
}
export interface UnlockedCheckpoint {
  id: string;
  order: number;
  title: string;
  clue: string;
  radiusM: number;
  points: number;
  requiresPhoto: boolean;
  needsCode: boolean;
  found: boolean;
  foundAt: string | null;
  pointsAwarded: number | null;
}
export interface LockedCheckpoint {
  order: number;
  locked: true;
}
export interface PlayState {
  hunt: HuntSummary;
  progress: { found: number; total: number; points: number; completed: boolean };
  checkpoints: Array<UnlockedCheckpoint | LockedCheckpoint>;
}
export interface HuntMember extends PersonSummary {
  role: string;
  status: string;
  joinedAt: string;
  points: number;
}
export interface LeaderboardEntry extends PersonSummary {
  rank: number;
  points: number;
  found: number;
  lastFoundAt: string | null;
  isMe: boolean;
}
export interface HuntMessage {
  id: string;
  body: string;
  createdAt: string;
  isMine: boolean;
  author: PersonSummary;
}
export interface FoundResult {
  found: boolean;
  pointsAwarded: number;
  totalPoints: number;
  foundCount: number;
  total: number;
  completed: boolean;
}
export type DistanceBand = { band: "burning" | "hot" | "warm" | "cool" | "cold"; message: string };

export const huntsApi = {
  meta: () => apiRequest<{ limits: Record<string, number>; visibilities: string[]; revealModes: string[]; safetyNotice: string }>("/hunts/meta"),
  discover: (params: PageParams & { lat?: number; lng?: number; radius?: number } = {}) =>
    apiRequest<Page<HuntSummary>>("/hunts/discover", { ...A, query: params }),
  mine: (params: PageParams & { status?: "draft" | "active" | "ended"; role?: "owner" | "player" } = {}) =>
    apiRequest<Page<HuntSummary>>("/hunts/mine", { ...A, query: params }),
  invitations: () => apiRequest<{ items: HuntSummary[] }>("/hunts/invitations", A),

  create: (input: CreateHuntInput) => apiRequest<{ hunt: HuntSummary }>("/hunts", { ...A, method: "POST", body: input }),
  get: (id: string) => apiRequest<{ hunt: HuntSummary }>(`/hunts/${id}`, A),
  update: (id: string, patch: UpdateHuntInput) => apiRequest<{ hunt: HuntSummary }>(`/hunts/${id}`, { ...A, method: "PATCH", body: patch }),
  remove: (id: string) => apiRequest<void>(`/hunts/${id}`, { ...A, method: "DELETE" }),
  start: (id: string) => apiRequest<{ hunt: HuntSummary }>(`/hunts/${id}/start`, { ...A, method: "POST", body: {} }),
  end: (id: string) => apiRequest<{ hunt: HuntSummary }>(`/hunts/${id}/end`, { ...A, method: "POST", body: {} }),

  checkpoints: (id: string) => apiRequest<{ items: CheckpointAdmin[] }>(`/hunts/${id}/checkpoints`, A),
  addCheckpoint: (id: string, input: CheckpointInput) =>
    apiRequest<{ checkpoint: CheckpointAdmin }>(`/hunts/${id}/checkpoints`, { ...A, method: "POST", body: input }),
  updateCheckpoint: (id: string, cpId: string, patch: Partial<Omit<CheckpointInput, "secretCode">> & { secretCode?: string | null }) =>
    apiRequest<{ checkpoint: CheckpointAdmin }>(`/hunts/${id}/checkpoints/${cpId}`, { ...A, method: "PATCH", body: patch }),
  deleteCheckpoint: (id: string, cpId: string) => apiRequest<void>(`/hunts/${id}/checkpoints/${cpId}`, { ...A, method: "DELETE" }),
  reorderCheckpoints: (id: string, order: string[]) =>
    apiRequest<{ items: CheckpointAdmin[] }>(`/hunts/${id}/checkpoints/reorder`, { ...A, method: "POST", body: { order } }),

  join: (id: string, code?: string) => apiRequest<{ hunt: HuntSummary }>(`/hunts/${id}/join`, { ...A, method: "POST", body: code ? { code } : {} }),
  requestJoin: (id: string) => apiRequest<{ status: string }>(`/hunts/${id}/request-join`, { ...A, method: "POST", body: {} }),
  leave: (id: string) => apiRequest<void>(`/hunts/${id}/leave`, { ...A, method: "POST", body: {} }),
  invite: (id: string, username: string) => apiRequest<void>(`/hunts/${id}/invite`, { ...A, method: "POST", body: { username } }),
  acceptInvitation: (id: string) => apiRequest<{ hunt: HuntSummary }>(`/hunts/${id}/invitation/accept`, { ...A, method: "POST", body: {} }),
  declineInvitation: (id: string) => apiRequest<void>(`/hunts/${id}/invitation/decline`, { ...A, method: "POST", body: {} }),
  members: (id: string) => apiRequest<{ items: HuntMember[] }>(`/hunts/${id}/members`, A),
  approveMember: (id: string, userId: string) => apiRequest<void>(`/hunts/${id}/members/${userId}/approve`, { ...A, method: "POST", body: {} }),
  removeMember: (id: string, userId: string) => apiRequest<void>(`/hunts/${id}/members/${userId}/remove`, { ...A, method: "POST", body: {} }),
  setMemberRole: (id: string, userId: string, role: "organizer" | "player") =>
    apiRequest<void>(`/hunts/${id}/members/${userId}/role`, { ...A, method: "POST", body: { role } }),
  createJoinCode: (id: string) => apiRequest<{ code: string; note: string }>(`/hunts/${id}/join-code`, { ...A, method: "POST", body: {} }),
  deleteJoinCode: (id: string) => apiRequest<void>(`/hunts/${id}/join-code`, { ...A, method: "DELETE" }),
  announce: (id: string, body: string, title?: string) =>
    apiRequest<{ notified: number }>(`/hunts/${id}/announce`, { ...A, method: "POST", body: title ? { body, title } : { body } }),

  play: (id: string) => apiRequest<PlayState>(`/hunts/${id}/play`, A),
  hint: (id: string, cpId: string, at: { lat: number; lng: number }) =>
    apiRequest<DistanceBand>(`/hunts/${id}/checkpoints/${cpId}/hint`, { ...A, query: at }),
  found: (id: string, cpId: string, input: { location: Coordinate; code?: string; photoPublicId?: string }) =>
    apiRequest<FoundResult>(`/hunts/${id}/checkpoints/${cpId}/found`, { ...A, method: "POST", body: input }),
  leaderboard: (id: string) => apiRequest<{ total: number; items: LeaderboardEntry[] }>(`/hunts/${id}/leaderboard`, A),

  chat: (id: string, params: { after?: string | number; before?: string | number; limit?: number } = {}) =>
    apiRequest<{ items: HuntMessage[]; latestId: string | null }>(`/hunts/${id}/chat`, { ...A, query: params }),
  sendChat: (id: string, body: string) => apiRequest<{ message: { id: string; body: string; createdAt: string; isMine: boolean } }>(`/hunts/${id}/chat`, { ...A, method: "POST", body: { body } }),
  deleteChat: (id: string, messageId: string | number) => apiRequest<void>(`/hunts/${id}/chat/${messageId}`, { ...A, method: "DELETE" }),
};

/* ================================================================== */
/* Help ("I am lost")                                                   */
/* ================================================================== */

export interface EmergencyNumber {
  label: string;
  number: string;
}
export interface HelpRequestView {
  id: string;
  kind: HelpKind;
  message: string | null;
  status: "open" | "acknowledged" | "resolved" | "cancelled";
  createdAt: string;
  resolvedAt: string | null;
  locationUpdatedAt: string;
  huntId: string | null;
  person: { displayName: string } | null;
  location: { lat: number; lng: number; approximate: boolean };
  accuracyM: number | null;
  yourRole: "requester" | "contact" | "responder" | "helper";
  medical: boolean;
}
export interface HelpResponseItem {
  responderId: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  message: string | null;
  etaMinutes: number | null;
  accepted: boolean;
  medicalTrained: boolean;
  createdAt: string;
}
export interface NearbyAlert {
  id: string;
  kind: HelpKind;
  medical: boolean;
  message: string | null;
  status: string;
  createdAt: string;
  distance: string;
  location: { lat: number; lng: number; approximate: boolean };
  responses: number;
  iResponded: boolean;
}
export interface CreateHelpResult {
  request: { id: string; kind: HelpKind; status: string; createdAt: string };
  emergencyNumbers: EmergencyNumber[];
  advice: string[];
  notified: { contacts: number; helpers: number };
  contactsToReach: Array<{ name: string; phone: string }>;
}

export const helpApi = {
  numbers: () => apiRequest<{ emergencyNumbers: EmergencyNumber[]; advice: Record<string, string[]>; notice: string }>("/help/numbers"),
  create: (input: { kind: HelpKind; message?: string; location: Coordinate; huntId?: string }) =>
    apiRequest<CreateHelpResult>("/help/requests", { ...A, method: "POST", body: input }),
  mine: () =>
    apiRequest<{
      items: Array<{
        id: string;
        kind: HelpKind;
        status: string;
        message: string | null;
        notifiedContacts: number;
        notifiedHelpers: number;
        responses: number;
        createdAt: string;
        resolvedAt: string | null;
      }>;
    }>("/help/requests/mine", A),
  nearby: () => apiRequest<{ items: NearbyAlert[] }>("/help/nearby", A),
  contactAlerts: () =>
    apiRequest<{ items: Array<{ id: string; kind: HelpKind; status: string; message: string | null; person: string; createdAt: string }> }>(
      "/help/contacts/alerts",
      A,
    ),
  get: (id: string) =>
    apiRequest<{ request: HelpRequestView; responses: HelpResponseItem[]; emergencyNumbers: EmergencyNumber[] }>(`/help/requests/${id}`, A),
  updateLocation: (id: string, location: Coordinate) =>
    apiRequest<{ updated: boolean }>(`/help/requests/${id}/location`, { ...A, method: "POST", body: location }),
  cancel: (id: string) => apiRequest<{ status: string }>(`/help/requests/${id}/cancel`, { ...A, method: "POST", body: {} }),
  resolve: (id: string, note?: string) => apiRequest<{ status: string }>(`/help/requests/${id}/resolve`, { ...A, method: "POST", body: note ? { note } : {} }),
  respond: (id: string, input: { message?: string; etaMinutes?: number }) =>
    apiRequest<{ ok: boolean; request: HelpRequestView }>(`/help/requests/${id}/respond`, { ...A, method: "POST", body: input }),
  acceptResponder: (id: string, responderId: string) =>
    apiRequest<{ ok: boolean }>(`/help/requests/${id}/responses/${responderId}/accept`, { ...A, method: "POST", body: {} }),
};

/* ================================================================== */
/* AI assistant                                                         */
/* ================================================================== */

export type Language = "en" | "sw";
export interface AiStatus {
  available: boolean;
  dailyLimit: number;
  usedToday: number;
  remaining: number;
  features: string[];
}
export interface LostHelpResult {
  urgent: boolean;
  emergencyNumbers: EmergencyNumber[];
  steps: string[];
  aiGuidance: string | null;
  notice: string;
}

export const aiApi = {
  status: () => apiRequest<AiStatus>("/ai/status", A),
  caption: (input: { title?: string; notes?: string; placeName?: string; category?: Category; transportMode?: TransportMode; tone?: "friendly" | "calm" | "adventurous" | "funny" | "short"; language?: Language }) =>
    apiRequest<{ descriptions: string[]; tags: string[] }>("/ai/caption", { ...A, method: "POST", body: input }),
  placeTips: (input: { placeName: string; category?: Category; visitorNotes?: string; language?: Language }) =>
    apiRequest<{ text: string }>("/ai/place-tips", { ...A, method: "POST", body: input }),
  lostHelp: (input: { situation: string; environment?: "forest" | "mountain" | "city" | "beach" | "farmland" | "other"; timeOfDay?: "day" | "dusk" | "night"; batteryPercent?: number; injured?: boolean; language?: Language }) =>
    apiRequest<LostHelpResult>("/ai/lost-help", { ...A, method: "POST", body: input }),
  huntIdeas: (input: { theme: string; areaDescription?: string; count?: number; difficulty?: "easy" | "medium" | "hard"; language?: Language }) =>
    apiRequest<{ ideas: Array<{ title: string; clue: string; tip: string }> }>("/ai/hunt-ideas", { ...A, method: "POST", body: input }),
  tripPlan: (input: { place: string; days?: number; interests?: string[]; budget?: "low" | "medium" | "high"; language?: Language }) =>
    apiRequest<{ plan: string }>("/ai/trip-plan", { ...A, method: "POST", body: input }),
  markStory: (markId: string, input: { style?: "diary" | "social_post" | "short_story"; length?: "short" | "medium"; language?: Language } = {}) =>
    apiRequest<{ text: string }>(`/ai/marks/${markId}/story`, { ...A, method: "POST", body: input }),
  chat: (messages: Array<{ role: "user" | "assistant"; content: string }>, language: Language = "en") =>
    apiRequest<{ text: string }>("/ai/chat", { ...A, method: "POST", body: { messages, language } }),
};

/* ================================================================== */
/* Recommendations                                                      */
/* ================================================================== */

export interface SuggestedPerson extends PersonSummary {
  publicMarks: number;
  followers: number;
  reason: string;
}
export interface RecommendedHunt {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  revealMode: string;
  areaHint: { lat: number; lng: number; radiusM: number | null } | null;
  owner: { username: string; displayName: string };
  counts: { players: number; checkpoints: number };
}
export interface PopularPlace {
  name: string;
  category: string;
  marks: number;
  people: number;
  likes: number;
  location: { lat: number; lng: number };
}
export interface HomeFeed {
  forYou: PublicMark[];
  trending: PublicMark[];
  people: SuggestedPerson[];
  hunts: RecommendedHunt[];
}
export type NearPoint = { lat?: number; lng?: number };

export const recommendationsApi = {
  home: (at: NearPoint = {}) => apiRequest<HomeFeed>("/recommendations/home", { ...A, query: at }),
  forYou: (params: NearPoint & { limit?: number; offset?: number } = {}) =>
    apiRequest<{ items: PublicMark[]; nextOffset: number | null }>("/recommendations/for-you", { ...A, query: params }),
  trending: (limit = 10) => apiRequest<{ items: PublicMark[] }>("/recommendations/trending", { ...A, query: { limit } }),
  people: (limit = 10) => apiRequest<{ items: SuggestedPerson[] }>("/recommendations/people", { ...A, query: { limit } }),
  hunts: (at: NearPoint = {}) => apiRequest<{ items: RecommendedHunt[] }>("/recommendations/hunts", { ...A, query: at }),
  places: (params: { lat: number; lng: number; radius?: number; category?: Category; limit?: number }) =>
    apiRequest<{ items: PopularPlace[] }>("/recommendations/places", { ...A, query: params }),
  similar: (markId: string, limit = 10) => apiRequest<{ items: PublicMark[] }>(`/recommendations/similar/${markId}`, { ...A, query: { limit } }),
  categories: () => apiRequest<{ items: Array<{ category: Category; recentMarks: number }> }>("/recommendations/categories", A),
};

/* ================================================================== */
/* Admin (web admin panel)                                              */
/* ================================================================== */

export type AdminUserStatus = "active" | "suspended" | "banned" | "deleted";
export interface AdminUserRow {
  id: string;
  username: string;
  email: string;
  displayName: string;
  status: AdminUserStatus;
  role: string;
  rank: number;
  createdAt: string;
  lastLoginAt: string | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  marks: number;
  canManage: boolean;
}
export interface AdminUserDetail {
  user: Omit<AdminUserRow, "marks"> & {
    isAdmin: boolean;
    deletedAt: string | null;
    followPolicy: string;
    counts: Record<string, number>;
  };
  history: Array<{ action: string; by: string | null; role: string | null; details: Record<string, unknown>; at: string }>;
}
export interface AdminStats {
  users: { total: number; active: number; suspended: number; banned: number; deleted: number; new24h: number; new7d: number; active7d: number };
  marks: { total: number; public: number; new24h: number; moderated: number };
  engagement: { comments: number; likes: number; reshares: number; follows: number };
  hunts: { total: number; active: number; finds24h: number };
  safety: { openReports: number; activeHelpAlerts: number; helpAlerts24h: number };
  charts: {
    signupsPerDay: Array<{ day: string; n: number }>;
    marksPerDay: Array<{ day: string; n: number }>;
    marksByCategory: Array<{ category: string; n: number }>;
  };
}
export interface AdminRole {
  name: string;
  rank: number;
  isAdmin: boolean;
  description: string | null;
  permissions: string[];
  assignableByYou: boolean;
}
export interface ReportItem {
  id: string;
  targetType: ReportTarget;
  targetId: string;
  targetPreview: string | null;
  reason: string;
  status: "open" | "resolved" | "dismissed";
  reporter: string;
  handledBy: string | null;
  handledAt: string | null;
  openReportsForTarget: number;
  createdAt: string;
}
export interface AuditItem {
  id: string;
  action: string;
  actor: string | null;
  actorRole: string | null;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown>;
  ip: string | null;
  requestId: string | null;
  at: string;
}
export type Moderation = "ok" | "hidden" | "removed";

const reason = (text: string) => ({ reason: text });

export const adminApi = {
  stats: () => apiRequest<AdminStats>("/admin/stats", A),

  users: (params: PageParams & { q?: string; status?: AdminUserStatus; role?: string } = {}) =>
    apiRequest<Page<AdminUserRow>>("/admin/users", { ...A, query: params }),
  user: (id: string) => apiRequest<AdminUserDetail>(`/admin/users/${id}`, A),
  admins: () =>
    apiRequest<{ items: Array<{ id: string; username: string; displayName: string; status: string; role: string; rank: number; lastLoginAt: string | null; twoFactorEnabled: boolean }> }>(
      "/admin/admins",
      A,
    ),
  roles: () => apiRequest<{ items: AdminRole[] }>("/admin/roles", A),
  suspend: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/suspend`, { ...A, method: "POST", body: reason(why) }),
  unsuspend: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/unsuspend`, { ...A, method: "POST", body: reason(why) }),
  ban: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/ban`, { ...A, method: "POST", body: reason(why) }),
  unban: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/unban`, { ...A, method: "POST", body: reason(why) }),
  forceLogout: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/force-logout`, { ...A, method: "POST", body: reason(why) }),
  restoreUser: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/restore`, { ...A, method: "POST", body: reason(why) }),
  eraseUser: (id: string, why: string) => apiRequest<void>(`/admin/users/${id}/erase`, { ...A, method: "POST", body: { confirm: "ERASE", reason: why } }),
  changeRole: (id: string, role: "user" | "support" | "moderator" | "admin", why: string) =>
    apiRequest<{ ok: boolean; twoFactorSetupRequired: boolean }>(`/admin/users/${id}/role`, { ...A, method: "POST", body: { role, reason: why } }),

  reports: (params: PageParams & { status?: "open" | "resolved" | "dismissed"; targetType?: ReportTarget } = {}) =>
    apiRequest<Page<ReportItem>>("/admin/reports", { ...A, query: params }),
  report: (id: string) =>
    apiRequest<{ report: ReportItem; otherReportsForTarget: Array<{ id: string; reason: string; created_at: string; reporter: string }> }>(`/admin/reports/${id}`, A),
  handleReport: (id: string, input: { action: "resolve" | "dismiss"; note?: string; enforcement?: "none" | "hide_content" | "suspend_user" | "ban_user" }) =>
    apiRequest<{ ok: boolean }>(`/admin/reports/${id}/handle`, { ...A, method: "POST", body: input }),

  marks: (params: PageParams & { moderation?: Moderation; q?: string; owner?: string } = {}) =>
    apiRequest<
      Page<{ id: string; title: string; snippet: string | null; visibility: string; moderation: Moderation; owner: string; likes: number; comments: number; createdAt: string; inTrash: boolean }>
    >("/admin/marks", { ...A, query: params }),
  moderateMark: (id: string, status: Moderation, why: string) =>
    apiRequest<{ ok: boolean }>(`/admin/marks/${id}/moderate`, { ...A, method: "POST", body: { status, reason: why } }),
  removeComment: (id: string, why: string) => apiRequest<void>(`/admin/comments/${id}/remove`, { ...A, method: "POST", body: reason(why) }),
  hunts: (params: PageParams & { moderation?: Moderation; status?: "draft" | "active" | "ended"; q?: string } = {}) =>
    apiRequest<
      Page<{ id: string; title: string; visibility: string; status: string; moderation: Moderation; owner: string; players: number; checkpoints: number; createdAt: string }>
    >("/admin/hunts", { ...A, query: params }),
  moderateHunt: (id: string, status: Moderation, why: string) =>
    apiRequest<{ ok: boolean }>(`/admin/hunts/${id}/moderate`, { ...A, method: "POST", body: { status, reason: why } }),

  helpRequests: (params: { status?: "open" | "acknowledged" | "resolved" | "cancelled"; limit?: number } = {}) =>
    apiRequest<{
      items: Array<{
        id: string;
        kind: HelpKind;
        status: string;
        requester: string;
        notifiedContacts: number;
        notifiedHelpers: number;
        responses: number;
        approximateLocation: { lat: number; lng: number };
        createdAt: string;
        resolvedAt: string | null;
      }>;
    }>("/admin/help/requests", { ...A, query: params }),
  helpRequest: (id: string) =>
    apiRequest<{
      request: Record<string, unknown>;
      responses: Array<{ username: string; message: string | null; etaMinutes: number | null; accepted: boolean; at: string }>;
    }>(`/admin/help/requests/${id}`, A),

  audit: (params: { actor?: string; action?: string; targetType?: string; targetId?: string; before?: string | number; limit?: number } = {}) =>
    apiRequest<{ items: AuditItem[]; nextBefore: string | null }>("/admin/audit", { ...A, query: params }),

  settings: () => apiRequest<{ items: Array<{ key: string; value: unknown; updatedAt: string }> }>("/admin/settings", A),
  aiSettings: () =>
    apiRequest<{ settings: { enabled: boolean; dailyLimitPerUser: number }; keyConfigured: boolean; model: string }>("/admin/settings/ai", A),
  setAiSettings: (input: { enabled: boolean; dailyLimitPerUser: number }) =>
    apiRequest<{ settings: { enabled: boolean; dailyLimitPerUser: number } }>("/admin/settings/ai", { ...A, method: "PUT", body: input }),
  setAnnouncement: (input: { active: boolean; message: string; level: "info" | "warning" | "critical" }) =>
    apiRequest<{ announcement: { active: boolean; message: string; level: string } }>("/admin/settings/announcement", { ...A, method: "PUT", body: input }),
  runMaintenance: () => apiRequest<{ report: Record<string, number> }>("/admin/maintenance/run", { ...A, method: "POST", body: {} }),
};

/* ================================================================== */
/* Public meta                                                          */
/* ================================================================== */

export const metaApi = {
  announcement: () => apiRequest<{ active: boolean; message: string | null; level: "info" | "warning" | "critical" }>("/meta/announcement"),
  features: () => apiRequest<{ photos: boolean; ai: boolean; push: boolean; email: boolean; hunts: boolean; help: boolean }>("/meta/features"),
};

// File: web/src/lib/endpoints.ts (identical copy: mobile/src/lib/endpoints.ts)
// End of file