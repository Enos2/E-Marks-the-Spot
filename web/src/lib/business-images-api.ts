/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/business-images-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed calls for the logos and photos of business listings (Places), including the upload itself, and for the moderators' picture queue.
 *
 * DETAILED EXPLANATION:
 *   PUBLIC (no sign-in): logos(ids) gives the approved logos for a list of listings; bySlug(slug) gives one public listing's approved logo and photos.
 *   OWNER: mine(businessId), attach(), remove(); uploadBusinessImage(businessId, kind, file) does the whole upload: ask the server for a signed upload (the existing signed flow), send the picture
 *   straight to Cloudinary, then tell the server it is done. The picture then waits for a moderator.
 *   MODERATORS (content.moderate): adminBusinessImagesApi.pending(), review(), approveAll().
 *   Separate from lib/endpoints.ts on purpose; an identical copy goes to the mobile app later. Types used as query objects must be "type" aliases.
 *
 * CONNECTS TO: lib/api.ts, lib/endpoints.ts (uploadToCloudinary, SignResponse), server/src/modules/business/business-images.ts.
 */
import { apiRequest } from "./api";
import { uploadToCloudinary, type SignResponse } from "./endpoints";

const A = { auth: true } as const;

export type ImageKind = "logo" | "photo";

export interface BusinessImage {
  id: string;
  url: string;
  kind: ImageKind;
  status: "pending" | "approved";
}

export interface PublicImages {
  logo: string | null;
  photos: Array<{ id: string; url: string }>;
}

export interface PendingImage {
  id: string;
  url: string;
  kind: ImageKind;
  businessId: string;
  businessName: string;
  ownerUsername: string;
  createdAt: string;
}

export const businessImagesApi = {
  logos: (ids: string[]) => apiRequest<{ logos: Record<string, string> }>("/business-images/logos", { query: { ids: ids.join(",") } }),
  bySlug: (slug: string) => apiRequest<PublicImages>(`/business-images/by-slug/${slug}`),
  mine: (businessId: string) => apiRequest<{ items: BusinessImage[] }>(`/business-images/mine/${businessId}`, A),
  attach: (businessId: string, body: { publicId: string; kind: ImageKind; width?: number; height?: number }) =>
    apiRequest<{ id: string; message: string }>(`/business-images/mine/${businessId}`, { ...A, method: "POST", body }),
  remove: (businessId: string, imageId: string) => apiRequest<{ removed: boolean }>(`/business-images/mine/${businessId}/${imageId}`, { ...A, method: "DELETE" }),
};

export const adminBusinessImagesApi = {
  pending: () => apiRequest<{ items: PendingImage[] }>("/admin/business-images/pending", A),
  review: (imageId: string, decision: { decision: "approve" } | { decision: "reject"; reason: string }) =>
    apiRequest<{ status: string }>(`/admin/business-images/${imageId}/review`, { ...A, method: "POST", body: decision }),
  approveAll: (businessId: string) => apiRequest<{ approved: number }>(`/admin/business-images/business/${businessId}/approve-all`, { ...A, method: "POST" }),
};

/** Business pictures use the existing signed-upload flow (purpose "hunt"): see server/src/modules/business/business-images.ts. */
export async function uploadBusinessImage(businessId: string, kind: ImageKind, file: File): Promise<void> {
  const sign = await apiRequest<SignResponse>("/media/sign", { ...A, method: "POST", body: { purpose: "hunt" } });
  const uploaded = await uploadToCloudinary(sign, file);
  await businessImagesApi.attach(businessId, {
    publicId: uploaded.publicId,
    kind,
    ...(uploaded.width ? { width: uploaded.width } : {}),
    ...(uploaded.height ? { height: uploaded.height } : {}),
  });
}

// File: web/src/lib/business-images-api.ts
// End of file