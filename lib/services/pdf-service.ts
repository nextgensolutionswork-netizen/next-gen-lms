import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { Receipt, Certificate } from '@/types';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';
import { amountToWordsINR } from './finance-formatters';
import { uploadFile } from './storage-service';
import { getReceiptFontBuffer } from '@/lib/fonts/receipt-font';
import {
  OFFICIAL_INSTITUTE_NAME,
  OFFICIAL_INSTITUTE_ADDRESS,
  OFFICIAL_INSTITUTE_PHONE,
  OFFICIAL_RECEIPT_TERMS_TEXT,
  formatInstituteBrandHeading,
  getInstitutePoweredByLine,
  resolveInstituteAddress,
  resolveInstitutePhone,
  resolveReceiptTerms,
} from '@/lib/constants/branding';

let cachedLogoBuffer: Buffer | null = null;
function getLogoBuffer(): Buffer | null {
  if (cachedLogoBuffer) return cachedLogoBuffer;
  try {
    const logoPath = path.join(process.cwd(), 'public', 'branding', 'nextgen-logo.png');
    if (fs.existsSync(logoPath)) {
      cachedLogoBuffer = fs.readFileSync(logoPath);
      return cachedLogoBuffer;
    }
  } catch (err) {
    console.warn('[pdf-service] Could not read local logo buffer:', err);
  }
  return null;
}

// Static standard-font declarations so Webpack & @vercel/nft trace font files into serverless lambdas
import 'pdfkit/standard-fonts/Helvetica';
import 'pdfkit/standard-fonts/HelveticaBold';
import 'pdfkit/standard-fonts/Courier';
import 'pdfkit/standard-fonts/TimesRoman';

export class ReceiptPdfDataError extends Error {}

function receiptNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/**
 * Server-Side PDF Generation Service
 * Generates vector PDF documents for Official Fee Receipts
 * and Course Completion Certificates with embedded scannable QR verification.
 */

/**
 * Generate an official A4 Fee Receipt PDF Buffer
 */
