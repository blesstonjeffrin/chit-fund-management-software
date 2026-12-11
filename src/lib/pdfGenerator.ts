import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatINR } from '@shared/money';

export interface ReceiptPdfPayload {
  receiptNumber: string;
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  companyEmail: string;
  customerName: string;
  customerCode: string;
  customerMobile: string;
  groupName: string;
  chitCategory: 'FIXED' | 'BID';
  monthNumber: number;
  issuedDate: string;
  amountPaise: number;
  remainingOutstandingPaise: number;
  paymentMethod: string;
  transactionRef: string | null;
  footerNote: string;
}

/**
 * jsPDF built-in Helvetica lacks the ₹ glyph; use "INR " in PDF binary output
 * while keeping crisp Indian comma grouping.
 */
function formatPdfInr(paise: number): string {
  return formatINR(paise).replace('₹', 'INR ');
}

export function downloadReceiptPdf(data: ReceiptPdfPayload): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(20, 36, 58); // #14243A
  doc.rect(0, 0, pageWidth, 88, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(data.companyName, 40, 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(data.companyAddress, 40, 54);
  doc.text(`${data.companyPhone}  |  ${data.companyEmail}`, 40, 68);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('PAYMENT RECEIPT', pageWidth - 40, 38, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(data.receiptNumber, pageWidth - 40, 56, { align: 'right' });
  doc.text(`Date: ${data.issuedDate}`, pageWidth - 40, 70, { align: 'right' });

  // Customer & Chit Details Card
  doc.setTextColor(24, 34, 48);
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(40, 112, pageWidth - 80, 92, 4, 4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(117, 129, 149);
  doc.text('RECEIVED FROM', 56, 132);
  doc.text('CHIT MEMBERSHIP DETAILS', 310, 132);

  doc.setTextColor(24, 34, 48);
  doc.setFontSize(11);
  doc.text(data.customerName, 56, 150);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Customer ID: ${data.customerCode}`, 56, 166);
  doc.text(`Mobile: ${data.customerMobile}`, 56, 181);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(data.groupName, 310, 150);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Chit Type: ${data.chitCategory === 'FIXED' ? 'Fixed Chit' : 'Bid Chit'}`, 310, 166);
  doc.text(`Installment Month: Month ${data.monthNumber}`, 310, 181);

  // Payment Breakdown Table
  autoTable(doc, {
    startY: 224,
    margin: { left: 40, right: 40 },
    headStyles: { fillColor: [36, 74, 115], textColor: 255, fontSize: 9.5 },
    bodyStyles: { fontSize: 9.5, textColor: [24, 34, 48] },
    head: [['Particulars', 'Payment Method', 'Transaction Ref', 'Amount']],
    body: [
      [
        `Chit Installment Payment - Month ${data.monthNumber} (${data.groupName})`,
        data.paymentMethod.replace('_', ' '),
        data.transactionRef || '-',
        formatPdfInr(data.amountPaise),
      ],
    ],
  });

  const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 24;

  // Totals Summary Box
  doc.setFillColor(244, 246, 249);
  doc.rect(pageWidth - 280, finalY, 240, 68, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(117, 129, 149);
  doc.text('Amount Paid:', pageWidth - 266, finalY + 24);
  doc.text('Remaining Outstanding:', pageWidth - 266, finalY + 46);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(22, 134, 92);
  doc.text(formatPdfInr(data.amountPaise), pageWidth - 52, finalY + 24, { align: 'right' });
  doc.setTextColor(24, 34, 48);
  doc.text(formatPdfInr(data.remainingOutstandingPaise), pageWidth - 52, finalY + 46, {
    align: 'right',
  });

  // Footer & Authorized Signature
  const sigY = finalY + 125;
  doc.setDrawColor(203, 213, 225);
  doc.line(pageWidth - 200, sigY, pageWidth - 40, sigY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(117, 129, 149);
  doc.text('Authorized Signatory', pageWidth - 120, sigY + 14, { align: 'center' });

  doc.setFontSize(8.5);
  doc.text(data.footerNote || 'Computer generated receipt.', 40, sigY + 14, {
    maxWidth: 320,
  });

  doc.save(`${data.receiptNumber}.pdf`);
}

export function downloadReportPdf(params: {
  title: string;
  companyName: string;
  companyAddress: string;
  filterSummary: string;
  columns: string[];
  rows: string[][];
  summaryItems: Array<{ label: string; value: string }>;
  filename: string;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(20, 36, 58);
  doc.rect(0, 0, pageWidth, 68, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(params.companyName, 36, 28);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(params.companyAddress, 36, 46);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(params.title, pageWidth - 36, 28, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, pageWidth - 36, 46, {
    align: 'right',
  });

  doc.setTextColor(117, 129, 149);
  doc.setFontSize(9);
  doc.text(`Filters: ${params.filterSummary || 'All Records'}`, 36, 86);

  autoTable(doc, {
    startY: 98,
    margin: { left: 36, right: 36 },
    headStyles: { fillColor: [36, 74, 115], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [24, 34, 48] },
    head: [params.columns],
    body: params.rows.map((r) => r.map((cell) => cell.replace(/₹/g, 'INR '))),
  });

  const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(20, 36, 58);
  let xCursor = 36;
  for (const item of params.summaryItems) {
    doc.text(`${item.label}: ${item.value.replace(/₹/g, 'INR ')}`, xCursor, finalY);
    xCursor += 220;
  }

  doc.save(`${params.filename}.pdf`);
}

export function downloadCsv(headers: string[], rows: string[][], filename: string): void {
  const escape = (val: string) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const csvContent = [
    headers.map(escape).join(','),
    ...rows.map((r) => r.map(escape).join(',')),
  ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
