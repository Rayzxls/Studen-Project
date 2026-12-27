// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PresignUploadSchema } from "@/lib/assignment/validation";
import sharp from "sharp";
import { prepareRewardImage } from "@/lib/storage/reward-image";

const image = {
  ownerType: "COURSE_REWARD_TIER",
  ownerId: "tier",
  declaredMime: "image/png",
  declaredSize: 5 * 1024 * 1024,
  originalFilename: "badge.png",
};

describe("reward image upload", () => {
  it("fits a real JPEG within 1024px while preserving its aspect ratio", async () => {
    const input = await sharp({
      create: { width: 2048, height: 1024, channels: 3, background: "blue" },
    })
      .jpeg()
      .toBuffer();
    const result = await prepareRewardImage(input, "image/jpeg", input.length);
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(await sharp(result.image.bytes).metadata()).toMatchObject({
        format: "jpeg",
        width: 1024,
        height: 512,
      });
  });
  it("checks the real bytes and strips metadata before permanent storage", async () => {
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "red" },
    })
      .png()
      .withMetadata()
      .toBuffer();
    const checked = await prepareRewardImage(png, "image/png", png.length);
    expect(checked.ok).toBe(true);
    if (checked.ok)
      expect(
        (await sharp(checked.image.bytes).metadata()).exif
      ).toBeUndefined();
    expect((await prepareRewardImage(png, "image/jpeg", png.length)).ok).toBe(
      false
    );
    expect(
      (await prepareRewardImage(png, "image/png", png.length + 1)).ok
    ).toBe(false);
    expect(
      (await prepareRewardImage(png.subarray(0, 30), "image/png", 30)).ok
    ).toBe(false);
    expect(
      (await prepareRewardImage(Buffer.alloc(5242881), "image/png", 5242881)).ok
    ).toBe(false);
  });
  it("allows JPEG and PNG up to 5 MiB, without changing worksheet limits", () => {
    const accepts = (changes: Partial<typeof image>) =>
      PresignUploadSchema.safeParse({ ...image, ...changes }).success;
    expect(accepts({})).toBe(true);
    expect(accepts({ declaredMime: "image/jpeg" })).toBe(true);
    expect(accepts({ declaredMime: "image/webp" })).toBe(false);
    expect(accepts({ declaredSize: image.declaredSize + 1 })).toBe(false);
    expect(accepts({ declaredSize: 0 })).toBe(false);
    expect(
      accepts({
        ownerType: "ASSIGNMENT",
        declaredMime: "application/pdf",
        declaredSize: 10 * 1024 * 1024,
      })
    ).toBe(true);
  });
});
