// lib/image.ts — 图片处理（EXIF 方向校正 + 宽高读取 + 可选缩小压缩）
// sharp 为可选依赖：未安装或处理失败时原样返回，不阻塞上传
export interface NormalizedImage {
  buffer: Buffer;
  width?: number;
  height?: number;
}

export interface NormalizeImageOptions {
  /** 缩放到该最大边长以内 保持比例不放大 */
  maxDimension?: number;
  /** 目标体积上限 超出时降低质量或继续缩小 */
  maxBytes?: number;
}

export async function normalizeImage(
  buffer: Buffer,
  options: NormalizeImageOptions = {}
): Promise<NormalizedImage> {
  try {
    // 运行时动态加载，未安装 sharp 时直接跳过（不写死依赖）
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mod: any = await import(/* webpackIgnore: true */ 'sharp' as string);
    const sharp = mod?.default ?? mod;
    if (typeof sharp !== 'function') return { buffer };

    const meta = await sharp(buffer, { failOn: 'none' }).metadata();
    const width = meta?.width;
    const height = meta?.height;
    // GIF 动画无法用 sharp 重新编码（会退化为单帧 PNG，动图变静止图），且 GIF 不带 EXIF 方向信息，
    // 直接原样返回，只读取宽高
    if (meta?.format === 'gif') return { buffer, width, height };
    // 只对 png / jpeg / webp 重编码 保证输出格式与文件名扩展名一致
    const format =
      meta?.format === 'png' || meta?.format === 'jpeg' || meta?.format === 'webp'
        ? (meta.format as 'png' | 'jpeg' | 'webp')
        : null;
    const orientation = meta?.orientation ?? 1;
    const maxDimension = options.maxDimension ?? 0;
    const maxBytes = options.maxBytes ?? 0;
    const needsResize =
      format !== null &&
      maxDimension > 0 &&
      ((width ?? 0) > maxDimension || (height ?? 0) > maxDimension);
    const needsShrinkBySize = format !== null && maxBytes > 0 && buffer.length > maxBytes;

    // 没有 EXIF 方向角度且无需缩小 / 压缩时原样返回 避免二次有损压缩
    if (!format || (!needsResize && !needsShrinkBySize && orientation === 1)) {
      return { buffer, width, height };
    }

    const encode = (
      pipeline: unknown,
      quality: number
    ) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p = pipeline as any;
      if (format === 'png') return p.png({ compressionLevel: 9, palette: true });
      if (format === 'jpeg') return p.jpeg({ quality, mozjpeg: true });
      return p.webp({ quality });
    };

    let targetDim =
      maxDimension > 0
        ? maxDimension
        : Math.max(width ?? 0, height ?? 0) || 0;

    // 最多尝试 4 轮：先降质量 仍超出目标体积则继续缩小尺寸
    for (let round = 0; round < 4; round++) {
      const resizeThisRound =
        targetDim > 0 && (needsResize || needsShrinkBySize || round > 0);
      for (const quality of [85, 75, 60]) {
        let pipeline = sharp(buffer, { failOn: 'none' }).rotate();
        if (resizeThisRound) {
          pipeline = pipeline.resize({
            width: targetDim,
            height: targetDim,
            fit: 'inside',
            withoutEnlargement: true,
          });
        }
        const result: {
          data: Buffer;
          info?: { width?: number; height?: number };
        } = await encode(pipeline, quality).toBuffer({ resolveWithObject: true });
        if (!maxBytes || result.data.length <= maxBytes) {
          return {
            buffer: result.data,
            width: result.info?.width ?? width,
            height: result.info?.height ?? height,
          };
        }
      }
      if (targetDim <= 0) break;
      targetDim = Math.max(64, Math.floor(targetDim / 2));
    }

    // 所有尝试仍超出体积：返回最后一次结果 由调用方决定是否拒绝
    let lastPipeline = sharp(buffer, { failOn: 'none' }).rotate();
    if (targetDim > 0) {
      lastPipeline = lastPipeline.resize({
        width: targetDim,
        height: targetDim,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
    const last: {
      data: Buffer;
      info?: { width?: number; height?: number };
    } = await encode(lastPipeline, 60).toBuffer({ resolveWithObject: true });
    return {
      buffer: last.data,
      width: last.info?.width ?? width,
      height: last.info?.height ?? height,
    };
  } catch {
    // sharp 未安装 / 格式不支持：安静跳过
    return { buffer };
  }
}
