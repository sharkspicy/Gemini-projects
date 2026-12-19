import fs from 'node:fs';
import path from 'node:path';

export interface OcrResult {
  text: string;
  confidence: number | null;
  engine: string;
  warning?: string;
}

let ocrInstance: any = null;
let ocrInitError: string | null = null;

async function getOcrEngine(): Promise<any> {
  if (ocrInstance) return ocrInstance;
  if (ocrInitError) throw new Error(ocrInitError);

  try {
    const mod: any = await import('@gutenye/ocr-node');
    const Ocr = mod.default || mod;
    ocrInstance = await Ocr.create();
    return ocrInstance;
  } catch (err: any) {
    const msg = err?.message || '本地 PaddleOCR 引擎初始化失败';
    ocrInitError = msg;
    throw new Error(msg);
  }
}

/**
 * 本地离线中文 OCR（基于 PaddleOCR ONNX / @gutenye/ocr-node）
 * 按检测框坐标 (top, left) 还原中文简历阅读顺序
 */
export async function runLocalOcr(imagePath: string): Promise<OcrResult> {
  if (!fs.existsSync(imagePath)) {
    return { text: '', confidence: null, engine: 'none', warning: '图片文件不存在' };
  }

  try {
    const ocr = await getOcrEngine();
    const rawResult: any = await ocr.detect(imagePath);
    const lines: Array<{ text: string; mean?: number; score?: number; box?: number[][] }> =
      Array.isArray(rawResult)
        ? rawResult
        : Array.isArray(rawResult?.texts)
          ? rawResult.texts
          : [];

    if (lines.length === 0) {
      return { text: '', confidence: 0, engine: 'paddle-onnx', warning: '未识别到文字，请人工复核原图' };
    }

    // 按 Y 坐标分行，同行按 X 坐标排序
    const enriched = lines.map((item) => {
      const box = item.box || [];
      const top = box.length >= 1 ? box[0][1] : 0;
      const left = box.length >= 1 ? box[0][0] : 0;
      const score = typeof item.mean === 'number' ? item.mean : typeof item.score === 'number' ? item.score : 0.85;
      return { text: (item.text || '').trim(), top, left, score };
    }).filter((x) => x.text.length > 0);

    enriched.sort((a, b) => {
      if (Math.abs(a.top - b.top) < 14) return a.left - b.left;
      return a.top - b.top;
    });

    const groupedLines: string[] = [];
    let currentLine: string[] = [];
    let lastTop: number | null = null;

    for (const item of enriched) {
      if (lastTop === null || Math.abs(item.top - lastTop) < 14) {
        currentLine.push(item.text);
      } else {
        groupedLines.push(currentLine.join('  '));
        currentLine = [item.text];
      }
      lastTop = item.top;
    }
    if (currentLine.length > 0) groupedLines.push(currentLine.join('  '));

    const avgConf =
      enriched.length > 0
        ? Math.round((enriched.reduce((s, i) => s + i.score, 0) / enriched.length) * 100) / 100
        : 0;

    return {
      text: groupedLines.join('\n'),
      confidence: avgConf,
      engine: 'paddle-onnx',
    };
  } catch (err: any) {
    return {
      text: '',
      confidence: null,
      engine: 'paddle-onnx-unavailable',
      warning: `本地 OCR 识别异常（${err?.message || '未知错误'}），已转入人工复核，可直接对照左侧原图录入。`,
    };
  }
}

export function isImageFile(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  return ['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(ext);
}
