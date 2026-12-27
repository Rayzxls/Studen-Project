import sharp from "sharp";
import { validRewardImage } from "@/lib/reward/image-policy";
import { verifyMagicBytes } from "./verify";
import type { ProcessImageResult } from "./image";

// Both R2 and local QA must validate the bytes, not the filename or browser preview.
export async function prepareRewardImage(
  bytes: Buffer,
  mime: string,
  size: number
): Promise<
  { ok: true; image: ProcessImageResult } | { ok: false; reason: string }
> {
  if (bytes.length !== size || !validRewardImage(mime, size))
    return { ok: false, reason: "size_mismatch" };
  try {
    const verified = await verifyMagicBytes({ bytes, declaredMime: mime });
    if (!verified.ok) return verified;
    const source = sharp(bytes, {
      limitInputPixels: 40_000_000,
      failOn: "warning",
    })
      .rotate()
      .resize({
        width: 1024,
        height: 1024,
        fit: "inside",
        withoutEnlargement: true,
      });
    const png = verified.mime === "image/png";
    const output = await (
      png ? source.png() : source.jpeg({ quality: 88 })
    ).toBuffer();
    if (!validRewardImage(mime, output.length))
      return { ok: false, reason: "size_mismatch" };
    return {
      ok: true,
      image: {
        bytes: output,
        finalMime: verified.mime,
        finalExt: png ? "png" : "jpg",
      },
    };
  } catch {
    return { ok: false, reason: "reward_image_invalid" };
  }
}
