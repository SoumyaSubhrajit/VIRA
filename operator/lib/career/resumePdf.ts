import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { VERIFIED_RESUME, TRACK_TEMPLATES } from './resumeCore';
import type { JobTrack } from './jobRadar';

export interface ResumePdfInput {
  company: string;
  role: string;
  track: JobTrack;
  headline: string;
  summary: string;
  skillCategories: Array<{ label: string; items: string[] }>;
  leadBullets: string[];
  assocBullets: string[];
  internBullets?: string[];
  certifications?: string[];
}

/**
 * Normalizes Unicode punctuation to WinAnsi-safe ASCII so StandardFonts never throws.
 */
export function toWinAnsi(text: string): string {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const clean = toWinAnsi(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function generateTailoredResumePdf(input: ResumePdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612; // US Letter
  const pageHeight = 792;
  const marginX = 40;
  const topMargin = 38;
  const bottomMargin = 34;
  const contentWidth = pageWidth - marginX * 2;

  const ink = rgb(0.08, 0.1, 0.14);
  const muted = rgb(0.32, 0.36, 0.42);
  const accent = rgb(0.08, 0.36, 0.56);
  const ruleColor = rgb(0.8, 0.84, 0.88);

  let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - topMargin;

  const ensureSpace = (needed: number) => {
    if (y - needed < bottomMargin) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - topMargin;
    }
  };

  const drawWrapped = (
    text: string,
    opts: { font?: PDFFont; size?: number; color?: typeof ink; indent?: number; lineHeight?: number } = {},
  ) => {
    const font = opts.font ?? regular;
    const size = opts.size ?? 9.2;
    const lineHeight = opts.lineHeight ?? size * 1.32;
    const indent = opts.indent ?? 0;
    const lines = wrapLines(text, font, size, contentWidth - indent);
    for (const line of lines) {
      ensureSpace(lineHeight + 2);
      page.drawText(line, {
        x: marginX + indent,
        y,
        size,
        font,
        color: opts.color ?? ink,
      });
      y -= lineHeight;
    }
  };

  const drawSectionHeader = (title: string) => {
    ensureSpace(22);
    y -= 6;
    page.drawText(toWinAnsi(title.toUpperCase()), {
      x: marginX,
      y,
      size: 9.8,
      font: bold,
      color: accent,
    });
    y -= 4;
    page.drawLine({
      start: { x: marginX, y },
      end: { x: pageWidth - marginX, y },
      thickness: 0.75,
      color: ruleColor,
    });
    y -= 11;
  };

  const drawBullet = (text: string) => {
    const fontSize = 8.9;
    const lineHeight = 11.8;
    const clean = toWinAnsi(text);
    const lines = wrapLines(clean, regular, fontSize, contentWidth - 12);
    if (!lines.length) return;
    ensureSpace(lines.length * lineHeight + 2);
    page.drawText('-', { x: marginX + 2, y, size: fontSize, font: bold, color: accent });
    for (const line of lines) {
      page.drawText(line, { x: marginX + 12, y, size: fontSize, font: regular, color: ink });
      y -= lineHeight;
    }
    y -= 1.5;
  };

  // Header
  page.drawText(toWinAnsi(VERIFIED_RESUME.fullName), {
    x: marginX,
    y,
    size: 16.5,
    font: bold,
    color: ink,
  });
  y -= 15;

  drawWrapped(input.headline || TRACK_TEMPLATES[input.track].headline, {
    font: bold,
    size: 9.8,
    color: accent,
    lineHeight: 12.5,
  });

  const contactLine = `${VERIFIED_RESUME.location} | ${VERIFIED_RESUME.phone} | ${VERIFIED_RESUME.email}`;
  const linksLine = `${VERIFIED_RESUME.portfolio} | ${VERIFIED_RESUME.linkedin} | ${VERIFIED_RESUME.github}`;
  drawWrapped(contactLine, { size: 8.4, color: muted, lineHeight: 11 });
  drawWrapped(linksLine, { size: 8.4, color: muted, lineHeight: 11 });

  // Summary
  drawSectionHeader('Professional Summary');
  drawWrapped(input.summary, { size: 9, lineHeight: 12.2 });

  // Technical Skills
  drawSectionHeader('Technical Skills');
  const cats = input.skillCategories.length ? input.skillCategories : TRACK_TEMPLATES[input.track].skillCategories;
  for (const cat of cats) {
    const label = `${toWinAnsi(cat.label)}: `;
    const items = toWinAnsi(cat.items.join(', '));
    const fontSize = 8.7;
    const lineHeight = 11.4;
    const labelWidth = bold.widthOfTextAtSize(label, fontSize);
    const wrappedFirst = wrapLines(items, regular, fontSize, contentWidth - labelWidth);
    if (wrappedFirst.length <= 1) {
      ensureSpace(lineHeight + 2);
      page.drawText(label, { x: marginX, y, size: fontSize, font: bold, color: ink });
      if (wrappedFirst[0]) {
        page.drawText(wrappedFirst[0], { x: marginX + labelWidth, y, size: fontSize, font: regular, color: ink });
      }
      y -= lineHeight;
    } else {
      drawWrapped(`${label}${items}`, { size: fontSize, lineHeight });
    }
  }

  // Experience
  drawSectionHeader('Professional Experience');

  const drawRoleHeader = (roleTitle: string, company: string, periodLocation: string) => {
    ensureSpace(16);
    const left = `${toWinAnsi(roleTitle)} | ${toWinAnsi(company)}`;
    const right = toWinAnsi(periodLocation);
    page.drawText(left, { x: marginX, y, size: 9.6, font: bold, color: accent });
    const rw = regular.widthOfTextAtSize(right, 8.6);
    page.drawText(right, { x: pageWidth - marginX - rw, y, size: 8.6, font: regular, color: muted });
    y -= 13;
  };

  const leadExp = VERIFIED_RESUME.experiences[0];
  drawRoleHeader(leadExp.role, leadExp.company, `${leadExp.period} | ${leadExp.location}`);
  for (const b of input.leadBullets.length ? input.leadBullets : leadExp.bullets) {
    drawBullet(b);
  }
  y -= 3;

  const assocExp = VERIFIED_RESUME.experiences[1];
  drawRoleHeader(assocExp.role, assocExp.company, `${assocExp.period} | ${assocExp.location}`);
  for (const b of input.assocBullets.length ? input.assocBullets : assocExp.bullets) {
    drawBullet(b);
  }
  y -= 3;

  const internExp = VERIFIED_RESUME.experiences[2];
  drawRoleHeader(internExp.role, internExp.company, `${internExp.period} | ${internExp.location}`);
  for (const b of input.internBullets ?? internExp.bullets.slice(0, 2)) {
    drawBullet(b);
  }

  // Education
  drawSectionHeader('Education');
  ensureSpace(16);
  page.drawText(toWinAnsi(VERIFIED_RESUME.education.degree), { x: marginX, y, size: 9.2, font: bold, color: ink });
  const eduRight = toWinAnsi(VERIFIED_RESUME.education.period);
  const eduRw = regular.widthOfTextAtSize(eduRight, 8.6);
  page.drawText(eduRight, { x: pageWidth - marginX - eduRw, y, size: 8.6, font: regular, color: muted });
  y -= 11.5;
  drawWrapped(VERIFIED_RESUME.education.institution, { size: 8.7, color: muted, lineHeight: 11 });

  // Certifications & Technical Leadership
  drawSectionHeader('Certifications & Technical Leadership');
  for (const cert of input.certifications ?? VERIFIED_RESUME.certificationsAndLeadership) {
    drawBullet(cert);
  }

  doc.setTitle(`Soumya_Subhrajit_Bag_${toWinAnsi(input.company)}_${toWinAnsi(input.role)}`);
  doc.setAuthor(VERIFIED_RESUME.fullName);
  doc.setSubject(`Tailored ATS Resume for ${toWinAnsi(input.role)} at ${toWinAnsi(input.company)}`);

  return doc.save();
}