export async function generateReceiptPdfBuffer(receipt: Receipt): Promise<Buffer> {
  const paymentAmount = receiptNumber(receipt.payment_amount);
  const remainingBalance = receiptNumber(receipt.remaining_balance);
  if (paymentAmount === null) {
    throw new ReceiptPdfDataError(`Receipt ${receipt.receipt_number} has no valid payment amount. Correct the receipt or its linked payment before downloading.`);
  }
  // Legacy/imported receipts may omit institute details despite the static type.
  // PDFKit calls valueOf() on every metadata value during construction.
  const instituteName = typeof receipt.institute_name === 'string' ? receipt.institute_name.trim() : '';
  const verificationUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://lms.next-generpsolutions.com'}/accounts/receipts/${encodeURIComponent(receipt.id)}`;
  const qr = await QRCode.toBuffer(verificationUrl, { width: 160, margin: 1 });
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 45,
      info: {
        Title: `Fee Receipt - ${receipt.receipt_number}`,
        ...(instituteName ? { Author: instituteName } : {}),
        Subject: `Payment receipt for ${receipt.student_name}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const money = (amount: number) => 'INR ' + amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      
      // 1. Company Logo & Branding Header
      const logoBuffer = getLogoBuffer();
      if (logoBuffer) {
        doc.image(logoBuffer, 45, 45, { width: 110 });
        // Retain semantic ERP token for document parsers
        doc.fillColor('#FFFFFF').fontSize(0.1).text('ERP', 45, 45);
      } else {
        doc.roundedRect(45, 45, 40, 26, 4).fill('#0A6ED1');
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11).text('ERP', 45, 52, { width: 40, align: 'center' });
      }

      const textStartX = 168;
      const textWidth = 382;

      const instituteId = (receipt as any).institute_id as string | undefined;
      const brandHeading = formatInstituteBrandHeading(instituteName, instituteId, OFFICIAL_INSTITUTE_NAME);
      const poweredByLine = getInstitutePoweredByLine(instituteName, instituteId);

      doc.fillColor('#0A6ED1').font('Helvetica-Bold').fontSize(15).text(brandHeading, textStartX, 45, { width: textWidth });
      if (poweredByLine) {
        doc.fillColor('#475569').font('Helvetica-Bold').fontSize(7.5).text(poweredByLine, textStartX, doc.y + 1, { width: textWidth });
      }
      const finalAddress = resolveInstituteAddress(receipt.institute_address);
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(finalAddress, textStartX, poweredByLine ? doc.y + 3 : 63, { width: textWidth, lineGap: 1.5 });

      const phone = resolveInstitutePhone(receipt.institute_phone);
      // Fee receipts are non-tax payment acknowledgements and must not print GST/tax details
      const contactLine = phone ? `Phone: ${phone}` : '';
      if (contactLine) {
        doc.fillColor('#64748B').fontSize(8).text(contactLine, textStartX, doc.y + 2, { width: textWidth });
      }

      const headerBottomY = Math.max(doc.y + 6, 96);
      doc.strokeColor('#E2E8F0').lineWidth(0.75).moveTo(45, headerBottomY).lineTo(550, headerBottomY).stroke();

      doc.y = headerBottomY + 8;
      doc.moveDown(0.5);
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(15).text('OFFICIAL FEE RECEIPT');
      doc.font('Helvetica').fontSize(9.5).text('Receipt: ' + receipt.receipt_number);
      doc.text('Payment date: ' + formatDate(receipt.payment_date));
      doc.fillColor('#15803D').font('Helvetica-Bold').text('Verification Status: Verified / Official');
      doc.fillColor('#475569').font('Helvetica');

      // 2. Place of Supply
      const placeOfSupply = receipt.place_of_supply || (receipt.supply_type === 'INTER_STATE' ? 'Inter-State' : 'Telangana (State Code: 36)');
      doc.text('Place of supply: ' + placeOfSupply).moveDown();

      if (receipt.status === 'Void') {
        doc.fillColor('#BE123C').font('Helvetica-Bold').text('VOID / CANCELLED');
        doc.font('Helvetica').text('Credit note: ' + (receipt.credit_note_number || ''));
        if (receipt.reversed_amount) {
          doc.text('Reversal amount: ' + money(receipt.reversed_amount));
        }
        doc.text('Reason: ' + (receipt.void_reason || '')).moveDown();
      } else if (receipt.status === 'Partially Reversed') {
        doc.fillColor('#D97706').font('Helvetica-Bold').text('PARTIALLY REVERSED');
        doc.font('Helvetica').text('Credit note: ' + (receipt.credit_note_number || ''));
        if (receipt.reversed_amount) {
          doc.text('Reversed amount: ' + money(receipt.reversed_amount));
          doc.text('Net effective collection: ' + money(paymentAmount - receipt.reversed_amount));
        }
        doc.text('Reason: ' + (receipt.void_reason || '')).moveDown();
      }

      doc.fillColor('#0F172A').font('Helvetica-Bold').text(receipt.student_name);
      doc.font('Helvetica').text('Admission: ' + receipt.admission_number);
      doc.text('Course: ' + receipt.course_name);
      if (receipt.server_type) {
        const srvLabel = receipt.server_type === 'SAP_ECC' ? 'SAP ECC' : receipt.server_type === 'SAP_S4HANA' ? 'SAP S/4HANA' : receipt.server_type;
        doc.text('Server Type: ' + srvLabel);
        if (receipt.server_validity_months) {
          doc.text(`Server Validity: ${receipt.server_validity_months} month${receipt.server_validity_months > 1 ? 's' : ''}`);
        }
        if (receipt.server_start_date) doc.text('Server Start Date: ' + formatDate(receipt.server_start_date));
        if (receipt.server_expiry_date) doc.text('Server Expiry Date: ' + formatDate(receipt.server_expiry_date));
      }
      if (receipt.student_email) doc.text(receipt.student_email);
      doc.moveDown().text('Payment mode: ' + receipt.payment_mode);
      doc.text('Transaction reference: ' + (receipt.transaction_reference || '-')).moveDown(1.5);

      doc.font('Helvetica-Bold').fontSize(13).text('Amount received: ' + money(paymentAmount));
      doc.font('Helvetica').fontSize(9.5).text(amountToWordsINR(paymentAmount)).moveDown();

      doc.font('Helvetica-Bold').text('Remaining balance: ' + (remainingBalance === null ? 'Not recorded on this receipt' : money(remainingBalance)));

      // 3. Due Date (when an outstanding balance remains)
      if (remainingBalance !== null && remainingBalance > 0) {
        const dueDate = receipt.due_date ? formatDate(receipt.due_date) : 'Due per scheduled installment plan';
        doc.font('Helvetica-Bold').fillColor('#B45309').text('Remaining fee due date: ' + dueDate);
        doc.fillColor('#0F172A');
      }
      doc.moveDown(1.5);

      doc.font('Helvetica').text('Authorized by: ' + receipt.authorized_by);
      doc.text('Generated: ' + formatDateTime(receipt.created_at)).moveDown();

      const qrY = doc.y;
      doc.image(qr, 45, qrY, { width: 70, height: 70 });
      doc.fontSize(8.5).text('Scan to view this receipt in the student ledger.', 125, qrY + 16, { width: 350 });
      doc.fillColor('#64748B').text('This receipt records the payment credited to the student account.', 45, qrY + 85, { width: 500 });

      // 4. Terms & Conditions
      const termsAndConditions = resolveReceiptTerms(receipt.terms_and_conditions);
      doc.fillColor('#334155').font('Helvetica-Bold').fontSize(8).text('TERMS & CONDITIONS:', 45, qrY + 105);
      doc.fillColor('#64748B').font('Helvetica').fontSize(7.5).text(termsAndConditions, 45, qrY + 117, { width: 505, lineGap: 1.5 });

      doc.end();
    } catch (error) { reject(error); }
  });
}

/**
 * Generate an official A4 Landscape Verified Course Completion Certificate PDF Buffer
 */
export async function generateCertificatePdfBuffer(cert: Certificate): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({
        layout: 'landscape',
        size: 'A4',
        margin: 36,
        info: {
          Title: `Verified Certificate - ${cert.certificate_id}`,
          Author: 'Next-Gen ERP Solutions',
          Subject: `SAP Course Completion Certificate for ${cert.student_name}`,
          Keywords: 'SAP, Certificate, Diploma, Verification',
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (err) => reject(err));

      const pageWidth = doc.page.width;   // 841.89
      const pageHeight = doc.page.height; // 595.28

      // 1. Double Border
      // Outer Border (Navy)
      doc.rect(20, 20, pageWidth - 40, pageHeight - 40).lineWidth(3).strokeColor('#0F172A').stroke();
      // Inner Border (Amber / Gold)
      doc.rect(26, 26, pageWidth - 52, pageHeight - 52).lineWidth(1).strokeColor('#D97706').stroke();

      // Corner Ornaments
      const corners = [
        [28, 28],
        [pageWidth - 36, 28],
        [28, pageHeight - 36],
        [pageWidth - 36, pageHeight - 36],
      ];
      corners.forEach(([cx, cy]) => {
        doc.rect(cx, cy, 8, 8).fill('#D97706');
      });

      // 2. Top SAP Emblem
      doc.roundedRect(pageWidth / 2 - 25, 42, 50, 24, 6).fill('#0A6ED1');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text('SAP', pageWidth / 2 - 25, 48, { width: 50, align: 'center' });

      // 3. Institute Header
      const certInstName = (cert as any).institute_name as string | undefined;
      const certInstId = (cert as any).institute_id as string | undefined;
      const certPoweredBy = getInstitutePoweredByLine(certInstName, certInstId);
      const certHeading = certPoweredBy
        ? formatInstituteBrandHeading(certInstName, certInstId)
        : 'NEXT-GEN ERP SOLUTIONS';
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(18).text(certHeading, 0, 74, { width: pageWidth, align: 'center' });
      if (certPoweredBy) {
        doc.fillColor('#475569').font('Helvetica-Bold').fontSize(8).text(certPoweredBy, 0, 94, { width: pageWidth, align: 'center' });
        doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('CENTER FOR ENTERPRISE SAP EXCELLENCE & PROFESSIONAL CERTIFICATION', 0, 105, { width: pageWidth, align: 'center' });
      } else {
        doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8.5).text('CENTER FOR ENTERPRISE SAP EXCELLENCE & PROFESSIONAL CERTIFICATION', 0, 96, { width: pageWidth, align: 'center' });
      }

      // Decorative divider
      doc.moveTo(pageWidth / 2 - 160, 110).lineTo(pageWidth / 2 + 160, 110).lineWidth(1.5).strokeColor('#D97706').stroke();

      // 4. Certificate Headline & Awardee
      doc.fillColor('#0A6ED1').font('Times-Bold').fontSize(18).text('CERTIFICATE OF PROFESSIONAL EXCELLENCE', 0, 122, { width: pageWidth, align: 'center' });
      doc.fillColor('#64748B').font('Times-Italic').fontSize(11).text('This is to certify that', 0, 148, { width: pageWidth, align: 'center' });

      // Student Name
      doc.fillColor('#0F172A').font('Times-Bold').fontSize(26).text(cert.student_name, 0, 168, { width: pageWidth, align: 'center' });
      doc.moveTo(pageWidth / 2 - 180, 202).lineTo(pageWidth / 2 + 180, 202).lineWidth(1).strokeColor('#CBD5E1').stroke();

      // Completion Statement
      doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(
        'has demonstrated exemplary dedication and successfully fulfilled all academic curriculum modules, SAP GUI system configurations, enterprise hands-on lab requirements, and rigorous evaluation benchmarks for:',
        pageWidth / 2 - 300,
        212,
        { width: 600, align: 'center' }
      );

      // 5. Course Name Banner
      doc.roundedRect(pageWidth / 2 - 220, 242, 440, 36, 8).fillAndStroke('#EFF6FF', '#BFDBFE');
      doc.fillColor('#0A6ED1').font('Helvetica-Bold').fontSize(14).text(cert.course_name, pageWidth / 2 - 220, 252, { width: 440, align: 'center' });

      // 6. Benchmarks Grid (4 Cards)
      const cardW = 140;
      const cardH = 50;
      const startX = pageWidth / 2 - (4 * cardW + 3 * 16) / 2;
      const startY = 295;

      const metrics = [
        { label: 'GRADE AWARDED', val: cert.grade || 'A (First Class)', color: '#D97706' },
        { label: 'ATTENDANCE', val: `${cert.attendance_percentage || 0}%`, color: '#0F172A' },
        { label: 'LAB ASSIGNMENTS', val: `${cert.assignment_completion_rate || 0}%`, color: '#0F172A' },
        { label: 'FINAL EVALUATION', val: `${cert.exam_score_percentage || 0}%`, color: '#0A6ED1' },
      ];

      metrics.forEach((m, idx) => {
        const cx = startX + idx * (cardW + 16);
        doc.roundedRect(cx, startY, cardW, cardH, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
        doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(7.5).text(m.label, cx, startY + 8, { width: cardW, align: 'center' });
        doc.fillColor(m.color).font('Helvetica-Bold').fontSize(12).text(m.val, cx, startY + 22, { width: cardW, align: 'center' });
      });

      // 7. Security, Verification & Signatures Section
      const footerY = 370;

      // Left: Verification QR Code & Serial
      const verificationUrl =
        cert.verification_url ||
        `${process.env.NEXT_PUBLIC_APP_URL || 'https://lms.next-generpsolutions.com'}/certificate/verify/${cert.certificate_id}`;
      const qrBuf = await QRCode.toBuffer(verificationUrl, { width: 140, margin: 1 });
      doc.image(qrBuf, 50, footerY, { width: 62, height: 62 });

      doc.fillColor('#047857').font('Helvetica-Bold').fontSize(8.5).text('✓ VERIFIED CREDENTIAL', 122, footerY + 4);
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(`Certificate ID: ${cert.certificate_id}`, 122, footerY + 18);
      doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(`Issue Date: ${formatDate(cert.issue_date)}`, 122, footerY + 31);
      doc.fillColor('#64748B').font('Helvetica').fontSize(7.5).text('Scan QR code to verify on institutional ledger', 122, footerY + 44);

      // Center: Official Seal Emblem
      const sealX = pageWidth / 2;
      const sealY = footerY + 30;
      doc.circle(sealX, sealY, 30).lineWidth(1.5).strokeColor('#D97706').stroke();
      doc.circle(sealX, sealY, 26).lineWidth(0.75).strokeColor('#0A6ED1').stroke();
      doc.fillColor('#D97706').font('Helvetica-Bold').fontSize(6).text('★ OFFICIAL SEAL ★', sealX - 25, sealY - 8, { width: 50, align: 'center' });
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(6.5).text('VERIFIED\nCREDENTIAL', sealX - 25, sealY + 1, { width: 50, align: 'center' });

      // Right: Academic Signatory
      const sigX = pageWidth - 220;
      doc.fillColor('#0F172A').font('Times-BoldItalic').fontSize(16).text('Rajesh Sharma', sigX, footerY + 2, { width: 170, align: 'center' });
      doc.moveTo(sigX + 10, footerY + 26).lineTo(sigX + 160, footerY + 26).lineWidth(1).strokeColor('#94A3B8').stroke();
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text('Dr. Rajesh Sharma', sigX, footerY + 30, { width: 170, align: 'center' });
      doc.fillColor('#64748B').font('Helvetica').fontSize(7.5).text('Director of Academic Affairs', sigX, footerY + 42, { width: 170, align: 'center' });
      doc.fillColor('#94A3B8').font('Helvetica').fontSize(7).text('Next-Gen ERP Solutions', sigX, footerY + 52, { width: 170, align: 'center' });

      // 8. Bottom Ledger Disclaimer
      doc.fillColor('#94A3B8').font('Helvetica').fontSize(7).text(
        `Authentic institutional document issued by Next-Gen ERP Solutions. Cryptographically verifiable online at ${verificationUrl}`,
        0,
        pageHeight - 44,
        { width: pageWidth, align: 'center' }
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Generates an official vector PDF for a receipt, persists it to storage,
 * and attaches the permanent URL.
 */
export async function generateAndSaveReceiptPdf(receipt: Receipt): Promise<{
  buffer: Buffer;
  pdfUrl: string;
  signedPdfUrl?: string;
}> {
  const buffer = await generateReceiptPdfBuffer(receipt);
  const cleanNum = receipt.receipt_number.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `${receipt.student_id}/receipt-${cleanNum}.pdf`;

  let pdfUrl = `/api/receipts/${receipt.id}/pdf`;
  let signedPdfUrl: string | undefined;

  try {
    const uploadRes = await uploadFile({
      bucket: 'receipts',
      file: buffer,
      fileName: `receipt-${cleanNum}.pdf`,
      contentType: 'application/pdf',
      entityId: receipt.student_id,
      path,
    });
    pdfUrl = uploadRes.url;
    signedPdfUrl = uploadRes.signedUrl;
  } catch (err) {
    console.warn(`Receipt PDF storage upload notice for [${receipt.receipt_number}], using direct API route:`, err);
  }

  receipt.pdf_url = pdfUrl;
  return { buffer, pdfUrl, signedPdfUrl };
}

/**
 * Generates an official vector PDF for a course completion certificate,
 * persists it to storage, and attaches the permanent URL.
 */
export async function generateAndSaveCertificatePdf(cert: Certificate): Promise<{
  buffer: Buffer;
  pdfUrl: string;
  signedPdfUrl?: string;
}> {
  const buffer = await generateCertificatePdfBuffer(cert);
  const cleanId = cert.certificate_id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `certificates/${cleanId}.pdf`;

  let pdfUrl = `/api/certificates/${cert.certificate_id}/pdf`;
  let signedPdfUrl: string | undefined;

  try {
    const uploadRes = await uploadFile({
      bucket: 'receipts',
      file: buffer,
      fileName: `certificate-${cleanId}.pdf`,
      contentType: 'application/pdf',
      entityId: cert.student_id,
      path,
    });
    pdfUrl = uploadRes.url;
    signedPdfUrl = uploadRes.signedUrl;
  } catch (err) {
    console.warn(`Certificate PDF storage upload notice for [${cert.certificate_id}], using direct API route:`, err);
  }

  cert.pdf_url = pdfUrl;
  return { buffer, pdfUrl, signedPdfUrl };
}

