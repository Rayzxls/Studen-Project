export const REWARD_IMAGE_LIMIT = 5 * 1024 * 1024;
export function validRewardImage(mime: string, size: number) {
  return (
    (mime === "image/png" || mime === "image/jpeg") &&
    Number.isInteger(size) &&
    size > 0 &&
    size <= REWARD_IMAGE_LIMIT
  );
}

export function isRewardDraftId(id: string, courseId: string) {
  return (
    id.length <= 64 &&
    id.startsWith(courseId + "_d_") &&
    /^[a-z0-9]{24}$/.test(id.slice(courseId.length + 3))
  );
}
