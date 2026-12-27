async function post(path: string, payload: Record<string, unknown>) {
  const response = await fetch("/api/storage/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("reward_upload_failed");
  return response.json();
}
export async function uploadRewardImage(file: File, ownerId: string) {
  const originalFilename = file.name;
  const { uploadUrl, commitToken } = await post("presign", {
    ownerType: "COURSE_REWARD_TIER",
    ownerId,
    declaredMime: file.type,
    declaredSize: file.size,
    originalFilename,
  });
  if (!uploadUrl || !commitToken) throw new Error("presign_failed");
  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "content-type": file.type },
    body: file,
  });
  if (!put.ok) throw new Error("upload_failed");
  const { fileId } = await post("commit", { commitToken, originalFilename });
  if (typeof fileId !== "string" || !fileId) throw new Error("commit_failed");
  return { fileId, ownerId };
}
