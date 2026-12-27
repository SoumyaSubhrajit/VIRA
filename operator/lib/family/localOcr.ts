import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const WIN_OCR_SCRIPT = `param([string]$ImagePath)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($op, $type) {
  $m = $asTaskGeneric.MakeGenericMethod($type)
  $t = $m.Invoke($null, @($op))
  $t.Wait()
  return $t.Result
}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { exit 0 }
$res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
if ($res.Lines.Count -gt 0) {
  ($res.Lines | ForEach-Object { $_.Text }) -join "\`n"
} else {
  $res.Text
}
`;

let ocrScriptReady: Promise<string> | null = null;

async function ensureWinOcrScript(): Promise<string> {
  if (!ocrScriptReady) {
    ocrScriptReady = (async () => {
      const scriptPath = path.join(os.tmpdir(), 'vera-win-ocr-v1.ps1');
      await fs.writeFile(scriptPath, WIN_OCR_SCRIPT, 'utf8');
      return scriptPath;
    })();
  }
  return ocrScriptReady;
}

function extForMime(mimeType: string): string {
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  return '.jpg';
}

/**
 * Extracts text from a scanned document image locally using Windows built-in WinRT OCR ($0).
 * Returns empty string on non-Windows hosts or unreadable images.
 */
export async function runLocalImageOcr(bytes: Buffer, mimeType: string): Promise<string> {
  if (process.platform !== 'win32' || bytes.byteLength === 0) return '';
  if (process.env.VERCEL === '1') return '';
  const openAiKey = process.env.OPENAI_API_KEY ?? '';
  if (openAiKey.startsWith('sk-mock-') || openAiKey.startsWith('sk-test')) return '';

  const tempImg = path.join(os.tmpdir(), `vera-ocr-${crypto.randomUUID()}${extForMime(mimeType)}`);
  try {
    const scriptPath = await ensureWinOcrScript();
    await fs.writeFile(tempImg, bytes);
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImagePath', tempImg],
      { timeout: 12_000, maxBuffer: 2 * 1024 * 1024 },
    );
    return String(stdout ?? '').trim();
  } catch {
    return '';
  } finally {
    await fs.unlink(tempImg).catch(() => undefined);
  }
}
